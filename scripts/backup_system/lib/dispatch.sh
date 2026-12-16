#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=scripts/lib/homebrew_path.sh
source "$root/../lib/homebrew_path.sh"
# shellcheck source=scripts/lib/log.sh
source "$root/../lib/log.sh"
dotfiles_homebrew_path

operation="${1:-}"
case "$operation" in
backup) action=Backup ;;
restore) action=Restore ;;
*)
	printf 'Expected backup or restore.\n' >&2
	exit 2
	;;
esac
shift

header() {
	if [[ -t 1 ]] && command -v gum >/dev/null; then
		log_header "$1" "$2"
	fi
}

usage() {
	header "Dotfiles $action" 'Choose a target'
	printf 'Usage: %s <mac_system|external_tools|programming_data> [--preview | --apply]\n' "$operation"
	if [[ "$operation" == backup ]]; then
		printf '       backup bookmarks [--preview | --apply] [--browser SOURCE] [--force-browser]\n'
	else
		printf '       restore bookmarks [--preview | --apply] [--version ID]\n'
	fi
	printf 'Previews by default. Programming data also requires a Backblaze destination.\n'
}

invalid() {
	if [[ -t 2 ]] && command -v gum >/dev/null; then
		log_error "$1"
	else
		printf '%s\n' "$1" >&2
	fi
	usage >&2
	exit 2
}

case "${1:-}" in
-h | --help)
	usage
	exit 0
	;;
mac_system)
	target=mac_system
	label=macOS
	;;
external_tools)
	target=external_tools
	label='External Tools'
	;;
programming_data) target=programming_data ;;
bookmarks)
	shift
	node_prefix="$(brew --prefix node 2>/dev/null || true)"
	if [[ -z "$node_prefix" || ! -x "$node_prefix/bin/node" ]]; then
		printf 'Install Homebrew node or restore external_tools to use bookmark backup or recovery.\n' >&2
		exit 1
	fi
	exec "$node_prefix/bin/node" "$root/bookmarks/backup.mjs" "$operation" "$@"
	;;
*) invalid 'Choose a valid backup target.' ;;
esac
shift

if [[ "$target:$operation" == programming_data:restore ]]; then
	exec "$root/$target/$operation.sh" "$@"
fi

case "$#:${1-}" in
0: | 1:--preview | 1:--dry-run)
	# Local previews are plain text; apply runs and Backblaze already print headers.
	if [[ "$target" != programming_data ]]; then
		header "$label $action" 'Preview • read-only'
	fi
	;;
1:--apply | 1:-h | 1:--help) ;;
*) invalid 'Choose --preview or --apply, not both.' ;;
esac

exec "$root/$target/$operation.sh" "$@"
