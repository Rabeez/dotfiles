"""Usage accounting: harness -> provider -> model -> UTC date.

Pi/OpenCode use message-level records, not ccusage's lossy model/session groups.
Other harnesses retain ccusage accounting with an explicit unknown provider.
All views aggregate the same selected records; session activity dates are lifetime.
"""
import argparse
import calendar
import json
import os
import re
import sqlite3
import subprocess
import sys
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path


UNKNOWN = "unknown"
FIELDS = ("input", "output", "cache_read", "cache_write", "tokens", "cost", "missing_costs")


def day(value):
    if isinstance(value, (int, float)):
        return datetime.fromtimestamp(value / 1000, timezone.utc).date().isoformat()
    if isinstance(value, str) and value:
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=timezone.utc)
            return parsed.astimezone(timezone.utc).date().isoformat()
        except ValueError:
            pass
    return ""


def metrics(inp=0, out=0, read=0, write=0, cost=0, total=None):
    values = dict(zip(FIELDS, (inp or 0, out or 0, read or 0, write or 0, 0, cost or 0, int(cost is None))))
    values["tokens"] = sum(values[k] for k in FIELDS[:4]) if total is None else total
    return values


def session_meta(sessions, harness, sid, created="", activity="", title="", workspace=""):
    m = sessions.setdefault((harness, sid), {"created": "", "activity": "", "title": "", "workspace": ""})
    if created:
        m["created"] = min(m["created"] or created, created)
    m["activity"] = max(m["activity"], activity)
    if title:
        m["title"] = title
    if workspace:
        m["workspace"] = workspace


def load_pi(home, sessions, tools, start, end):
    records, seen = [], set()
    available = False
    for name in ("sessions", "sessions-archive"):
        root = home / ".pi/agent" / name
        if not root.is_dir():
            continue
        available = True
        for path in sorted(root.rglob("*.jsonl")):
            sid = None
            try:
                with path.open() as f:
                    for number, line in enumerate(f):
                        try:
                            e = json.loads(line)
                        except (ValueError, TypeError):
                            continue  # A live writer may have an incomplete final line.
                        if e.get("type") == "session":
                            sid = e.get("id")
                            if sid:
                                session_meta(sessions, "pi", sid, created=day(e.get("timestamp")), workspace=e.get("cwd", ""))
                        if not sid:
                            continue
                        if e.get("type") == "session_info":
                            session_meta(sessions, "pi", sid, title=e.get("name", ""))
                        if e.get("type") != "message":
                            continue
                        m = e.get("message", {})
                        when = day(e.get("timestamp") or m.get("timestamp"))
                        if m.get("role") in ("user", "assistant"):
                            session_meta(sessions, "pi", sid, activity=when)
                        key = (sid, e.get("id") or (number, line))
                        if key in seen:
                            continue
                        seen.add(key)
                        if not start <= when <= end:
                            continue
                        if m.get("role") == "toolResult":
                            tools[("pi", m.get("toolName", UNKNOWN))] += 1
                        u = m.get("usage")
                        if m.get("role") != "assistant" or not u:
                            continue
                        cost = u.get("cost") or {}
                        v = metrics(u.get("input"), u.get("output"), u.get("cacheRead"), u.get("cacheWrite"), cost.get("total"), u.get("totalTokens"))
                        records.append(dict(v, harness="pi", provider=m.get("provider") or UNKNOWN, model=m.get("model") or UNKNOWN, date=when, session=sid))
            except OSError as exc:
                raise RuntimeError(f"Cannot read Pi usage {path}: {exc}") from exc
    return available, records


