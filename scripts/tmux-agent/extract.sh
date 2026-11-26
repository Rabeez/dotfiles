#!/usr/bin/env bash
# extract.sh — emit a TAB-separated plain-text table of OpenCode and Pi panes.
#
# Columns (tab-separated, no color, no padding):
#   1. pane_id           e.g. %64 (kept for action step; hidden in picker)
#   2. agent             "* <agent>" if current pane, else "  <agent>"
#   3. state             BUSY | WAIT | IDLE | DONE | DEAD | UNKNOWN
#   4. dirname           basename of scout's workingDirectory (or pane cwd)
#   5. tmux_session      from #{session_name}
#   6. title             OpenCode session title (or "—" if not resolvable)
#   7. mru_key           numeric sort key (time_updated); 0 if unknown
#
# Enumeration model:
#   1. Prefer tmux-scout entries for OpenCode and Pi so lifecycle state is exact.
#   2. Walk each live pane's process tree for direct opencode/pi processes when
#      scout has not observed the session yet. This keeps restored and already-
#      running panes discoverable while their integrations initialize.
#   3. Resolve OpenCode titles via one batched SQLite query; Pi titles come from
#      scout or the pane title.
#
# Session-id resolution per (deduped) scout entry:
#   1. Key format "opencode-ses_XXX" → strip prefix → SQLite lookup.
#   2. Placeholder key "tmux-pane:%X:opencode" → scout's sessionTitle if
#      non-placeholder, else "—". Directory and state are still reported.
#
# The picker deliberately does NOT filter by tmux's #{pane_current_command}
# because that misses panes running opencode under a wrapper (e.g. pixi).

set -uo pipefail

DB="$HOME/.local/share/opencode/opencode.db"
SCOUT="$HOME/.tmux-scout/status.json"
CACHE_DIR="$HOME/.cache/tmux-agent"
CACHE_FILE="$CACHE_DIR/pane-titles.tsv"
CURRENT_PANE="${TMUX_PANE:-}"

# Missing scout state is normal before the integration's first event. The
# process-tree pass below can still discover live OpenCode and Pi panes.
mkdir -p "$CACHE_DIR"

# --- last-known-title cache -------------------------------------------------
# Persist resolved titles across runs so that after a tmux-resurrect (which
# strips scout's session-id tagging on bare `opencode --port` panes), we can
# still show the last title we knew for a given pane instead of "—".
#
# Cache format (TSV, one row per key):
#   pane_id \t tmux_session_name \t working_directory \t title
#
# Key = (pane_id, tmux_session, working_directory). This survives resurrect
# because tmux-resurrect restores pane_id + session_name; working_directory
# discriminates two `--port` servers in the same tmux session.
CACHE_KEYS=()
CACHE_TITLES=()
if [[ -r "$CACHE_FILE" ]]; then
	while IFS=$'\t' read -r c_pane c_sess c_wd c_title; do
		[[ -z "$c_pane" ]] && continue
		CACHE_KEYS+=("$c_pane|$c_sess|$c_wd")
		CACHE_TITLES+=("$c_title")
	done <"$CACHE_FILE"
fi

# Titles we resolve this run; flushed to the cache at end.
CACHE_UPDATE_KEYS=()
CACHE_UPDATE_TITLES=()

# Bash 3.2 has no associative arrays. Maps in this script are represented by
# parallel indexed arrays; this helper returns the matching index in MAP_INDEX.
map_find_index() {
	local needle="$1"
	shift
	local value
	local i=0
	MAP_INDEX=-1
	for value in "$@"; do
		if [[ "$value" == "$needle" ]]; then
			MAP_INDEX=$i
			return 0
		fi
		i=$((i + 1))
	done
	return 1
}

pid_matches_agent() {
	local pid="$1"
	local agent="$2"
	local command
	command="$(ps -p "$pid" -o comm= 2>/dev/null)"
	command="${command##*/}"
	[[ "$command" == "$agent" ]]
}

