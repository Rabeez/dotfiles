#!/usr/bin/env bash
# Project picker for herdr (bound to prefix+f).
#
# The herdr equivalent of `sesh connect $(sesh list -c -z)`: fuzzy-pick any
# candidate directory (curated sesh.toml entries + zoxide), then focus the
# matching workspace if it already exists, or create it if it doesn't.

set -uo pipefail

here="$(dirname "${BASH_SOURCE[0]}")"
# shellcheck source=/dev/null
. "$here/herdr-fzf-common.sh"

command -v herdr >/dev/null 2>&1 || {
	echo "herdr not found" >&2
	sleep 2
	exit 1
}
command -v fzf >/dev/null 2>&1 || {
	echo "fzf not found" >&2
	sleep 2
	exit 1
}
command -v jq >/dev/null 2>&1 || {
	echo "jq not found" >&2
	sleep 2
	exit 1
}

list=$("$here/herdr-project-list.sh" 2>/dev/null)
if [ -z "$list" ]; then
	echo "No candidate projects found." >&2
	sleep 2
	exit 0
fi

# label \t path, with $HOME shortened to ~ for display only.
display=$(printf '%s\n' "$list" | awk -F'\t' -v h="$HOME" '{
  p = $2
  sub("^" h, "~", p)
  print $1 "\t" p "\t" $2
}')

FZF_OPTS=()
while IFS= read -r _opt; do FZF_OPTS+=("$_opt"); done < <(_herdr_fzf_opts)

selected=$(printf '%s\n' "$display" |
	fzf "${FZF_OPTS[@]}" \
		--delimiter='\t' \
		--with-nth='{1}  {2}' \
		--prompt='  ' \
		--no-header) || exit 0

[ -z "$selected" ] && exit 0

label=$(printf '%s' "$selected" | cut -f1)
path=$(printf '%s' "$selected" | cut -f3)
[ -n "$path" ] || exit 0

# `dir` is a decorated display label, not a unique filesystem identity.
# Match the separate full-path token; older workspaces can fall back to pane cwd.
short_dir="${path##*/}"
[ "$path" = "$HOME" ] && short_dir="~"

existing=$(herdr workspace list 2>/dev/null |
	jq -r --arg cwd "$path" \
		'.result.workspaces[]
       | select((.tokens.cwd == $cwd) or (.tokens.dir == $cwd))
       | .workspace_id' 2>/dev/null |
	head -1)
if [ -z "$existing" ]; then
	existing=$(herdr pane list 2>/dev/null |
		jq -r --arg cwd "$path" '(.result.panes // [])[] | select(.cwd == $cwd) | .workspace_id' |
		head -1)
fi

# Generate a label from the last dirname.
new_label="$short_dir"

if [ -n "$existing" ]; then
	herdr workspace focus "$existing" >/dev/null 2>&1
else
	herdr workspace create --cwd "$path" --label "$new_label" --focus >/dev/null 2>&1
fi
