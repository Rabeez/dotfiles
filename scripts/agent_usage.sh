#!/usr/bin/env bash
# Monthly coding-agent usage report powered by ccusage, enriched with local
# OpenCode and Pi session metadata and tool activity.

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
for lib in "$SCRIPT_DIR"/lib/*.sh; do source "$lib"; done

require_cmd gum jq npx awk date

usage() {
	local name
	name=$(basename "$0")
	cat <<EOF
$name: unified coding-agent usage report

Usage: $name [OPTIONS]

Modes (mutually exclusive):
  (default)       Detailed report for the current month-to-date.
  -ts [N]         Monthly time-series for N completed months plus current MTD
                  (default: 6).
  -s [N]          Top N sessions by tokens (default: 15).

Filters:
  -m YYYY-MM      Report a specific month. Valid with the default and -s modes.
  -a AGENT        Limit usage to one ccusage agent ID, such as pi, opencode,
                  claude, codex, copilot, or gemini (default: all).

Other:
  -h, --help      Show this help message and exit.

Data sources:
  ccusage         Unified token, cost, model, daily, monthly, and session usage.
  OpenCode V2 API Session workspace/title metadata and tool counts.
  Pi JSONL        Session workspace/title metadata and historical tool counts.

Pi sessions are read from ~/.pi/agent/sessions and sessions-archive. Agents
supported by ccusage remain visible even when no local metadata enricher exists.
EOF
}

section() {
	gum style --bold --underline --foreground 12 "$1"
}

subtle() {
	gum style --faint "$1"
}

fmt_tokens() {
	awk -v n="${1:-0}" 'BEGIN {
		if (n >= 1e9) printf "%.1fB", n/1e9;
		else if (n >= 1e6) printf "%.1fM", n/1e6;
		else if (n >= 1e3) printf "%.1fK", n/1e3;
		else printf "%d", n;
	}'
}

fmt_cost() {
	awk -v n="${1:-0}" 'BEGIN { printf "$%.2f", n }'
}

# Portable date arithmetic (GNU date -d on Linux, BSD date -j/-v on macOS).
_date_shift() {
	local base="$1" shift="$2" fmt="${3:-%Y-%m-%d}"
	case "$fmt" in +*) ;; *) fmt="+$fmt" ;; esac
	if date -d "$base $shift" "$fmt" >/dev/null 2>&1; then
		date -d "$base $shift" "$fmt"
	else
		local bsd_shift
		bsd_shift=$(printf '%s' "$shift" | awk '{
			n=$1; unit=$2; gsub(/^\+/, "", n)
			if (n ~ /^-/) { sign="-"; sub(/^-/, "", n) } else { sign="+" }
			if (unit ~ /^day/) u="d"; else if (unit ~ /^month/) u="m"; else if (unit ~ /^year/) u="y"; else u="d"
			printf "%s%s%s", sign, n, u
		}')
		date -j -v"$bsd_shift" -f "%Y-%m-%d" "$base" "$fmt" 2>/dev/null
	fi
}

_date_fmt() {
	local base="$1" fmt="$2"
	case "$fmt" in +*) ;; *) fmt="+$fmt" ;; esac
	if date -d "$base" "$fmt" >/dev/null 2>&1; then
		date -d "$base" "$fmt"
	else
		date -j -f "%Y-%m-%d" "$base" "$fmt" 2>/dev/null
	fi
}

_date_from_epoch() {
	local epoch="$1" fmt="${2:-%Y-%m-%d}"
	case "$fmt" in +*) ;; *) fmt="+$fmt" ;; esac
	if date -d "@$epoch" "$fmt" >/dev/null 2>&1; then
		date -d "@$epoch" "$fmt"
	else
		date -r "$epoch" "$fmt" 2>/dev/null
	fi
}

terminal_columns() {
	local cols
	cols=$( (stty size </dev/tty) 2>/dev/null | awk '{print $2}')
	if [ -z "$cols" ] || ! [[ "$cols" =~ ^[0-9]+$ ]]; then
		cols=$(tput cols 2>/dev/null || true)
	fi
	if [ -z "$cols" ] || ! [[ "$cols" =~ ^[0-9]+$ ]] || [ "$cols" -lt 80 ]; then
		cols="${COLUMNS:-160}"
	fi
	if ! [[ "$cols" =~ ^[0-9]+$ ]] || [ "$cols" -lt 80 ]; then
		cols=160
	fi
	printf '%s\n' "$cols"
}

MODE="report"
TARGET_MONTH=""
AGENT_FILTER="all"
TOP_N=15
SERIES_MONTHS=6

while [ $# -gt 0 ]; do
	case "$1" in
		-m | --month)
			[ -n "${2:-}" ] || {
				log_error "$1 requires YYYY-MM"
				exit 1
			}
			TARGET_MONTH="$2"
			shift 2
			;;
		-a | --agent)
			[ -n "${2:-}" ] || {
				log_error "$1 requires an agent ID"
				exit 1
			}
			AGENT_FILTER=$(printf '%s' "$2" | tr '[:upper:]' '[:lower:]')
			shift 2
			;;
		-ts | --timeseries)
			[ "$MODE" = "report" ] || {
				log_error "$1 cannot be combined with another mode"
				exit 1
			}
			MODE="timeseries"
			if [[ "${2:-}" =~ ^[1-9][0-9]*$ ]]; then
				SERIES_MONTHS="$2"
				shift 2
			else
				shift
			fi
			;;
		-s | --sessions)
			[ "$MODE" = "report" ] || {
				log_error "$1 cannot be combined with another mode"
				exit 1
			}
			MODE="sessions"
			if [[ "${2:-}" =~ ^[1-9][0-9]*$ ]]; then
				TOP_N="$2"
				shift 2
			else
				shift
			fi
			;;
		-h | --help)
			usage
			exit 0
			;;
		*)
			log_error "Unknown argument: $1"
			usage >&2
			exit 1
			;;
	esac
done

if [ "$MODE" = "timeseries" ] && [ -n "$TARGET_MONTH" ]; then
	log_error "-ts and -m are mutually exclusive"
	exit 1
fi

if [ -n "$TARGET_MONTH" ]; then
	if ! [[ "$TARGET_MONTH" =~ ^[0-9]{4}-(0[1-9]|1[0-2])$ ]]; then
		log_error "Invalid month: '$TARGET_MONTH' (expected YYYY-MM)"
		exit 1
	fi
	if [[ "$TARGET_MONTH" > "$(date +%Y-%m)" ]]; then
		log_error "Month $TARGET_MONTH is in the future"
		exit 1
	fi
fi

CURRENT_MONTH=$(date +%Y-%m)
TODAY=$(date +%Y-%m-%d)

if [ "$MODE" = "timeseries" ]; then
	RANGE_START=$(_date_shift "${CURRENT_MONTH}-01" "-${SERIES_MONTHS} months" +%Y-%m-%d)
	RANGE_END="$TODAY"
	PERIOD_LABEL="last $SERIES_MONTHS completed months + current MTD"
else
	REPORT_MONTH="${TARGET_MONTH:-$CURRENT_MONTH}"
	RANGE_START="${REPORT_MONTH}-01"
	if [ "$REPORT_MONTH" = "$CURRENT_MONTH" ]; then
		RANGE_END="$TODAY"
		PERIOD_LABEL="$(_date_fmt "$RANGE_START" '%Y %B') (MTD)"
	else
		RANGE_END=$(_date_shift "$(_date_shift "$RANGE_START" "+1 month" +%Y-%m-%d)" "-1 day" +%Y-%m-%d)
		PERIOD_LABEL=$(_date_fmt "$RANGE_START" '%Y %B')
	fi
fi

TMP_USAGE=$(mktemp -t agent-usage.XXXXXX.json)
TMP_META=$(mktemp -t agent-meta.XXXXXX.tsv)
TMP_TOOLS=$(mktemp -t agent-tools.XXXXXX.tsv)
trap 'rm -f "$TMP_USAGE" "$TMP_META" "$TMP_TOOLS"' EXIT

run_ccusage() {
	npx --yes ccusage@latest daily \
		--json --by-agent --sections daily,monthly,session \
		--since "$RANGE_START" --until "$RANGE_END"
}

if [ -t 1 ]; then
	if ! gum spin --spinner minidot --title "Loading agent usage..." -- \
		bash -c "npx --yes ccusage@latest daily --json --by-agent --sections daily,monthly,session --since '$RANGE_START' --until '$RANGE_END' > '$TMP_USAGE' 2>/dev/null"; then
		log_error "ccusage failed"
		exit 1
	fi
else
	log_info "Loading agent usage..."
	if ! run_ccusage >"$TMP_USAGE" 2>/dev/null; then
		log_error "ccusage failed"
		exit 1
	fi
fi

if ! jq -e '.daily and .monthly and .session' "$TMP_USAGE" >/dev/null 2>&1; then
	log_error "ccusage returned an unsupported JSON shape"
	exit 1
fi

AVAILABLE_AGENTS=$(jq -r '[.daily[].agents[]?.agent, .session[]?.agent] | unique | join(", ")' "$TMP_USAGE")
if [ "$AGENT_FILTER" != "all" ] && ! jq -e --arg agent "$AGENT_FILTER" '
	any(.daily[].agents[]?; .agent == $agent) or any(.session[]?; .agent == $agent)
' "$TMP_USAGE" >/dev/null; then
	log_warn "No $AGENT_FILTER usage in $PERIOD_LABEL${AVAILABLE_AGENTS:+ (available: $AVAILABLE_AGENTS)}"
fi

header() {
	local subtitle="$1"
	[ "$AGENT_FILTER" = "all" ] || subtitle="$subtitle · agent: $AGENT_FILTER"
	gum style \
		--border double --border-foreground 12 \
		--align center --width 64 --margin "1 2" --padding "1 3" \
		--bold \
		"AGENT USAGE REPORT" \
		"$subtitle"
}

if [ "$MODE" = "timeseries" ]; then
	header "Monthly time-series · $PERIOD_LABEL"
	section "Monthly totals"
	echo

	MONTHLY_TSV=$(jq -r --arg agent "$AGENT_FILTER" '
		.monthly[]
		| .period as $period
		| if $agent == "all" then
			[$period, .totalTokens, .totalCost,
			 ([.agents[]? | "\(.agent)=\(.totalTokens)"] | join(","))]
		  else
			(.agents[]? | select(.agent == $agent)
			 | [$period, .totalTokens, .totalCost, "\(.agent)=\(.totalTokens)"])
		  end
		| @tsv
	' "$TMP_USAGE")

	awk -F'\t' -v data="$MONTHLY_TSV" -v current="$CURRENT_MONTH" \
		-v start="$RANGE_START" -v count="$SERIES_MONTHS" '
	function fmt(n) {
		if (n >= 1e9) return sprintf("%.1fB", n/1e9);
		if (n >= 1e6) return sprintf("%.1fM", n/1e6);
		if (n >= 1e3) return sprintf("%.1fK", n/1e3);
		return sprintf("%d", n);
	}
	function bar(v, max,   width, out, i) {
		width = max > 0 ? int((v/max)*18 + 0.5) : 0; out = "";
		for (i=0; i<width; i++) out = out "⣿";
		for (i=width; i<18; i++) out = out " ";
		return out;
	}
	function breakdown(raw,   n, bits, pair, i, out) {
		if (raw == "") return "";
		n = split(raw, bits, ","); out = "";
		for (i=1; i<=n; i++) {
			split(bits[i], pair, "=");
			out = out (out == "" ? "" : ", ") pair[1] " " fmt(pair[2]);
		}
		return out;
	}
	BEGIN {
		n = split(data, lines, "\n");
		for (i=1; i<=n; i++) {
			if (lines[i] == "") continue;
			split(lines[i], f, "\t"); tok[f[1]]=f[2]+0; cost[f[1]]=f[3]+0; mix[f[1]]=f[4];
			if (tok[f[1]] > max_tok) max_tok=tok[f[1]];
			if (cost[f[1]] > max_cost) max_cost=cost[f[1]];
		}
		printf "%-13s  %8s  %-18s  %10s  %-18s  %s\n", "Month", "Tokens", "", "Cost", "", "Agent mix";
		printf "%-13s  %8s  %-18s  %10s  %-18s  %s\n", "-------------", "--------", "------------------", "----------", "------------------", "---------";
		cmd = "date -j -f \"%Y-%m-%d\" \"" start "\" +%Y-%m 2>/dev/null || date -d \"" start "\" +%Y-%m";
		cmd | getline first; close(cmd);
		for (i=0; i<=count; i++) {
			cmd = "date -j -v+" i "m -f \"%Y-%m-%d\" \"" first "-01\" +%Y-%m 2>/dev/null || date -d \"" first "-01 +" i " months\" +%Y-%m";
			cmd | getline month; close(cmd);
			label = month == current ? month " (MTD)" : month;
			printf "%-13s  %8s  %-18s  $%9.2f  %-18s  %s\n", label, fmt(tok[month]+0), bar(tok[month]+0,max_tok), cost[month]+0, bar(cost[month]+0,max_cost), breakdown(mix[month]);
			total_tok += tok[month]+0; total_cost += cost[month]+0;
		}
		printf "%-13s  %8s  %-18s  $%9.2f\n", "TOTAL", fmt(total_tok), "", total_cost;
	}'
	echo
	subtle "Source: ccusage · generated $(date +'%Y-%m-%d %H:%M:%S %Z')"
	exit 0
fi

# Session metadata is intentionally separate from ccusage accounting. It adds
# human-readable workspace/title fields without changing token or cost totals.
: >"$TMP_META"

# OpenCode metadata: prefer V2 API; fall back to local SQLite for historical IDs.
if command -v opencode >/dev/null 2>&1 && command -v python3 >/dev/null 2>&1; then
	jq -r --arg agent "$AGENT_FILTER" '
		.session[] | select($agent == "all" or .agent == "opencode") | .period
	' "$TMP_USAGE" | python3 "$SCRIPT_DIR/lib/opencode_api.py" 2>/dev/null \
		| awk -F'\t' '{print "opencode\t"$1"\t"$3"\t"$2}' >>"$TMP_META" || true
	# Fallback for session IDs not exposed by the running V2 API.
	if [ -r "$HOME/.local/share/opencode/opencode.db" ]; then
		python3 - "$TMP_USAGE" "$TMP_META" <<'PY' >>"$TMP_META" 2>/dev/null || true
import json, os, sqlite3, sys
usage, meta = sys.argv[1], sys.argv[2]
with open(usage) as f: data = json.load(f)
ids = [s["period"] for s in data.get("session", []) if s.get("agent") == "opencode"]
found = set()
with open(meta) as f:
    for line in f:
        parts = line.rstrip("\n").split("\t")
        if len(parts) >= 2 and parts[0] == "opencode":
            found.add(parts[1])
missing = [sid for sid in dict.fromkeys(ids) if sid not in found]
if not missing: raise SystemExit
db = os.path.expanduser("~/.local/share/opencode/opencode.db")
if not os.path.exists(db): raise SystemExit
con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
q = f"SELECT id,title,directory FROM session WHERE id IN ({','.join(['?']*len(missing))})"
for sid, title, directory in con.execute(q, missing):
    title = str(title or "").replace("\t", " ").replace("\n", " ")
    directory = str(directory or "").replace("\t", " ").replace("\n", " ")
    print(f"opencode\t{sid}\t{directory}\t{title}")
PY
	fi
elif [ -r "$HOME/.local/share/opencode/opencode.db" ]; then
	sqlite3 -readonly -separator $'\t' "$HOME/.local/share/opencode/opencode.db" '
		SELECT "opencode", id, replace(replace(directory, char(9), " "), char(10), " "),
		       replace(replace(title, char(9), " "), char(10), " ")
		FROM session;
	' >>"$TMP_META" 2>/dev/null || true
fi

append_pi_metadata() {
	local root="$1"
	[ -d "$root" ] || return 0
	while IFS= read -r -d '' file; do
		jq -sr '
			map(select(.type == "session"))[0] as $header
			| if $header == null then empty else
				["pi", $header.id, ($header.cwd // ""),
				 ([.[] | select(.type == "session_info") | .name] | last // "")]
				| @tsv
			  end
		' "$file" 2>/dev/null || true
	done < <(find "$root" -type f -name '*.jsonl' -print0 2>/dev/null)
}

append_pi_metadata "$HOME/.pi/agent/sessions" >>"$TMP_META"
append_pi_metadata "$HOME/.pi/agent/sessions-archive" >>"$TMP_META"

if [ "$MODE" = "sessions" ]; then
	header "Top $TOP_N sessions · $PERIOD_LABEL"
	section "Top sessions by token usage"
	echo

	SESSION_TSV=$(jq -r --arg agent "$AGENT_FILTER" --argjson limit "$TOP_N" '
		[.session[] | select($agent == "all" or .agent == $agent)]
		| sort_by(-.totalTokens)[:$limit][]
		| [
			.agent,
			.period,
			(.metadata.lastActivity[0:10] // ""),
			([.modelsUsed[]?] | join(",")),
			.totalTokens,
			.totalCost
		  ]
		| @tsv
	' "$TMP_USAGE")

	printf '%s\n' "$SESSION_TSV" | awk -F'\t' -v OFS='\t' '
		FILENAME != "-" { workspace[$1 SUBSEP $2]=$3; title[$1 SUBSEP $2]=$4; next }
		NF >= 6 {
			key=$1 SUBSEP $2;
			print $3, $1, workspace[key], (title[key] != "" ? title[key] : $2), $4, $5, $6;
		}
	' "$TMP_META" - | awk -F'\t' -v cols="$(terminal_columns)" '
	function fmt(n) {
		if (n >= 1e9) return sprintf("%.1fB", n/1e9);
		if (n >= 1e6) return sprintf("%.1fM", n/1e6);
		if (n >= 1e3) return sprintf("%.1fK", n/1e3);
		return sprintf("%d", n);
	}
	function leaf(path,   bits, n) { n=split(path,bits,"/"); return n ? bits[n] : path; }
	function trunc(text,width) { return length(text)<=width ? text : substr(text,1,width-1) "…"; }
	function line(char,width,   out,i) { out=""; for(i=0;i<width;i++) out=out char; return out; }
	{
		n++; date[n]=$1; agent[n]=$2; workspace[n]=leaf($3); title[n]=$4; model[n]=$5; tokens[n]=$6+0; cost[n]=$7+0;
	}
	END {
		if (n == 0) { print "  (no sessions in this period)"; exit; }
		fixed=4+10+10+8+9+12; remain=cols-fixed;
		if (remain < 48) remain=48;
		wsw=int(remain*.25); titlew=int(remain*.45); modelw=remain-wsw-titlew;
		if (wsw<12) wsw=12; if (titlew<22) titlew=22; if (modelw<14) modelw=14;
		format="%-4s  %-10s  %-10s  %-" wsw "s  %-" titlew "s  %-" modelw "s  %8s  %9s\n";
		printf format,"#","Date","Agent","Workspace","Title","Model(s)","Tokens","Cost";
		printf format,"----","----------","----------",line("-",wsw),line("-",titlew),line("-",modelw),"--------","---------";
		for(i=1;i<=n;i++) {
			printf format,i,date[i],agent[i],trunc(workspace[i],wsw),trunc(title[i],titlew),trunc(model[i],modelw),fmt(tokens[i]),sprintf("$%.2f",cost[i]);
			total_tokens+=tokens[i]; total_cost+=cost[i];
		}
		printf format,"","","","","TOP " n " TOTAL","",fmt(total_tokens),sprintf("$%.2f",total_cost);
	}'
	echo
	subtle "Usage: ccusage · OpenCode V2 API metadata · Pi JSONL"
	subtle "Report generated: $(date +'%Y-%m-%d %H:%M:%S %Z')"
	exit 0
fi

header "$PERIOD_LABEL"

section "Overview"
echo

TOTALS=$(jq -r --arg agent "$AGENT_FILTER" '
	if $agent == "all" then .daily
	else [.daily[] | .agents[]? | select(.agent == $agent)]
	end
	| [
		length,
		(map(.totalCost) | add // 0),
		(map(.totalTokens) | add // 0),
		(map(.inputTokens) | add // 0),
		(map(.outputTokens) | add // 0),
		(map(.cacheReadTokens) | add // 0),
		(map(.cacheCreationTokens) | add // 0)
	  ]
	| @tsv
' "$TMP_USAGE")
read -r ACTIVE_DAYS TOTAL_COST TOTAL_TOKENS INPUT_TOKENS OUTPUT_TOKENS CACHE_READ CACHE_WRITE <<<"$TOTALS"

AVG_COST=$(awk -v cost="$TOTAL_COST" -v days="$ACTIVE_DAYS" 'BEGIN {
	value=0; if (days > 0) value=cost/days; printf "%.2f", value
}')
if [ "${REPORT_MONTH:-$CURRENT_MONTH}" = "$CURRENT_MONTH" ]; then
	ELAPSED_DAYS=$(date +%d | sed 's/^0//')
	DAYS_IN_MONTH=$(_date_shift "$(_date_shift "$CURRENT_MONTH-01" "+1 month" +%Y-%m-%d)" "-1 day" +%d | sed 's/^0//')
	PROJECTED_COST=$(awk -v cost="$TOTAL_COST" -v elapsed="$ELAPSED_DAYS" -v days="$DAYS_IN_MONTH" 'BEGIN {
		value=0; if (elapsed > 0) value=(cost/elapsed)*days; printf "%.2f", value
	}')
else
	PROJECTED_COST=$(awk -v cost="$TOTAL_COST" 'BEGIN { printf "%.2f", cost }')
fi

{
	printf "Active days\t%s\n" "$ACTIVE_DAYS"
	printf "Total sessions\t%s\n" "$(jq --arg agent "$AGENT_FILTER" '[.session[] | select($agent == "all" or .agent == $agent)] | length' "$TMP_USAGE")"
	printf "Total tokens\t%s\n" "$(fmt_tokens "$TOTAL_TOKENS")"
	printf "Total cost\t%s\n" "$(fmt_cost "$TOTAL_COST")"
	printf "Avg cost / active day\t\$%s\n" "$AVG_COST"
	printf "Projected month cost\t\$%s\n" "$PROJECTED_COST"
} | gum table --print --separator=$'\t' --columns "Metric,Value" 2>/dev/null || true
echo

section "Usage by agent"
echo

jq -r '
	[.session[]] as $sessions
	| [.daily[] | .period as $period | .agents[]? | . + {period: $period}]
	| group_by(.agent)
	| map(. as $rows | $rows[0].agent as $agentName | {
		agent: $agentName,
		days: ([.[].period] | unique | length),
		sessions: ($sessions | map(select(.agent == $agentName)) | length),
		tokens: (map(.totalTokens) | add // 0),
		cost: (map(.totalCost) | add // 0)
	  })
	| sort_by(-.tokens)[]
	| [.agent, .days, .sessions, .tokens, .cost]
	| @tsv
' "$TMP_USAGE" | awk -F'\t' -v filter="$AGENT_FILTER" '
	function fmt(n) {
		if (n >= 1e9) return sprintf("%.1fB", n/1e9);
		if (n >= 1e6) return sprintf("%.1fM", n/1e6);
		if (n >= 1e3) return sprintf("%.1fK", n/1e3);
		return sprintf("%d", n);
	}
	BEGIN { printf "%-14s %8s %10s %12s %12s\n", "Agent", "Days", "Sessions", "Tokens", "Cost"; }
	filter == "all" || $1 == filter { printf "%-14s %8d %10d %12s $%11.2f\n", $1, $2, $3, fmt($4), $5; found=1 }
	END { if (!found) print "  (no agent usage in this period)"; }
'
echo

if { [ "$AGENT_FILTER" = "all" ] || [ "$AGENT_FILTER" = "opencode" ]; } && command -v opencode >/dev/null 2>&1; then
	section "Usage by provider (OpenCode)"
	echo
	START_MS=$(( $(_date_shift "$RANGE_START" "+0 day" +%s) * 1000 ))
	END_MS=$(( $(_date_shift "$RANGE_END" "+1 day" +%s) * 1000 ))
	opencode api get "/api/experimental/session/stats?from=$START_MS&to=$END_MS&tools=none" 2>/dev/null | python3 -c '
import json, sys
try:
    d=json.load(sys.stdin)["data"]
except Exception:
    raise SystemExit
prov={}
for m in d.get("models", []):
    p=m.get("model",{}).get("providerID","unknown")
    t=m.get("tokens",{})
    c=t.get("cache",{})
    r=prov.setdefault(p,{"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"cost":0.0,"models":set()})
    r["input"]+=t.get("input",0) or 0
    r["output"]+=t.get("output",0) or 0
    r["cacheRead"]+=c.get("read",0) or 0
    r["cacheWrite"]+=c.get("write",0) or 0
    r["cost"]+=m.get("cost",0) or 0
    mid=m.get("model",{}).get("id")
    if mid: r["models"].add(mid)
def fmt(n):
    n=int(n)
    for s,v in (("B",1e9),("M",1e6),("K",1e3)):
        if n>=v: return f"{n/v:.1f}{s}"
    return str(n)
rows=sorted(prov.items(), key=lambda kv: -(sum(kv[1][k] for k in ("input","output","cacheRead","cacheWrite"))))
print("Provider         Tokens       Cost        In       Out    CacheR    CacheW  Models")
if not rows:
    print("  (no OpenCode provider usage in this period)")
for p,r in rows:
    tokens=r["input"]+r["output"]+r["cacheRead"]+r["cacheWrite"]
    models=", ".join(sorted(r["models"]))
    print(f"{p[:16]:<16} {fmt(tokens):>10} ${r["cost"]:>9.2f} {fmt(r["input"]):>9} {fmt(r["output"]):>9} {fmt(r["cacheRead"]):>9} {fmt(r["cacheWrite"]):>9}  {models}")
' || echo "  (OpenCode provider stats unavailable)"
	echo
fi

section "Daily time-series"
echo

DAILY_TSV=$(jq -r --arg agent "$AGENT_FILTER" '
	.daily[]
	| .period as $period
	| if $agent == "all" then [$period, .totalTokens, .totalCost]
	  else (.agents[]? | select(.agent == $agent) | [$period, .totalTokens, .totalCost])
	  end
	| @tsv
' "$TMP_USAGE")

awk -F'\t' -v data="$DAILY_TSV" -v start="$RANGE_START" -v finish="$RANGE_END" '
	function fmt(n) {
		if (n >= 1e9) return sprintf("%.1fB", n/1e9);
		if (n >= 1e6) return sprintf("%.1fM", n/1e6);
		if (n >= 1e3) return sprintf("%.1fK", n/1e3);
		return sprintf("%d", n);
	}
	function bar(v,max,   width,out,i) {
		width=max>0?int((v/max)*18+.5):0; out="";
		for(i=0;i<width;i++) out=out "⣿"; for(i=width;i<18;i++) out=out " "; return out;
	}
	BEGIN {
		n=split(data,lines,"\n");
		for(i=1;i<=n;i++) { if(lines[i]=="") continue; split(lines[i],f,"\t"); tok[f[1]]=f[2]+0; cost[f[1]]=f[3]+0; if(tok[f[1]]>mt)mt=tok[f[1]]; if(cost[f[1]]>mc)mc=cost[f[1]]; }
		printf "%-10s  %9s  %-18s  %10s  %-18s\n","Date","Tokens","","Cost","";
		printf "%-10s  %9s  %-18s  %10s  %-18s\n","----------","---------","------------------","----------","------------------";
		day=start;
		while(1) {
			printf "%-10s  %9s  %-18s  $%9.2f  %-18s\n",day,fmt(tok[day]+0),bar(tok[day]+0,mt),cost[day]+0,bar(cost[day]+0,mc);
			if(day==finish) break;
			cmd="date -j -v+1d -f \"%Y-%m-%d\" \"" day "\" +%Y-%m-%d 2>/dev/null || date -d \"" day " +1 day\" +%Y-%m-%d";
			if((cmd|getline next_day)<=0 || next_day==day) { close(cmd); break; }
			close(cmd); day=next_day;
		}
	}'
echo

section "Model usage"
echo

jq -r --arg agent "$AGENT_FILTER" '
	[.daily[] | .agents[]? | select($agent == "all" or .agent == $agent)
	 | .agent as $agentName
	 | .modelBreakdowns[]?
	 | . + {agent: $agentName}]
	| group_by([.agent, .modelName])
	| map({
		agent: .[0].agent,
		model: .[0].modelName,
		input: (map(.inputTokens) | add // 0),
		output: (map(.outputTokens) | add // 0),
		cacheRead: (map(.cacheReadTokens) | add // 0),
		cacheWrite: (map(.cacheCreationTokens) | add // 0),
		cost: (map(.cost) | add // 0)
	  })
	| map(. + {tokens: (.input + .output + .cacheRead + .cacheWrite)})
	| sort_by(-.tokens)[]
	| [.agent, .model, .tokens, .cost, .input, .output, .cacheRead, .cacheWrite]
	| @tsv
' "$TMP_USAGE" | awk -F'\t' '
	function fmt(n) {
		if (n >= 1e9) return sprintf("%.1fB", n/1e9);
		if (n >= 1e6) return sprintf("%.1fM", n/1e6);
		if (n >= 1e3) return sprintf("%.1fK", n/1e3);
		return sprintf("%d", n);
	}
	BEGIN { printf "%-12s %-30s %10s %10s %9s %9s %9s %9s\n","Agent","Model","Tokens","Cost","In","Out","CacheR","CacheW"; }
	{ printf "%-12s %-30s %10s $%9.2f %9s %9s %9s %9s\n",substr($1,1,12),substr($2,1,30),fmt($3),$4,fmt($5),fmt($6),fmt($7),fmt($8); found=1 }
	END { if (!found) print "  (no model usage in this period)"; }
'
echo

# Raw tool activity enriches ccusage. OpenCode V2 API provides tool summaries;
# Pi tool names come from local JSONL.
: >"$TMP_TOOLS"
START_MS=$(( $(_date_shift "$RANGE_START" "+0 day" +%s) * 1000 ))
END_MS=$(( $(_date_shift "$RANGE_END" "+1 day" +%s) * 1000 ))

if { [ "$AGENT_FILTER" = "all" ] || [ "$AGENT_FILTER" = "opencode" ]; } && command -v opencode >/dev/null 2>&1; then
	opencode api get "/api/experimental/session/stats?from=$START_MS&to=$END_MS&tools=detail" 2>/dev/null \
		| jq -r '
			(.data.tools // {}) as $t
			| if $t.mode == "detail" then
				($t.usage // [])[] | ["opencode", .name, .calls]
			  else
				($t.totals // {}) | to_entries[] | ["opencode", .key, .value]
			  end
			| @tsv
		' >>"$TMP_TOOLS" || true
fi

append_pi_tools() {
	local root="$1"
	[ -d "$root" ] || return 0
	while IFS= read -r -d '' file; do
		jq -r --arg start "$RANGE_START" --arg end "$RANGE_END" '
			select(.type == "message" and .message.role == "toolResult")
			| select(.timestamp[0:10] >= $start and .timestamp[0:10] <= $end)
			| ["pi", (.message.toolName // "unknown"), 1]
			| @tsv
		' "$file" 2>/dev/null || true
	done < <(find "$root" -type f -name '*.jsonl' -print0 2>/dev/null)
}

if [ "$AGENT_FILTER" = "all" ] || [ "$AGENT_FILTER" = "pi" ]; then
	append_pi_tools "$HOME/.pi/agent/sessions" >>"$TMP_TOOLS"
	append_pi_tools "$HOME/.pi/agent/sessions-archive" >>"$TMP_TOOLS"
fi

section "Tool usage (OpenCode + Pi)"
echo

awk -F'\t' '
	NF >= 3 { key=$1 SUBSEP $2; count[key]+=$3; total+=$3 }
	END {
		for(key in count) {
			split(key,b,SUBSEP); share=0;
			if (total > 0) share=(count[key]/total)*100;
			printf "%s\t%s\t%d\t%.2f\n",b[1],b[2],count[key],share;
		}
	}
' "$TMP_TOOLS" | sort -t $'\t' -k3,3nr | awk -F'\t' '
	BEGIN { printf "%-12s %-34s %10s %8s\n","Agent","Tool","Calls","Share"; }
	NR <= 15 { printf "%-12s %-34s %10d %7.2f%%\n",substr($1,1,12),substr($2,1,34),$3,$4; found=1 }
	END { if (!found) print "  (no OpenCode or Pi tool activity in this period)"; }
'
echo

section "Cache efficiency"
echo

awk -v input="$INPUT_TOKENS" -v output="$OUTPUT_TOKENS" -v read="$CACHE_READ" -v write="$CACHE_WRITE" 'BEGIN {
	total=input+output+read+write;
	hit=(input+read)>0 ? (read/(input+read))*100 : 0;
	ratio=write>0 ? read/write : 0;
	output_share=total>0 ? (output/total)*100 : 0;
	printf "  Cache hit ratio : %.1f%%\n",hit;
	printf "  Read/write ratio: %.1fx\n",ratio;
	printf "  Output share    : %.2f%% of counted tokens\n",output_share;
}'
echo

subtle "Usage: ccusage · OpenCode V2 API tools · Pi JSONL"
subtle "Report generated: $(date +'%Y-%m-%d %H:%M:%S %Z')"