# --- phase → status tag ------------------------------------------------------
# Scout's 8 canonical phases (session-contract.js) are collapsed to 5 display
# tags for the picker:
#   BUSY  = actively processing (running)
#   WAIT  = blocked on user input (approval or answer) — needs attention
#   IDLE  = discovered, no session events yet
#   DONE  = latest turn finished (completed or interrupted)
#   DEAD  = process/pane gone (crashed or stale)
phase_to_tag() {
	case "$1" in
	running) echo BUSY ;;
	waitingForApproval | waitingForAnswer) echo WAIT ;;
	idle) echo IDLE ;;
	completed | interrupted) echo DONE ;;
	crashed | stale) echo DEAD ;;
	*) echo UNKNOWN ;;
	esac
}

# --- sqlite lookup (batched) ------------------------------------------------
# Given a list of session ids on stdin (one per line), emit tab-separated
#   sid \t title \t directory \t time_updated
# for every session found. Uses a single sqlite process.
sqlite_lookup_batch() {
	# Prefer the V2 API. Keep SQLite only as a fallback for legacy-only sessions.
	local ids api_rows
	ids="$(cat)"
	[[ -n "$ids" ]] || return 0
	if command -v python3 >/dev/null 2>&1 && command -v opencode >/dev/null 2>&1; then
		api_rows="$(printf '%s\n' "$ids" | python3 "$(dirname "${BASH_SOURCE[0]}")/../lib/opencode_api.py" 2>/dev/null)"
		[[ -z "$api_rows" ]] || printf '%s\n' "$api_rows"
		# Query only IDs the current API did not return.
		ids="$(printf '%s\n' "$ids" | awk -F '\t' -v rows="$api_rows" '
			BEGIN { n=split(rows,a,"\n"); for(i=1;i<=n;i++){split(a[i],b,"\t"); found[b[1]]=1} }
			!found[$1]
		')"
	fi
	[[ -n "$ids" ]] || return 0
	[[ ! -r "$DB" ]] && return 0
	printf '%s\n' "$ids" | awk '
		BEGIN { printf "SELECT id, title, directory, time_updated FROM session WHERE id IN (" }
		{
			gsub(/'\''/, "\x27\x27")
			if (NR > 1) printf ","
			printf "'\''%s'\''", $0
		}
		END { print ");" }
	' | sqlite3 -separator $'\t' "$DB" 2>/dev/null
}

# --- build map of live tmux panes: pane_id -> session_name ------------------
LIVE_PANES=()
LIVE_PANE_SESSIONS=()
LIVE_PANE_PIDS=()
LIVE_PANE_DIRS=()
LIVE_PANE_TITLES=()
while IFS='|' read -r pane sess pane_pid pane_dir pane_title; do
	if [[ -n "$pane" ]]; then
		LIVE_PANES+=("$pane")
		LIVE_PANE_SESSIONS+=("$sess")
		LIVE_PANE_PIDS+=("$pane_pid")
		LIVE_PANE_DIRS+=("$pane_dir")
		LIVE_PANE_TITLES+=("$pane_title")
	fi
done < <(tmux list-panes -a -F '#{pane_id}|#{session_name}|#{pane_pid}|#{pane_current_path}|#{pane_title}' 2>/dev/null || true)

# --- pass 1: collect scout entries, one per pane (best entry wins) ----------
# jq stream: pane_id  pid  phase  key  sessionTitle  workingDirectory  lastUpdated
#
# Best-entry priority per pane_id:
#   1) alive PID beats dead PID
#   2) real OpenCode/Pi session key beats a "tmux-pane:*" placeholder
#   3) higher lastUpdated wins
# Encoded as a sortable score: alive(1) * 1e18 + realKey(1) * 1e15 + lastUpdated
# We stream through, keep the highest score per pane_id.
BEST_PANES=()
BEST_AGENTS=()
BEST_SCORES=()
BEST_PIDS=()
BEST_PHASES=()
BEST_KEYS=()
BEST_TITLES=()
BEST_WDS=()
BEST_MRUS=()

