#!/usr/bin/env bash
# refresh.sh — force tmux-scout to re-scan panes/processes and rewrite
# ~/.tmux-scout/status.json. Bound to `prefix + A` for manual refresh when the
# background watcher is missing or has drifted.
#
# On success prints "scout refreshed: <changes> changes" to a tmux message.
# On any failure prints a short error to a tmux message.

set -uo pipefail

SCOUT_DIR="${TMUX_SCOUT_DIR:-$HOME/dotfiles/.config/tmux/plugins/tmux-scout}"
STATUS_FILE="$HOME/.tmux-scout/status.json"
refresh_dir="$(mktemp -d "${TMPDIR:-/tmp}/tmux-agent-refresh.XXXXXX")" || exit 1
trap 'rm -f "$refresh_dir/err" "$refresh_dir/out"; rmdir "$refresh_dir"' EXIT

# Restore PATH saved by the tmux-scout plugin so `node` is findable.
if scout_path=$(tmux show-environment -g SCOUT_PATH 2>/dev/null); then
	export PATH="${scout_path#SCOUT_PATH=}"
fi

if ! command -v node >/dev/null 2>&1; then
	tmux display-message "agent-refresh: node not on PATH" >/dev/null 2>&1
	exit 1
fi
if [[ ! -d "$SCOUT_DIR/scripts" ]]; then
	tmux display-message "agent-refresh: scout dir missing: $SCOUT_DIR" >/dev/null 2>&1
	exit 1
fi

# Run a full sync (reconcile + discovery + prune). This is the same code the
# picker's index.js calls; forcing it explicitly ignores the watcher-running
# check so it always does the heavier pass.
node -e '
const sync = require(process.argv[1] + "/scripts/picker/sync");
const r = sync.run(process.argv[2]);
const s = r.stats.reconcile || {};
const changes = (s.processExits||0) + (s.paneShellExits||0)
              + (s.paneVanished||0) + (s.pidBindings||0)
              + (s.paneDiscoveries||0) + (s.discoveryUpdates||0)
              + (s.discoveryReplacements||0);
process.stdout.write(String(changes));
' "$SCOUT_DIR" "$STATUS_FILE" 2>"$refresh_dir/err" >"$refresh_dir/out"
rc=$?

if [[ $rc -ne 0 ]]; then
	err=$(head -c 200 "$refresh_dir/err" 2>/dev/null)
	tmux display-message "agent-refresh failed: ${err:-rc=$rc}" >/dev/null 2>&1
	exit "$rc"
fi

changes=$(cat "$refresh_dir/out" 2>/dev/null)
tmux display-message "agent-refresh: ${changes:-0} changes" >/dev/null 2>&1
