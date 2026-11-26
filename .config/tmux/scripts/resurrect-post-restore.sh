#!/usr/bin/env bash
# After restore, cd each pane to its saved directory.
# Resurrect with capture-pane-contents recreates panes with `cat contents;
# exec $SHELL`. tmux opens them with the right `-c "$dir"`, but a heavy zshrc
# (or post-reboot system load) can leave the shell not yet interactive when we
# would otherwise send keys, so a fixed `sleep` drops the cd and the pane sticks
# at ~ / the wrong dir. This hook instead waits per-pane for the shell to be
# ready, then re-asserts the saved CWD via send-keys (preserving scrollback).
#
# On completion it sets @resurrect-restore-complete (epoch seconds) as a
# synchronization marker that tt() polls to avoid racing `sesh connect main`.

resurrect_dir="$HOME/.tmux/resurrect"
last_file="$(readlink -f "$resurrect_dir/last")"
[ -f "$last_file" ] || {
	tmux set-option -g @resurrect-restore-complete "$(date +%s)" 2>/dev/null
	exit 0
}

# Per-pane readiness poll budget: up to ~4.5s (15 * 0.3s), bounded so a stuck
# pane can never hang the hook. Overridable via env for slow machines.
READY_RETRIES="${RESURRECT_PANE_READY_RETRIES:-15}"
READY_SLEEP="${RESURRECT_PANE_READY_SLEEP:-0.3}"

is_shell_cmd() {
	case "$1" in
	zsh | bash | fish | sh) return 0 ;;
	*) return 1 ;;
	esac
}

# Pane is ready when: it exists, is not in copy/view mode, and its current
# command is an interactive shell (i.e. `exec $SHELL` has taken over from `cat`).
pane_ready() {
	local target="$1"
	local info
	info="$(tmux display-message -p -t "$target" -F '#{pane_in_mode} #{pane_current_command}' 2>/dev/null)" || return 1
	[ -n "$info" ] || return 1
	local in_mode="${info%% *}"
	local cur_cmd="${info#* }"
	[ "$in_mode" = "0" ] || return 1
	is_shell_cmd "$cur_cmd"
}

grep '^pane' "$last_file" | while IFS=$'\t' read -r _ session window _ _ pane_idx _ dir _ cmd _; do
	# Strip leading colon from saved path.
	dir="${dir#:}"
	# tmux-resurrect escapes spaces in its serialized cwd.
	if [[ ! -d "$dir" ]]; then
		dir="${dir//\\ / }"
	fi
	[ -d "$dir" ] || continue
	# Only correct shell panes; leave running processes (nvim/lazygit/...) alone.
	is_shell_cmd "$cmd" || continue

	target="${session}:${window}.${pane_idx}"

	# Skip if the pane/session no longer exists (partial/aborted restore).
	tmux has-session -t "$session" 2>/dev/null || continue

	# Wait for the shell to become interactive before sending keys.
	i=0
	while ! pane_ready "$target"; do
		i=$((i + 1))
		if [ "$i" -ge "$READY_RETRIES" ]; then
			break
		fi
		sleep "$READY_SLEEP"
	done

	# A timed-out or repurposed pane must never receive shell commands.
	pane_ready "$target" || continue

	# Re-check existence after the wait (pane could have died).
	tmux display-message -p -t "$target" '#{pane_id}' >/dev/null 2>&1 || continue

	# If tmux already placed the pane in the right dir, don't clobber scrollback.
	cur_path="$(tmux display-message -p -t "$target" '#{pane_current_path}' 2>/dev/null)"
	[ "$cur_path" = "$dir" ] && continue

	# C-c clears any partial input; leading space keeps cd out of history.
	tmux send-keys -t "$target" C-c 2>/dev/null
	sleep 0.05
	# Quote as shell data: $, backticks and quotes in names must never execute.
	quoted_dir="'${dir//\'/\'\\\'\'}'"
	tmux send-keys -l -t "$target" " cd -- $quoted_dir && clear" 2>/dev/null
	tmux send-keys -t "$target" Enter 2>/dev/null
done

# Signal completion for tt()'s cold-start wait.
tmux set-option -g @resurrect-restore-complete "$(date +%s)" 2>/dev/null
