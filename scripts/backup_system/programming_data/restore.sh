#!/usr/bin/env bash
# programming_data/restore.sh — restore ~/Programming from Backblaze via rclone
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/../lib/mode.sh"
AT=
mode=()
while (($#)); do
	case "$1" in
	--at)
		[[ -z "$AT" && "${2:-}" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ ]] || {
			printf 'Use --at YYYY-MM-DDTHH:MM:SSZ (UTC).\n' >&2
			exit 2
		}
		AT="$2"
		shift
		;;
	--help | -h)
		printf 'Usage: restore programming_data [--preview | --apply] [--at UTC-TIMESTAMP]\n'
		exit 0
		;;
	*) mode+=("$1") ;;
	esac
	shift
done
backup_parse_mode ${mode[@]+"${mode[@]}"}
SCRIPTS_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
# shellcheck source=scripts/lib/homebrew_path.sh
source "$SCRIPTS_DIR/lib/homebrew_path.sh"
dotfiles_homebrew_path
# shellcheck source=scripts/lib/log.sh
source "$SCRIPTS_DIR/lib/log.sh"
# shellcheck source=scripts/lib/checks.sh
source "$SCRIPTS_DIR/lib/checks.sh"

require_cmd gum rclone jq

# shellcheck source=scripts/backup_system/programming_data/destination.sh
source "$SCRIPT_DIR/destination.sh"
SRC="$(programming_destination)"
RESTORE_ROOT="$HOME"

RCLONE_FLAGS=(
	--exclude "node_modules/**"
	--exclude ".pixi/**"
	--fast-list
	--skip-links
)

if [[ -n "$AT" ]]; then RCLONE_FLAGS+=(--b2-version-at "$AT"); fi

log_header "Programming Data Restore" "Backblaze → local"

source "$SCRIPT_DIR/../lib/preview.sh"
if ! inventory=$(rclone size "$SRC" "${RCLONE_FLAGS[@]}" --json --log-level ERROR --stats=0 |
	jq -er 'select(.sizeless == 0 and (.count | type) == "number" and (.bytes | type) == "number") | [.count, .bytes] | @tsv'); then
	log_error 'Could not read remote inventory. No files were restored.'
	exit 1
fi
read -r count bytes <<<"$inventory"
space=$(df -Pk "$RESTORE_ROOT" | awk 'END {print $4}')
preview_heading 'Files to recover into a new directory'
printf '  %-18s %s\n' 'Remote view' "${AT:-current}" 'Files' "$count" 'Size (bytes)' "$bytes" 'Local free (KiB)' "$space" 'Location' "$RESTORE_ROOT/Programming-restore.*/Programming"
printf '  Existing ~/Programming will not be modified.\n'
if ((count == 0)); then
	log_error 'The selected remote view contains no files. Check the destination or timestamp.'
	exit 1
fi
if [[ ! "$space" =~ ^[0-9]+$ ]] || ((bytes > space * 1024)); then
	log_error 'Not enough verified local free space for an isolated restore. No files were written.'
	exit 1
fi
if ! $APPLY; then
	apply_command='restore programming_data --apply'
	[[ -z "$AT" ]] || apply_command+=" --at $AT"
	preview_footer 'Applying requires confirmation and verifies recovered contents.' "$apply_command"
	exit 0
fi

if ! gum confirm --default=no 'Download and verify the files in a new directory?'; then
	log_info 'Cancelled'
	exit 0
fi
work=$(mktemp -d "$RESTORE_ROOT/Programming-restore.XXXXXXXX")
# On any failure, leave the partial copy isolated and clearly marked.
: >"$work/INCOMPLETE"
log_info "Restoring to $work/Programming"
if ! rclone copy "$SRC" "$work/Programming" "${RCLONE_FLAGS[@]}" --checksum --immutable --progress --log-level WARNING ||
	! rclone check "$SRC" "$work/Programming" "${RCLONE_FLAGS[@]}" --download --log-level ERROR --stats=0; then
	log_error "Restore not verified. Partial data remains at $work; do not merge it."
	exit 1
fi
rm -- "$work/INCOMPLETE"
log_info "Restore verified: $work/Programming"
