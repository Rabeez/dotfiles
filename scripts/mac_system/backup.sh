#!/usr/bin/env bash
# backup.sh — Full export of current macOS preferences for all managed domains
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/lib/log.sh"
source "$SCRIPT_DIR/lib/checks.sh"

# --- Managed Domains ---
DOMAINS=(
	NSGlobalDomain
	com.apple.dock
	com.apple.finder
	com.apple.AppleMultitouchTrackpad
	com.apple.driver.AppleBluetoothMultitouch.trackpad
	com.apple.universalaccess
	com.apple.screencapture
	com.apple.controlcenter
	com.apple.menuextra.clock
	com.apple.HIToolbox
	com.apple.loginwindow
	com.apple.ActivityMonitor
	com.apple.CloudSubscriptionFeatures.optIn
)

# --- Main ---
log_header "macOS Backup" "$(macos_version) • $(hostname)"

require_cmd gum python3

BACKUP_DIR="$SCRIPT_DIR/backups"
PLISTS_DIR="$SCRIPT_DIR/plists"
SORT_PLIST="$SCRIPT_DIR/lib/sort_plist.py"

mkdir -p "$BACKUP_DIR" "$PLISTS_DIR"

count=0
for domain in "${DOMAINS[@]}"; do
	tmp="$(mktemp "$BACKUP_DIR/.${domain}.XXXXXX")" || exit 1
	if defaults export "$domain" - 2>/dev/null | python3 "$SORT_PLIST" >"$tmp" 2>/dev/null &&
		mv "$tmp" "$BACKUP_DIR/${domain}.plist"; then
		log_info "Exported: $domain"
		((count++))
	else
		log_warn "Could not export: $domain (keeping previous backup)"
		rm -f "$tmp"
	fi
done

# Extract dock persistent-apps array
if /usr/libexec/PlistBuddy -c "Print :persistent-apps" ~/Library/Preferences/com.apple.dock.plist &>/dev/null; then
	tmp="$(mktemp "$PLISTS_DIR/.dock-apps.XXXXXX")" || exit 1
	if defaults export com.apple.dock - | python3 -c "
import plistlib, sys
data = plistlib.loads(sys.stdin.buffer.read())
out = {'persistent-apps': data.get('persistent-apps', [])}
plistlib.dump(out, sys.stdout.buffer, fmt=plistlib.FMT_XML, sort_keys=True)
" >"$tmp" && mv "$tmp" "$PLISTS_DIR/dock-apps.plist"; then
		log_info "Exported: dock persistent-apps"
	else
		log_warn "Could not export dock apps (keeping previous backup)"
		rm -f "$tmp"
	fi
fi

log_info "Backup complete: $count domains exported"
log_info "Timestamp: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
