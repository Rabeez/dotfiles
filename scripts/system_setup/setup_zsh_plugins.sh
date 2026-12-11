#!/usr/bin/env bash
# Install the Zsh plugins without sourcing them or touching the Stow tree.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd -P)"
manifest="$REPO/.config/zsh/plugins.tsv"
root="${XDG_DATA_HOME:-$HOME/.local/share}/zsh/plugins"

usage() { printf 'Usage: %s [--preview | --apply]\n' "$0"; }
apply=false
case "$#:${1-}" in
	0: | 1:--preview) ;;
	1:--apply) apply=true ;;
	1:-h | 1:--help) usage; exit 0 ;;
	*) usage >&2; exit 2 ;;
esac

fail() { printf 'Zsh plugins: %s\n' "$*" >&2; exit 1; }
# Resolve through existing symlinks without creating directories in preview.
physical_path() {
	if [[ -d "$1" ]]; then
		(cd "$1" && pwd -P)
	elif [[ -e "$1" || -L "$1" ]]; then
		fail "not a directory: $1"
	else
		local parent
		parent=$(physical_path "$(dirname "$1")") || return
		printf '%s/%s\n' "${parent%/}" "$(basename "$1")"
	fi
}
[[ "$root" == /* ]] || fail "expected an absolute data directory: $root"
# Reject dot components so resolving missing ancestors cannot hide a path into the repo.
case "$root/" in */../* | */./*) fail "use a normalized data directory: $root" ;; esac
root=$(physical_path "$root")
case "$root/" in "$REPO/"* | "$HOME/.config/"*) fail "data directory is inside the checkout or Stow config: $root" ;; esac

install_new() (
	local dest="$1" url="$2" pin="$3" entry="$4"
	mkdir -- "$dest" # No -p: never claim a path created after preflight.
	trap 'rm -rf -- "$dest"' EXIT
	git -C "$dest" init -q
	git -C "$dest" remote add origin "$url"
	checkout_pin "$dest" "$pin" "$entry"
	git -C "$dest" config --local dotfiles.zshPluginPin "$pin"
	trap - EXIT
)

checkout_pin() {
	local dest="$1" pin="$2" entry="$3"
	git -C "$dest" fetch --quiet --depth=1 origin "$pin"
	[[ "$(git -C "$dest" rev-parse 'FETCH_HEAD^{commit}')" == "$pin" ]] || fail "unexpected commit for $dest"
	git -C "$dest" cat-file -e "$pin:$entry" || fail "entry point missing from $pin: $entry"
	git -C "$dest" checkout --quiet --detach --no-overwrite-ignore "$pin"
	[[ -f "$dest/$entry" && -r "$dest/$entry" ]] || fail "unreadable entry point: $dest/$entry"
}

# First pass checks every destination before creating or changing any checkout.
plugins=() urls=() pins=() entries=() actions=()
while IFS=$'\t' read -r name url pin entry; do
	[[ -z "$name" || "$name" == \#* ]] && continue
	[[ "$name" =~ ^[a-z][a-z0-9-]*$ && "$url" == https://github.com/*.git &&
	   "$pin" =~ ^[0-9a-f]{40}$ && "$entry" =~ ^[a-zA-Z0-9_.-]+\.zsh$ ]] || fail "invalid manifest row: $name"
	dest="$root/$name"
	action=Install
	if [[ -e "$dest" || -L "$dest" ]]; then
		if [[ -L "$dest" || ! -d "$dest/.git" || -L "$dest/.git" ]]; then
			fail "unmanaged destination (left untouched): $dest"
		fi
		installed=$(git -C "$dest" config --local --get dotfiles.zshPluginPin || true)
		origin=$(git -C "$dest" config --local --get remote.origin.url || true)
		[[ "$installed" =~ ^[0-9a-f]{40}$ && "$origin" == "$url" ]] || fail "unmanaged destination (left untouched): $dest"
		status=$(GIT_OPTIONAL_LOCKS=0 git -C "$dest" status --porcelain --untracked-files=all)
		head=$(git -C "$dest" rev-parse HEAD)
		[[ -z "$status" && "$head" == "$installed" ]] || fail "local changes (left untouched): $dest"
		if [[ "$head" == "$pin" ]]; then
			[[ -f "$dest/$entry" && -r "$dest/$entry" ]] || fail "unreadable entry point: $dest/$entry"
			action=Keep
		else
			action=Update
		fi
	fi
	plugins+=("$dest") urls+=("$url") pins+=("$pin") entries+=("$entry") actions+=("$action")
done < "$manifest"

for i in "${!plugins[@]}"; do
	printf '%s %s at %s (%s)\n' "${actions[i]}" "${plugins[i]}" "${pins[i]}" "${urls[i]}"
	$apply || continue
	case "${actions[i]}" in
		Install) mkdir -p -- "$root"; install_new "${plugins[i]}" "${urls[i]}" "${pins[i]}" "${entries[i]}" ;;
		Update)
			checkout_pin "${plugins[i]}" "${pins[i]}" "${entries[i]}"
			git -C "${plugins[i]}" config --local dotfiles.zshPluginPin "${pins[i]}"
			;;
	esac
done
if ! $apply; then
	printf 'Preview only. Pass --apply to install.\n'
fi
