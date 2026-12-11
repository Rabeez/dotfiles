"""Fixture tests for usage identity, attribution, dates, and reconciled views."""
from collections import Counter
from contextlib import redirect_stdout
import importlib.util
import io
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("agent_usage", Path(__file__).parents[1] / "utilities/agent_usage.py")
usage = importlib.util.module_from_spec(spec)
spec.loader.exec_module(usage)


class UsageTest(unittest.TestCase):
    def test_pi_identity_dates_dedup_and_provider(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            active = home / ".pi/agent/sessions/project"
            archive = home / ".pi/agent/sessions-archive/project"
            active.mkdir(parents=True)
            archive.mkdir(parents=True)
            def entries(sid):
                return [
                    {"type": "session", "id": sid, "timestamp": "2026-01-01T00:00:00Z", "cwd": "/project"},
                    {"type": "message", "id": "a", "timestamp": "2026-02-01T01:00:00Z", "message": {"role": "assistant", "provider": "p1", "model": "same", "usage": {"input": 10, "output": 2, "totalTokens": 12, "cost": {"total": 0.2}}}},
                    {"type": "message", "id": "b", "timestamp": "2026-02-02T01:00:00Z", "message": {"role": "assistant", "provider": "p2", "model": "same", "usage": {"cacheRead": 5, "totalTokens": 5}}},
                    {"type": "message", "id": "c", "timestamp": "2026-03-01T01:00:00Z", "message": {"role": "user"}},
                    {"type": "session_info", "timestamp": "2026-04-01T00:00:00Z", "name": "renamed"},
                ]
            raw = "\n".join(map(json.dumps, entries("one"))) + '\n{"incomplete":'
            (active / "one.jsonl").write_text(raw)
            (archive / "one.jsonl").write_text(raw)
            # Nested files named session.jsonl must use their header IDs, not basename.
            child = active / "child"
            child.mkdir()
            (child / "session.jsonl").write_text("\n".join(map(json.dumps, entries("two"))))
            meta, tools = {}, Counter()
            available, rows = usage.load_pi(home, meta, tools, "2026-02-01", "2026-02-28")
            self.assertTrue(available)
            self.assertEqual(len(rows), 4)
            self.assertEqual({r["session"] for r in rows}, {"one", "two"})
            self.assertEqual(meta[("pi", "one")]["created"], "2026-01-01")
            self.assertEqual(meta[("pi", "one")]["activity"], "2026-03-01")
            self.assertEqual(len(usage.aggregate(rows, ("harness", "provider", "model"))), 2)
            total = usage.aggregate(rows, ())[()]["tokens"]
            self.assertEqual(total, 34)
            self.assertEqual(sum(v["tokens"] for v in usage.aggregate(rows, ("harness", "session")).values()), total)

    def test_opencode_message_accounting(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            db = home / ".local/share/opencode/opencode.db"
            db.parent.mkdir(parents=True)
            with sqlite3.connect(db) as c:
                c.execute("CREATE TABLE session(id,title,directory,time_created)")
                c.execute("CREATE TABLE message(session_id,time_created,data)")
                c.execute("INSERT INTO session VALUES ('same','Title','/project',1767225600000)")
                msg = {"role": "assistant", "providerID": "p", "modelID": "m", "tokens": {"input": 10, "output": 5, "reasoning": 3, "cache": {"read": 20, "write": 2}}, "cost": 0.5}
                c.execute("INSERT INTO message VALUES ('same',1769904000000,?)", (json.dumps(msg),))
                c.execute("INSERT INTO message VALUES ('same',1772323200000,?)", (json.dumps({"role": "user"}),))
            meta = {}
            _, rows = usage.load_opencode(home, meta, "2026-02-01", "2026-02-28")
            self.assertEqual(rows[0]["tokens"], 37)  # reasoning already included in output
            self.assertEqual(rows[0]["provider"], "p")
            self.assertEqual(meta[("opencode", "same")]["activity"], "2026-03-01")

    def test_v2_preferred_over_legacy_and_missing_cost_marked(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            db = home / ".local/share/opencode/opencode.db"
            db.parent.mkdir(parents=True)
            with sqlite3.connect(db) as c:
                for table in ("session", "session_v2"):
                    c.execute(f"CREATE TABLE {table}(id,title,directory,time_created)")
                    c.execute(f"INSERT INTO {table} VALUES ('overlap','Title','/p',1767225600000)")
                c.execute("CREATE TABLE message(session_id,time_created,data)")
                c.execute("CREATE TABLE session_message(session_id,time_created,type,data)")
                c.execute("CREATE TABLE session_part(session_id,time_created,data)")
                old = {"role": "assistant", "tokens": {"input": 999}, "cost": 999}
                new = {"model": {"providerID": "real", "id": "model"}, "tokens": {"input": 10}}
                c.execute("INSERT INTO message VALUES ('overlap',1769904000000,?)", (json.dumps(old),))
                c.execute("INSERT INTO session_message VALUES ('overlap',1769904000000,'assistant',?)", (json.dumps(new),))
                tool = {"type": "tool", "name": "read", "state": {"status": "completed"}}
                c.execute("INSERT INTO session_part VALUES ('overlap',1769904000000,?)", (json.dumps(tool),))
            tools = Counter()
            _, rows = usage.load_opencode(home, {}, "2026-02-01", "2026-02-28", tools)
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0]["tokens"], 10)
            self.assertEqual(rows[0]["provider"], "real")
            self.assertEqual(rows[0]["missing_costs"], 1)
            self.assertEqual(usage.cost_cell(rows[0]), "$0.00*")
            self.assertEqual(tools[("opencode", "read")], 1)

    def test_fallback_never_guesses_provider_or_double_counts(self):
        data = {"daily": [{"period": "2026-02-01", "agents": [
            {"agent": "pi", "totalTokens": 999},
            {"agent": "claude", "modelBreakdowns": [{"modelName": "[claude] sonnet", "inputTokens": 10, "outputTokens": 2, "cost": 1}]},
        ]}], "session": [{"agent": "claude", "period": "same", "totalTokens": 12}]}
        rows, sessions = usage.load_fallback(data, {"pi"}, "2026-02-01", "2026-02-28", {})
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["provider"], "unknown")
        self.assertEqual(rows[0]["tokens"], 12)
        self.assertEqual(sessions[0]["session"], "same")

    def test_same_session_id_across_harnesses_is_not_merged(self):
        rows = [dict(usage.metrics(10), harness=h, provider="p", model="m", date="2026-02-01", session="same") for h in ("pi", "opencode")]
        args = SimpleNamespace(start="2026-02-01", end="2026-02-28", agent="all", mode="sessions", top=15)
        out = io.StringIO()
        with redirect_stdout(out):
            usage.report(rows, [], {}, Counter(), args)
        self.assertIn("opencode", out.getvalue())
        self.assertIn("pi", out.getvalue())
        self.assertEqual(out.getvalue().split("TOP 2 TOTAL:")[0].count("$0.00"), 2)
        self.assertIn("TOP 2 TOTAL: 20 tokens", out.getvalue())

    def test_monthly_views_reconcile_and_include_empty_months(self):
        rows = [dict(usage.metrics(10, cost=2), harness="pi", provider=p, model="same", date="2026-02-01", session=p) for p in ("p1", "p2")]
        args = SimpleNamespace(start="2026-01-01", end="2026-02-28", agent="all", mode="timeseries", top=15)
        out = io.StringIO()
        with redirect_stdout(out):
            usage.report(rows, [], {}, Counter(), args)
        self.assertIn("2026-01", out.getvalue())
        self.assertIn("p1", out.getvalue())
        self.assertIn("p2", out.getvalue())
        self.assertEqual(out.getvalue().count("$2.00"), 2)
        self.assertIn("$4.00", out.getvalue())
        self.assertIn("Token trend", out.getvalue())
        self.assertIn("Cost trend", out.getvalue())
        self.assertIn("Harness mix", out.getvalue())
        self.assertIn("pi 20", out.getvalue())
        self.assertIn("TOTAL", out.getvalue())
        self.assertEqual(out.getvalue().count("⣿"), 36)

    def test_default_report_preserves_all_analysis_views(self):
        rows = [dict(usage.metrics(100, 20, 50, 10, cost=2), harness="pi", provider="p", model="m", date="2026-02-02", session="one")]
        tools = Counter({("pi", "read"): 3, ("pi", "bash"): 1})
        args = SimpleNamespace(start="2026-02-01", end="2026-02-03", agent="all", mode="report", top=15)
        out = io.StringIO()
        with redirect_stdout(out):
            usage.report(rows, [], {}, tools, args)
        text = out.getvalue()
        for heading in ("Overview", "Usage by harness", "Usage by provider", "Daily time-series", "Model usage", "Usage hierarchy", "Tool usage", "Cache efficiency"):
            self.assertIn(heading, text)
        chart = text.split("Daily time-series\n")[1].split("Model usage")[0]
        self.assertIn("2026-02-01", chart)
        self.assertIn("2026-02-03", chart)
        self.assertEqual(chart.count("⣿"), 36)  # 18 cells each, token and cost bars
        self.assertIn("75.00%", text)
        self.assertIn("25.00%", text)
        self.assertIn("Read/write ratio: 5.0x", text)
        self.assertIn("Output share    : 11.11%", text)
        self.assertIn("Cache hit ratio : 33.3%", text)
        self.assertIn("Average cost / active day", text)
        self.assertIn("Projected month cost", text)

    def test_chart_zero_fill_scales_and_missing_cost(self):
        rows = [
            dict(usage.metrics(100, cost=1), harness="pi", date="2026-02-01"),
            dict(usage.metrics(50, cost=2), harness="opencode", date="2026-02-03"),
            dict(usage.metrics(0, cost=None), harness="pi", date="2026-02-03"),
        ]
        out = io.StringIO()
        with redirect_stdout(out):
            usage.time_series(rows, "2026-02-01", "2026-02-03")
        lines = out.getvalue().splitlines()
        self.assertEqual(next(line for line in lines if line.startswith("2026-02-01")).count("⣿"), 27)
        self.assertEqual(next(line for line in lines if line.startswith("2026-02-02")).count("⣿"), 0)
        self.assertEqual(next(line for line in lines if line.startswith("2026-02-03")).count("⣿"), 27)
        self.assertIn("$2.00*", out.getvalue())
        self.assertEqual(usage.bar(0, 0), " " * 18)

    def test_original_gum_presentation_options(self):
        result = subprocess.CompletedProcess([], 0, stdout="styled\n")
        args = SimpleNamespace(start="2026-02-01", end="2026-02-28", agent="pi", mode="report", top=15)
        with patch.dict(os.environ, {"CLICOLOR_FORCE": "1"}, clear=True), patch.object(usage.subprocess, "run", return_value=result) as run, redirect_stdout(io.StringIO()):
            usage.header(args)
            header_args = run.call_args.args[0]
            self.assertIn("double", header_args)
            self.assertIn("AGENT USAGE REPORT", header_args)
            self.assertEqual(header_args[header_args.index("--border-foreground") + 1], "12")
            self.assertEqual(header_args[header_args.index("--width") + 1], "64")
            usage.section("Overview")
            self.assertEqual(run.call_args.args[0], ["gum", "style", "--bold", "--underline", "--foreground", "12", "Overview"])
            usage.subtle("Report generated: timestamp")
            self.assertEqual(run.call_args.args[0], ["gum", "style", "--faint", "Report generated: timestamp"])
            usage.table(["Metric", "Value"], [["Tokens", "100"]], overview=True)
            self.assertEqual(run.call_args.args[0][:3], ["gum", "table", "--print"])
            self.assertEqual(run.call_args.kwargs["input"], "Tokens\t100\n")
            self.assertEqual(run.call_args.kwargs["env"]["CLICOLOR_FORCE"], "1")

    def test_no_color_and_gum_failure_keep_report_readable(self):
        out = io.StringIO()
        with patch.dict(os.environ, {"CLICOLOR_FORCE": "1", "NO_COLOR": "1"}, clear=True), patch.object(usage.subprocess, "run") as run, redirect_stdout(out):
            usage.section("Overview")
            usage.subtle("Report generated: timestamp")
            run.assert_not_called()
        self.assertNotIn("\x1b", out.getvalue())
        with patch.dict(os.environ, {"CLICOLOR_FORCE": "1"}, clear=True), patch.object(usage.subprocess, "run", side_effect=OSError("missing gum")), redirect_stdout(out):
            usage.section("Cache efficiency")
        self.assertIn("Cache efficiency", out.getvalue())

    def test_empty_report(self):
        args = SimpleNamespace(start="2026-01-01", end="2026-01-31", agent="all", mode="report", top=15)
        out = io.StringIO()
        with redirect_stdout(out):
            usage.report([], [], {}, Counter(), args)
        self.assertIn("no usage", out.getvalue())
        self.assertIn("$0.00", out.getvalue())

    def test_timezone_and_control_safety(self):
        self.assertEqual(usage.day("2026-02-01T23:30:00-02:00"), "2026-02-02")
        self.assertNotIn("\x1b", usage.clean("title\x1b[31m\n"))


if __name__ == "__main__":
    unittest.main()