def load_opencode(home, sessions, start, end, tools=None):
    path = home / ".local/share/opencode/opencode.db"
    if not path.is_file():
        return False, []
    records, v2_ids = [], set()
    try:
        with sqlite3.connect(path.as_uri() + "?mode=ro", uri=True) as con:
            tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            available = False
            # Prefer V2 for a migrated session, never count both generations.
            for st, mt, pt, v2 in (("session_v2", "session_message", "session_part", True), ("session", "message", "part", False)):
                if st not in tables or mt not in tables:
                    continue
                available = True
                for sid, title, workspace, created in con.execute(f"SELECT id,title,directory,time_created FROM {st}"):
                    if not v2 and sid in v2_ids:
                        continue
                    if v2:
                        v2_ids.add(sid)
                    session_meta(sessions, "opencode", sid, created=day(created), title=title, workspace=workspace)
                role = "type" if v2 else "json_extract(data,'$.role')"
                for sid, created, role_name, raw in con.execute(f"SELECT session_id,time_created,{role},data FROM {mt}"):
                    if not v2 and sid in v2_ids:
                        continue
                    m = json.loads(raw)
                    when = day((m.get("time") or {}).get("created") or created)
                    if role_name in ("user", "assistant"):
                        session_meta(sessions, "opencode", sid, activity=when)
                    if role_name != "assistant" or not start <= when <= end:
                        continue
                    t = m.get("tokens") or {}
                    cache = t.get("cache") or {}
                    model = (m.get("model") or {}) if v2 else {"providerID": m.get("providerID"), "id": m.get("modelID")}
                    v = metrics(t.get("input"), t.get("output"), cache.get("read"), cache.get("write"), m.get("cost"))
                    records.append(dict(v, harness="opencode", provider=model.get("providerID") or UNKNOWN, model=model.get("id") or UNKNOWN, date=when, session=sid))
                if tools is not None and pt in tables:
                    for sid, created, raw in con.execute(f"SELECT session_id,time_created,data FROM {pt}"):
                        if not v2 and sid in v2_ids:
                            continue
                        part = json.loads(raw)
                        if part.get("type") != "tool":
                            continue
                        state = part.get("state") or {}
                        when = day((part.get("time") or state.get("time") or {}).get("end") or created)
                        if start <= when <= end and state.get("status") in ("completed", "error"):
                            tools[("opencode", part.get("name", part.get("tool", UNKNOWN)))] += 1
    except (sqlite3.Error, ValueError) as exc:
        raise RuntimeError(f"Cannot read OpenCode message accounting: {exc}") from exc
    return available, records


def cc_metrics(row):
    return metrics(row.get("inputTokens"), row.get("outputTokens"), row.get("cacheReadTokens"), row.get("cacheCreationTokens"), row.get("cost", row.get("totalCost")), row.get("totalTokens"))


def load_fallback(data, replaced, start, end, sessions):
    records, session_rows = [], []
    for daily in data.get("daily", []):
        when = daily["period"]
        if not start <= when <= end:
            continue
        for agent in daily.get("agents", []):
            harness = agent["agent"]
            if harness in replaced:
                continue
            for m in agent.get("modelBreakdowns") or [agent]:
                model = re.sub(r"^\[[^]]+\] ", "", m.get("modelName", UNKNOWN))
                records.append(dict(cc_metrics(m), harness=harness, provider=m.get("provider") or UNKNOWN, model=model, date=when, session=None))
    for s in data.get("session", []):
        h, sid = s["agent"], s["period"]
        if h in replaced:
            continue
        meta = s.get("metadata") or {}
        session_meta(sessions, h, sid, created=day(meta.get("createdAt")), title=meta.get("title", ""), workspace=meta.get("projectPath", ""))
        session_rows.append(dict(cc_metrics(s), harness=h, session=sid, models=s.get("modelsUsed", [])))
    return records, session_rows


def aggregate(rows, keys):
    groups = {}
    for row in rows:
        key = tuple(row[k] for k in keys)
        acc = groups.setdefault(key, dict.fromkeys(FIELDS, 0))
        for field in FIELDS:
            acc[field] += row[field]
    return groups


def compact(n):
    for suffix, size in (("B", 1e9), ("M", 1e6), ("K", 1e3)):
        if abs(n) >= size:
            return f"{n / size:.1f}{suffix}"
    return str(int(n))


def clean(value):
    # Do not let session titles inject terminal escape/control sequences.
    return "".join(c if c.isprintable() else " " for c in str(value))


def color_enabled():
    if "NO_COLOR" in os.environ:
        return False
    forced = os.environ.get("CLICOLOR_FORCE", "") not in ("", "0")
    return forced or (sys.stdout.isatty() and os.environ.get("TERM") != "dumb")


def gum_render(arguments, text=None):
    """Use the original gum styling; keep redirected reports plain by default."""
    if not color_enabled():
        return False
    env = dict(os.environ, CLICOLOR_FORCE="1")
    try:
        result = subprocess.run(["gum", *arguments], input=text, text=True,
                                capture_output=True, check=True, env=env)
    except (OSError, subprocess.CalledProcessError):
        return False
    print(result.stdout, end="")
    return True


