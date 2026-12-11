#!/usr/bin/env bash
# backup.sh — Full export of current macOS preferences for all managed domains
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/../lib/mode.sh"
backup_parse_mode "$@"
source "$SCRIPT_DIR/../../lib/homebrew_path.sh"
dotfiles_homebrew_path
source "$SCRIPT_DIR/../../lib/log.sh"
source "$SCRIPT_DIR/../../lib/checks.sh"

source "$SCRIPT_DIR/lib/domains.sh"

if ! $APPLY; then
	# shellcheck source=scripts/backup_system/lib/preview.sh
	source "$SCRIPT_DIR/../lib/preview.sh"
	preview_heading 'Defaults domains to export'
	preview_bullets "${DOMAINS[@]}"
	printf '\n'
	preview_heading 'Snapshot paths to refresh'
	preview_bullets 'backups/ (selected preferences only, including Dock and Finder favorites)'
	preview_footer 'Applying refreshes the saved macOS snapshots.' 'backup mac_system --apply'
	exit 0
fi

# --- Main ---
require_cmd gum python3
log_header "macOS Backup" "$(macos_version) • $(hostname)"

BACKUP_DIR="$SCRIPT_DIR/backups"
PORTABLE="$SCRIPT_DIR/lib/portable.py"
mkdir -p "$BACKUP_DIR" || exit 1

count=0
failed=0
save_snapshot() {
	local name="$1" tmp
	shift
	tmp=$(mktemp "$BACKUP_DIR/.capture.XXXXXX") || return 1
	if "$@" >"$tmp" && mv "$tmp" "$BACKUP_DIR/$name"; then
		return 0
	fi
	rm -f -- "$tmp"
	log_error "Could not capture $name; previous snapshot kept."
	return 1
}

capture_domain() {
	defaults export "$1" - | python3 "$PORTABLE" capture "$1" - "$HOME"
}
for domain in "${DOMAINS[@]}"; do
	if save_snapshot "${domain}.plist" capture_domain "$domain"; then
		((count += 1))
	else
		((failed += 1))
	fi
done

# Do not capture recents; only the Finder Favorite Items archive is wanted.
for suffix in 4 3 2; do
	favorites="$HOME/Library/Application Support/com.apple.sharedfilelist/com.apple.LSSharedFileList.FavoriteItems.sfl$suffix"
	[[ -f "$favorites" ]] || continue
	if ! save_snapshot finder-favorites.plist python3 "$PORTABLE" capture-favorites "$HOME" "$(macos_major)" "$favorites"; then
		((failed += 1))
	fi
	break
done
[[ -f "${favorites:-}" ]] || log_warn 'No Finder favorites archive found; leaving any previous capture untouched.'
log_info "Capture: $count defaults domains saved, $failed failed."
((failed == 0))