while IFS=$'\x1f' read -r pane agent pid phase key stitle wdir lupd; do
	[[ -z "$pane" ]] && continue
	# only consider entries whose pane still exists in tmux
	map_find_index "$pane" "${LIVE_PANES[@]-}" || continue

	alive=0
	if [[ -n "$pid" && "$pid" != "0" && "$pid" != "null" ]]; then
		if kill -0 "$pid" 2>/dev/null && pid_matches_agent "$pid" "$agent"; then alive=1; fi
	fi

	real=0
	[[ "$key" == opencode-ses_* || "$key" == pi-* ]] && real=1

	# Composite score for "best entry per pane". Bash arithmetic is 64-bit on
	# modern platforms; lastUpdated (ms since epoch) is ~1.8e12 today, well
	# below 2^62. We use plain bash to avoid forking awk per iteration.
	score=$((alive * 2000000000000000000 + real * 1000000000000000 + ${lupd:-0}))

	map_find_index "$pane" "${BEST_PANES[@]-}"
	best_index=$MAP_INDEX
	if ((best_index >= 0)); then
		prev="${BEST_SCORES[$best_index]}"
	else
		prev=""
	fi
	if [[ -z "$prev" ]] || [[ "$score" -gt "$prev" ]]; then
		if ((best_index < 0)); then
			best_index=${#BEST_PANES[@]}
			BEST_PANES+=("$pane")
			BEST_AGENTS+=("")
			BEST_SCORES+=("")
			BEST_PIDS+=("")
			BEST_PHASES+=("")
			BEST_KEYS+=("")
			BEST_TITLES+=("")
			BEST_WDS+=("")
			BEST_MRUS+=("")
		fi
		BEST_SCORES[$best_index]="$score"
		BEST_AGENTS[$best_index]="$agent"
		BEST_PIDS[$best_index]="$pid"
		BEST_PHASES[$best_index]="$phase"
		BEST_KEYS[$best_index]="$key"
		BEST_TITLES[$best_index]="$stitle"
		BEST_WDS[$best_index]="$wdir"
		BEST_MRUS[$best_index]="${lupd:-0}"
	fi
done < <(jq -r '
	.sessions // {}
	| to_entries[]
	| select(.value.agentType == "opencode" or .value.agentType == "pi")
	| select(.value.tmuxPane != null)
	| [
		.value.tmuxPane,
		.value.agentType,
		((.value.pid // 0) | tostring),
		(.value.phase // "unknown"),
		.key,
		(.value.sessionTitle // ""),
		(.value.workingDirectory // ""),
		((.value.lastUpdated // 0) | tostring)
	  ]
	| map(tostring | gsub("[\r\n\t\u001f]"; " "))
	| join("\u001f")
' "$SCOUT" 2>/dev/null || true)

# --- pass 2: drop dead entries; collect session ids to look up --------------
PANES=()
UNIQUE_IDS=()
for ((i = 0; i < ${#BEST_PANES[@]}; i++)); do
	pane="${BEST_PANES[$i]}"
	agent="${BEST_AGENTS[$i]}"
	pid="${BEST_PIDS[$i]}"
	# require alive pid (drop crashed/stale/dead panes entirely)
	if [[ -z "$pid" || "$pid" == "0" || "$pid" == "null" ]]; then continue; fi
	kill -0 "$pid" 2>/dev/null || continue
	pid_matches_agent "$pid" "$agent" || continue

	PANES+=("$pane")

	key="${BEST_KEYS[$i]}"
	if [[ "$key" == opencode-ses_* ]]; then
		sid="${key#opencode-}"
		if ! map_find_index "$sid" "${UNIQUE_IDS[@]-}"; then
			UNIQUE_IDS+=("$sid")
		fi
	fi
done

# --- process-tree fallback ---------------------------------------------------
# Scout events are preferred, but the picker must still show agents that were
# started before an integration was installed/reloaded. Cache one ps snapshot,
# then map exact opencode/pi process names back to their pane root process.
PROC_PIDS=()
PROC_PPIDS=()
AGENT_PIDS=()
AGENT_TYPES=()
while read -r proc_pid proc_ppid proc_command; do
	[[ -z "$proc_pid" || -z "$proc_ppid" || -z "$proc_command" ]] && continue
	PROC_PIDS+=("$proc_pid")
	PROC_PPIDS+=("$proc_ppid")
	proc_name="${proc_command##*/}"
	case "$proc_name" in
	opencode | pi)
		AGENT_PIDS+=("$proc_pid")
		AGENT_TYPES+=("$proc_name")
		;;
	esac
done < <(ps -axo pid=,ppid=,comm= 2>/dev/null || true)

process_descends_from() {
	local child="$1"
	local root="$2"
	local depth=0
	while [[ -n "$child" && "$child" != "0" && $depth -lt 16 ]]; do
		[[ "$child" == "$root" ]] && return 0
		map_find_index "$child" "${PROC_PIDS[@]-}" || return 1
		child="${PROC_PPIDS[$MAP_INDEX]}"
		depth=$((depth + 1))
	done
	return 1
}

for ((live_index = 0; live_index < ${#LIVE_PANES[@]}; live_index++)); do
	pane="${LIVE_PANES[$live_index]}"
	map_find_index "$pane" "${PANES[@]-}" && continue
	root_pid="${LIVE_PANE_PIDS[$live_index]}"

	fallback_agent=""
	fallback_pid=""
	for ((proc_index = 0; proc_index < ${#AGENT_PIDS[@]}; proc_index++)); do
		if process_descends_from "${AGENT_PIDS[$proc_index]}" "$root_pid"; then
			fallback_pid="${AGENT_PIDS[$proc_index]}"
			fallback_agent="${AGENT_TYPES[$proc_index]}"
			break
		fi
	done
	[[ -z "$fallback_agent" ]] && continue

	fallback_title=""
	pane_title="${LIVE_PANE_TITLES[$live_index]}"
	if [[ "$fallback_agent" == "pi" && "$pane_title" == "π - "* ]]; then
		fallback_title="${pane_title#π - }"
	elif [[ "$fallback_agent" == "opencode" && "$pane_title" == "OC | "* ]]; then
		fallback_title="${pane_title#OC | }"
	fi

	best_index=${#BEST_PANES[@]}
	BEST_PANES+=("$pane")
	BEST_AGENTS+=("$fallback_agent")
	BEST_SCORES+=("0")
	BEST_PIDS+=("$fallback_pid")
	BEST_PHASES+=("idle")
	BEST_KEYS+=("tmux-pane:$pane:$fallback_agent")
	BEST_TITLES+=("$fallback_title")
	BEST_WDS+=("${LIVE_PANE_DIRS[$live_index]}")
	BEST_MRUS+=("0")
	PANES+=("$pane")
done

# --- pass 3: batched sqlite lookup ------------------------------------------
SID_IDS=()
SID_TITLES=()
SID_DIRS=()
SID_MRUS=()
if ((${#UNIQUE_IDS[@]} > 0)); then
	while IFS=$'\t' read -r sid title dir mru; do
		[[ -z "$sid" ]] && continue
		SID_IDS+=("$sid")
		SID_TITLES+=("$title")
		SID_DIRS+=("$dir")
		SID_MRUS+=("$mru")
	done < <(printf '%s\n' "${UNIQUE_IDS[@]}" | sqlite_lookup_batch)
fi

# --- pass 4: emit rows ------------------------------------------------------
for ((i = 0; i < ${#PANES[@]}; i++)); do
	pane="${PANES[$i]}"
	map_find_index "$pane" "${LIVE_PANES[@]-}"
	live_index=$MAP_INDEX
	sess="${LIVE_PANE_SESSIONS[$live_index]}"
	map_find_index "$pane" "${BEST_PANES[@]-}"
	best_index=$MAP_INDEX
	agent="${BEST_AGENTS[$best_index]}"
	key="${BEST_KEYS[$best_index]}"
	phase="${BEST_PHASES[$best_index]}"
	scout_title="${BEST_TITLES[$best_index]}"
	scout_wd="${BEST_WDS[$best_index]}"
	scout_mru="${BEST_MRUS[$best_index]:-0}"

	title=""
	dir=""
	mru="$scout_mru"

	if [[ "$key" == opencode-ses_* ]]; then
		sid="${key#opencode-}"
		if map_find_index "$sid" "${SID_IDS[@]-}"; then
			sid_index=$MAP_INDEX
			if [[ -n "${SID_TITLES[$sid_index]}" ]]; then
				title="${SID_TITLES[$sid_index]}"
				dir="${SID_DIRS[$sid_index]}"
				mru="${SID_MRUS[$sid_index]:-$scout_mru}"
			fi
		fi
	fi

	# Fall back to scout's own sessionTitle when it's non-placeholder.
	if [[ -z "$title" && -n "$scout_title" && "$scout_title" != "$agent session" ]]; then
		title="$scout_title"
	fi

	# Directory: prefer sqlite (session's real dir), else scout's workingDirectory.
	[[ -z "$dir" ]] && dir="$scout_wd"

	# Persistent cache: (pane, tmux_session, wd) → last known title.
	cache_key="$pane|$sess|$dir"
	if [[ -n "$title" ]]; then
		# We resolved a real title this run — remember it.
		map_find_index "$cache_key" "${CACHE_UPDATE_KEYS[@]-}"
		cache_index=$MAP_INDEX
		if ((cache_index < 0)); then
			CACHE_UPDATE_KEYS+=("$cache_key")
			CACHE_UPDATE_TITLES+=("$title")
		else
			CACHE_UPDATE_TITLES[$cache_index]="$title"
		fi
	else
		# No live resolution — fall back to previously cached title if any.
		if map_find_index "$cache_key" "${CACHE_KEYS[@]-}"; then
			title="${CACHE_TITLES[$MAP_INDEX]}"
		fi
	fi
	[[ -z "$title" ]] && title="—"

	dirname="${dir##*/}"
	[[ -z "$dirname" ]] && dirname="—"

	state=$(phase_to_tag "$phase")

	if [[ "$pane" == "$CURRENT_PANE" ]]; then
		marker="* $agent"
	else
		marker="  $agent"
	fi

	# sanitize
	title=${title//$'\t'/ }
	title=${title//$'\n'/ }
	sess=${sess//$'\t'/ }
	sess=${sess//$'\n'/ }
	dirname=${dirname//$'\t'/ }
	dirname=${dirname//$'\n'/ }

	printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$pane" "$marker" "$state" "$dirname" "$sess" "$title" "$mru"
done

# --- flush cache -------------------------------------------------------------
# Merge this run's fresh titles into the cached map; write atomically. Only
# writes when there are actual changes, to avoid touching the file on every
# invocation.
_cache_dirty=0
for ((i = 0; i < ${#CACHE_UPDATE_KEYS[@]}; i++)); do
	k="${CACHE_UPDATE_KEYS[$i]}"
	updated_title="${CACHE_UPDATE_TITLES[$i]}"
	map_find_index "$k" "${CACHE_KEYS[@]-}"
	cache_index=$MAP_INDEX
	if ((cache_index < 0)); then
		CACHE_KEYS+=("$k")
		CACHE_TITLES+=("$updated_title")
		_cache_dirty=1
	elif [[ "${CACHE_TITLES[$cache_index]}" != "$updated_title" ]]; then
		CACHE_TITLES[$cache_index]="$updated_title"
		_cache_dirty=1
	fi
done
if ((_cache_dirty == 1)); then
	tmp="$CACHE_FILE.tmp.$$"
	{
		for ((i = 0; i < ${#CACHE_KEYS[@]}; i++)); do
			k="${CACHE_KEYS[$i]}"
			# Split "pane|sess|wd" back into fields. Pane never contains |;
			# tmux session names / paths generally don't either. If they do,
			# we tolerate it because we only split on the first two.
			p="${k%%|*}"
			rest="${k#*|}"
			s="${rest%%|*}"
			w="${rest#*|}"
			printf '%s\t%s\t%s\t%s\n' "$p" "$s" "$w" "${CACHE_TITLES[$i]}"
		done
	} >"$tmp" 2>/dev/null && mv -f "$tmp" "$CACHE_FILE" 2>/dev/null || rm -f "$tmp"
fi
