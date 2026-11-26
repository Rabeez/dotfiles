#!/usr/bin/env bash
# pick.sh — tmux keybind palette (view-only).
# Pipeline: extract.sh -> colorize.sh -> sort -> fzf.
#
# Lists all prefix-table keybinds in a themed, fuzzy-searchable table with a
# CUSTOM/DEFAULT tag (custom = anything you bind in tmux.conf). It is a
# cheatsheet: pressing enter simply closes the popup (no execution).
#
# SELF-UPDATING: extract.sh re-reads tmux.conf + re-queries `tmux list-keys`
# on every invocation, so `prefix+r` then `prefix+?` always shows current state.

set -uo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
extract="$here/extract.sh"
colorize="$here/colorize.sh"

command -v fzf  >/dev/null 2>&1 || { echo "fzf not found"  >&2; sleep 2; exit 1; }
command -v tmux >/dev/null 2>&1 || { echo "tmux not found" >&2; sleep 2; exit 1; }

# --- theme-aware fzf colors --------------------------------------------------
_fzf_opts() {
	local mode="dark"
	[[ -r "$HOME/.local/state/theme-mode" ]] && mode="$(tr -d '[:space:]' <"$HOME/.local/state/theme-mode")"

	local colors
	if [[ "$mode" == "light" ]]; then
		colors="bg+:#ccd0da,bg:#eff1f5,spinner:#dc8a78,hl:#d20f39,fg:#4c4f69"
		colors="$colors,header:#d20f39,info:#8839ef,pointer:#dc8a78,marker:#7287fd"
		colors="$colors,fg+:#4c4f69,prompt:#8839ef,hl+:#d20f39,border:#9ca0b0"
	else
		colors="bg+:#313244,bg:#1e1e2e,spinner:#f5e0dc,hl:#f38ba8,fg:#cdd6f4"
		colors="$colors,header:#f38ba8,info:#cba6f7,pointer:#f5e0dc,marker:#b4befe"
		colors="$colors,fg+:#cdd6f4,prompt:#cba6f7,hl+:#f38ba8,border:#6c7086"
	fi

	printf '%s\n' \
		--ansi \
		--height=100% \
		--layout=reverse \
		--border=none \
		--info=inline \
		--pointer='▎' \
		--cycle \
		--no-multi \
		--no-sort \
		--color="$colors"
}

# --- gather rows -------------------------------------------------------------
# sort: CUSTOM first (sortkey col 6 asc), then keep extract's natural order.
header_file=$(mktemp -t tmux-palette-header.XXXXXX)
trap 'rm -f "$header_file"' EXIT
export HEADER_FILE="$header_file"

rows=$("$extract" | sort -t $'\t' -k6,6 -s -n | "$colorize")

if [[ -z "$rows" ]]; then
	echo "No keybinds found." >&2
	sleep 2
	exit 0
fi

header_line=""
[[ -s "$header_file" ]] && header_line=$(<"$header_file")

FZF_OPTS=()
while IFS= read -r opt; do FZF_OPTS+=("$opt"); done < <(_fzf_opts)

# View-only: selection just closes the popup. We still run fzf so the user can
# search/scroll; the selected line is discarded.
#   field1 = TAG+KEY+DESCRIPTION (displayed + searched), field2 = COMMAND
#   (hidden). --with-nth=1 shows and searches only field1; fzf cannot display a
#   field without also searching it, so the noisy COMMAND column is hidden to
#   keep whole-word description matches ranking correctly.
#   --tiebreak=begin favors matches starting earlier (contiguous > scattered).
printf '%s\n' "$rows" \
	| fzf "${FZF_OPTS[@]}" \
	      --delimiter=$'\t' \
	      --with-nth=1 \
	      --tiebreak=begin \
	      --prompt='  ' \
	      --header="$header_line" \
	      --header-first >/dev/null 2>&1 || true

exit 0
