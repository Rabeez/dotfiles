#!/usr/bin/env bash
# programming_data/backup.sh — copy ~/Programming to Backblaze via rclone
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/../lib/mode.sh"
backup_parse_mode "$@"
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
SRC="$HOME/Programming"
DST="$(programming_destination)"
# Backblaze advertises 10 decimal GB of free storage, not a hard limit.
FREE_TIER_BYTES=10000000000
BUCKET="${DST%%/*}"

RCLONE_FLAGS=(
	--exclude "node_modules/**"
	--exclude ".pixi/**"
	--fast-list
	--skip-links
)

log_header "Programming Data Backup" "rclone → Backblaze"

# Validate remote
if ! rclone listremotes | grep -q "^backblaze-main:$"; then
	log_error "rclone remote 'backblaze-main' not configured. Run: rclone config"
	exit 1
fi

if ! rclone lsd "$DST" &>/dev/null; then
	log_error "Cannot reach remote 'backblaze-main' — check credentials/network. Run: rclone config reconnect backblaze-main:"
	exit 1
fi

if [[ ! -d "$SRC" ]]; then
	log_error "Source directory not found: $SRC"
	exit 1
fi

# shellcheck source=scripts/backup_system/lib/preview.sh
source "$SCRIPT_DIR/../lib/preview.sh"
if ! totals=$(rclone size "$SRC" "${RCLONE_FLAGS[@]}" --json --log-level ERROR --stats=0 |
	jq -er 'select((.count | type) == "number" and (.bytes | type) == "number") | [.count, .bytes] | @tsv'); then
	log_error 'Could not count the files in scope.'
	exit 1
fi
read -r file_count total_bytes <<<"$totals"

# Keep rclone errors visible, but send its per-file comparison to a private file.
report=$(mktemp)
trap 'rm -f -- "$report"' EXIT
if ! rclone copy "$SRC" "$DST" "${RCLONE_FLAGS[@]}" \
	--log-level ERROR --stats=0 --checksum --dry-run --combined "$report"; then
	log_error 'Comparison failed. No upload was performed.'
	exit 1
fi
if ! changes=$(awk '
	/^\+ / { added++ }
	/^\* / { changed++ }
	/^- /  { kept++ }
	/^! /  { errors++ }
	END {
		if (errors) exit 1
		printf "%d %d %d %+d\n", added, changed, kept, added
	}' "$report"); then
	log_error 'Comparison reported file errors. No upload was performed.'
	exit 1
fi
read -r added changed kept net <<<"$changes"
format_size() {
	awk -v bytes="$1" 'BEGIN {
		split("B kB MB GB TB PB", units, " "); n = 1
		while (bytes >= 1000 && n < 6) { bytes /= 1000; n++ }
		if (n == 1) printf "%d B", bytes; else printf "%.2f %s", bytes, units[n]
	}'
}

show_headroom() {
	local used remaining
	headroom=
	# Include the entire bucket, including retained versions and other prefixes.
	# A failed usage check must not be mistaken for an empty bucket.
	if ! used=$(rclone size "$BUCKET" --b2-versions --fast-list --json --log-level ERROR --stats=0 2>/dev/null |
		jq -er 'select(.sizeless == 0 and (.bytes | type) == "number") | .bytes | tostring'); then
		log_warn 'Free-tier headroom unavailable: could not measure all versions in the bucket.'
		return 0
	fi
	remaining=$((FREE_TIER_BYTES - used))
	headroom=$((remaining > 0 ? remaining : 0))
	printf '  %-32s %s\n' 'Free-tier allowance (account)' "$(format_size "$FREE_TIER_BYTES")" \
		'Bucket used (all versions)' "$(format_size "$used")" \
		'Estimated free-tier headroom*' "$(format_size "$headroom")"
	if ((remaining < 0)); then
		printf '  Over allowance by %s (this bucket alone)\n' "$(format_size "$((-remaining))")"
	fi
	printf '  * Counts this bucket only, not other buckets or billed usage.\n'
}

preview_heading 'Source in scope'
printf '  %-15s %s\n' 'Total files' "$file_count" 'Total size' "$(format_size "$total_bytes")"
printf '\n'
preview_heading 'Proposed remote changes'
printf '  %-15s %s\n' 'Add' "$added" 'Update' "$changed" 'Keep remote-only' "$kept"
printf '\n'
preview_heading "Net file change: $net"
printf '\n'
preview_heading 'Backblaze storage'
show_headroom
if ((added + changed > 0)); then
	if [[ -z "$headroom" ]]; then
		log_warn 'Check your Backblaze usage before applying if you want to stay within the free tier.'
	elif ((headroom == 0)); then
		log_warn 'No estimated free-tier headroom. Do not apply if you want to avoid storage charges.'
	elif ((total_bytes > headroom)); then
		log_warn 'A full upload would exceed estimated headroom. An incremental backup may upload less; check before applying if you want to avoid charges.'
	fi
fi

if ! $APPLY; then
	preview_footer 'Applying keeps remote-only files and requires confirmation.' 'backup programming_data --apply'
	exit 0
fi

if gum confirm --default=no "Upload to $DST? Existing files may gain a new version; remote-only files are kept."; then
	log_debug "Starting checksum-based upload"
	rclone copy "$SRC" "$DST" "${RCLONE_FLAGS[@]}" \
		--checksum --progress \
		--log-level WARNING
	rclone check "$SRC" "$DST" "${RCLONE_FLAGS[@]}" --one-way --log-level ERROR --stats=0
	log_info "Backup verified: $(date -u +%Y-%m-%dT%H:%M:%SZ) (UTC restore reference)"
	printf '\n'
	preview_heading 'Backblaze storage after backup'
	show_headroom
else
	log_debug "Cancelled"
fi
