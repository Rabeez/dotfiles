#!/usr/bin/env sh
# Apply the saved Rex client preferences; Stow deploys the Lua config separately.
set -eu

case "$#:${1-}" in
0: | 1:--preview) set -- ;;
1:--apply) ;;
1:-h | 1:--help)
	printf 'Usage: %s [--preview | --apply]\nPreview or install saved Rex preferences. Quit Rex before applying.\n' "$0"
	exit 0
	;;
*)
	printf 'Unknown arguments; see --help.\n' >&2
	exit 2
	;;
esac

command -v python3 >/dev/null 2>&1 || {
	printf 'Python 3 is required to install Rex preferences.\n' >&2
	exit 1
}
repo=$(CDPATH='' cd -- "$(dirname -- "$0")/../.." && pwd -P)
exec python3 "$repo/.config/rex/preferences.py" restore "$@"