def section(text):
    if not gum_render(["style", "--bold", "--underline", "--foreground", "12", clean(text)]):
        print(text)
    print()


def subtle(text):
    if not gum_render(["style", "--faint", clean(text)]):
        print(text)


def header(args):
    scope = f"{args.start} to {args.end} · harness: {args.agent}"
    period = date.fromisoformat(args.start).strftime("%Y %B")
    if args.mode == "timeseries":
        subtitle = "Monthly time-series"
    else:
        if args.end[:7] == datetime.now(timezone.utc).strftime("%Y-%m"):
            period += " (MTD)"
        subtitle = f"Top {args.top} sessions · {period}" if args.mode == "sessions" else period
    if not gum_render(["style", "--border", "double", "--border-foreground", "12",
                       "--align", "center", "--width", "64", "--margin", "1 2",
                       "--padding", "1 3", "--bold", "AGENT USAGE REPORT", subtitle, scope]):
        print(f"AGENT USAGE REPORT · {scope}\n")


def table(headers, rows, overview=False):
    rows = [[clean(v) for v in row] for row in rows]
    if overview and rows and gum_render(["table", "--print", "--separator", "\t", "--columns", ",".join(headers)], "\n".join("\t".join(row) for row in rows) + "\n"):
        print()
        return
    widths = [max(len(h), *(len(r[i]) for r in rows)) if rows else len(h) for i, h in enumerate(headers)]
    print("  ".join(h.ljust(w) for h, w in zip(headers, widths)))
    print("  ".join("-" * w for w in widths))
    for row in rows:
        print("  ".join(v.ljust(w) for v, w in zip(row, widths)))
    if not rows:
        print("  (no usage in this period)")
    print()


def cost_cell(v):
    return f'${v["cost"]:.2f}' + ("*" if v["missing_costs"] else "")


def usage_cells(v):
    return [compact(v["tokens"]), cost_cell(v), *(compact(v[k]) for k in FIELDS[:4])]


def bar(value, maximum, width=18):
    filled = min(width, max(0, int(value / maximum * width + 0.5))) if maximum > 0 else 0
    return "⣿" * filled + " " * (width - filled)


def time_series(rows, start, end, monthly=False):
    """Zero-filled period totals; separate zero-based scales for tokens and cost."""
    series = [dict(r, period=r["date"][:7] if monthly else r["date"]) for r in rows]
    groups = aggregate(series, ("period",))
    mixes = aggregate(series, ("period", "harness"))
    periods = []
    current = date.fromisoformat(start).replace(day=1) if monthly else date.fromisoformat(start)
    finish = date.fromisoformat(end)
    while current <= finish:
        periods.append(current.isoformat()[:7] if monthly else current.isoformat())
        if monthly:
            current = date(current.year + 1, 1, 1) if current.month == 12 else date(current.year, current.month + 1, 1)
        else:
            current += timedelta(days=1)
    values = [groups.get((period,), dict.fromkeys(FIELDS, 0)) for period in periods]
    max_tokens = max((v["tokens"] for v in values), default=0)
    max_cost = max((v["cost"] for v in values), default=0)
    today = datetime.now(timezone.utc).date()
    output = []
    for period, v in zip(periods, values):
        label = period + " (MTD)" if monthly and period == today.isoformat()[:7] else period
        cells = [label, compact(v["tokens"]), bar(v["tokens"], max_tokens), cost_cell(v), bar(v["cost"], max_cost)]
        if monthly:
            cells.append(", ".join(f"{h} {compact(m['tokens'])}" for (p, h), m in sorted(mixes.items()) if p == period))
        output.append(cells)
    if monthly:
        total = aggregate(rows, ()).get((), dict.fromkeys(FIELDS, 0))
        output.append(["TOTAL", compact(total["tokens"]), "", cost_cell(total), "", ""])
    table(["Month" if monthly else "Date (UTC)", "Tokens", "Token trend", "Cost", "Cost trend"] + (["Harness mix"] if monthly else []), output)
    subtle("Period sums of selected accounting records; empty periods = 0.")
    subtle("Bars start at zero; tokens and cost each use their own maximum (18 cells).")
    if any(v["missing_costs"] for v in values):
        subtle("* Cost bars show known-cost subtotals; some message costs are missing.")
    print()


def breakdowns(rows, session_rows):
    section("Usage by harness")
    output = []
    for (h,), v in sorted(aggregate(rows, ("harness",)).items(), key=lambda kv: (-kv[1]["tokens"], kv[0])):
        subset = [r for r in rows if r["harness"] == h]
        count = len({r["session"] for r in subset if r["session"] is not None}) + sum(r["harness"] == h for r in session_rows)
        output.append([h, len({r["date"] for r in subset}), count, compact(v["tokens"]), cost_cell(v)])
    table(["Harness", "Days", "Sessions", "Tokens", "Cost"], output)
    section("Usage by provider (within harness)")
    output = []
    for (h, p), v in sorted(aggregate(rows, ("harness", "provider")).items()):
        models = sorted({r["model"] for r in rows if r["harness"] == h and r["provider"] == p})
        output.append([h, p, *usage_cells(v), ", ".join(models)])
    table(["Harness", "Provider", "Tokens", "Cost", "In", "Out", "CacheR", "CacheW", "Models"], output)


def report(rows, session_rows, sessions, tools, args):
    totals = aggregate(rows, ()).get((), dict.fromkeys(FIELDS, 0))
    header(args)
    if args.mode == "sessions":
        grouped = aggregate((r for r in rows if r["session"] is not None), ("harness", "session"))
        models = defaultdict(set)
        for r in rows:
            if r["session"] is not None:
                models[(r["harness"], r["session"])].add(f'{r["provider"]}/{r["model"]}')
        for r in session_rows:
            key = (r["harness"], r["session"])
            grouped[key] = {k: r[k] for k in FIELDS}
            models[key].update(r["models"])
        ranked = sorted(grouped.items(), key=lambda kv: (-kv[1]["tokens"], kv[0]))[:args.top]
        output = []
        for i, ((h, sid), v) in enumerate(ranked, 1):
            m = sessions.get((h, sid), {})
            output.append([i, h, sid, m.get("created") or "—", m.get("activity") or "—", m.get("workspace") or "—", m.get("title") or "—", ", ".join(sorted(models[(h, sid)])), compact(v["tokens"]), cost_cell(v)])
        section(f"Top {args.top} sessions by tokens (usage within selected period)")
        table(["#", "Harness", "Session ID", "Created", "Last chat", "Workspace", "Title", "Provider/model(s)", "Tokens", "Cost"], output)
        top_total = {field: sum(v[field] for _, v in ranked) for field in FIELDS}
        print(f"TOP {len(ranked)} TOTAL: {compact(top_total['tokens'])} tokens · {cost_cell(top_total)}\n")
        subtle("Created / Last chat: lifetime UTC dates; Last chat excludes renames and filesystem mtime.")
        subtle("Session identity is (harness, session ID); a session may span providers/models.")
        return
    section("Overview")
    table(["Metric", "Value"], [["Active days", len({r["date"] for r in rows})], ["Sessions", len({(r['harness'], r['session']) for r in rows if r['session'] is not None}) + len(session_rows)], ["Tokens", compact(totals["tokens"])], ["Cost", cost_cell(totals)]], overview=True)
    active_days = len({r["date"] for r in rows})
    print(f"Average cost / active day: ${totals['cost'] / active_days if active_days else 0:.2f}" + ("*" if totals["missing_costs"] else ""))
    today = datetime.now(timezone.utc).date()
    if args.mode == "report" and args.start[:7] == today.isoformat()[:7]:
        projected = totals["cost"] / today.day * calendar.monthrange(today.year, today.month)[1]
        print(f"Projected month cost: ${projected:.2f}" + ("*" if totals["missing_costs"] else ""))
    elif args.mode == "report":
        print(f"Projected month cost: {cost_cell(totals)} (completed month)")
    print()
    if args.mode == "timeseries":
        monthly = [dict(r, month=r["date"][:7]) for r in rows]
        section("Monthly totals")
        time_series(rows, args.start, args.end, monthly=True)
        groups = aggregate(monthly, ("harness", "provider", "model", "month"))
        section("Monthly summary (derived from the same daily records)")
        table(["Harness", "Provider", "Model", "Month", "Tokens", "Cost", "In", "Out", "CacheR", "CacheW"], [list(k) + usage_cells(v) for k, v in sorted(groups.items())])
        return
    breakdowns(rows, session_rows)
    section("Daily time-series")
    time_series(rows, args.start, args.end)
    section("Model usage (within harness > provider)")
    model_groups = aggregate(rows, ("harness", "provider", "model"))
    table(["Harness", "Provider", "Model", "Tokens", "Cost", "In", "Out", "CacheR", "CacheW"], [list(k) + usage_cells(v) for k, v in sorted(model_groups.items(), key=lambda kv: (-kv[1]["tokens"], kv[0]))])
    section("Usage hierarchy: harness > provider > model > date")
    output = []
    # Prefix rollups and leaves all come from the same records.
    def descend(subset, depth=0, prefix=()):
        field = ("harness", "provider", "model", "date")[depth]
        groups = aggregate(subset, (field,))
        for (name,), v in sorted(groups.items()):
            labels = list(prefix) + [name] + [""] * (3-depth)
            output.append(labels + usage_cells(v))
            if depth < 3:
                descend([r for r in subset if r[field] == name], depth+1, prefix + ("",))
    descend(rows)
    table(["Harness", "Provider", "Model", "Date (UTC)", "Tokens", "Cost", "In", "Out", "CacheR", "CacheW"], output)
    section("Tool usage (Pi + OpenCode completed/error tool results)")
    selected_tools = Counter({key: n for key, n in tools.items() if args.agent in ("all", key[0])})
    tool_total = sum(selected_tools.values())
    table(["Harness", "Tool", "Calls", "Share"], [[h, t, n, f"{n / tool_total * 100:.2f}%"] for (h, t), n in selected_tools.most_common(15)])
    section("Cache efficiency")
    hit = totals["cache_read"] / (totals["input"] + totals["cache_read"]) * 100 if totals["input"] + totals["cache_read"] else 0
    ratio = totals["cache_read"] / totals["cache_write"] if totals["cache_write"] else 0
    component_total = sum(totals[k] for k in FIELDS[:4])
    output_share = totals["output"] / component_total * 100 if component_total else 0
    print(f"  Cache hit ratio : {hit:.1f}% (cache read / input + cache read)")
    print(f"  Read/write ratio: {ratio:.1f}x")
    print(f"  Output share    : {output_share:.2f}% of counted tokens")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--usage", required=True)
    parser.add_argument("--start", required=True)
    parser.add_argument("--end", required=True)
    parser.add_argument("--agent", default="all")
    parser.add_argument("--mode", choices=("report", "sessions", "timeseries"), default="report")
    parser.add_argument("--top", type=int, default=15)
    args = parser.parse_args()
    home, sessions, tools = Path.home(), {}, Counter()
    data = json.loads(Path(args.usage).read_text())
    rows, replaced = [], set()
    for h, loader in (("pi", load_pi), ("opencode", load_opencode)):
        if args.agent not in ("all", h):
            continue
        available, raw = loader(home, sessions, tools, args.start, args.end) if h == "pi" else loader(home, sessions, args.start, args.end, tools)
        if available:
            replaced.add(h)
            rows.extend(raw)
    fallback, session_rows = load_fallback(data, replaced, args.start, args.end, sessions)
    rows.extend(fallback)
    rows = [r for r in rows if args.agent in ("all", r["harness"])]
    session_rows = [r for r in session_rows if args.agent in ("all", r["harness"])]
    report(rows, session_rows, sessions, tools, args)
    print()
    subtle("Sources: Pi JSONL (active + archive, deduplicated by session/message ID); OpenCode read-only SQLite; ccusage for other/unavailable harnesses.")
    subtle("Provider unknown means the source did not preserve it; never inferred from model names.")
    subtle("Raw Pi/OpenCode costs are stored costs, not repriced estimates. Reasoning is not added again to output tokens.")
    if any(r["missing_costs"] for r in [*rows, *session_rows]):
        subtle("* Cost is a known-cost subtotal; some message costs are missing (not free).")
    if fallback:
        subtle("ccusage fallback: daily model accounting and separate session summaries; missing session dates remain unknown (ccusage lastActivity is not a verified last-chat date).")
    subtle(f"Report generated: {datetime.now(timezone.utc):%Y-%m-%d %H:%M:%S UTC}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError) as exc:
        print(f"agent usage: {exc}", file=sys.stderr)
        sys.exit(1)
