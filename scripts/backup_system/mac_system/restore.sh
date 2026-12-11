#!/usr/bin/env bash
# restore.sh — Restore macOS preferences from backup + curated modules
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/../lib/mode.sh"
backup_parse_mode "$@"
source "$SCRIPT_DIR/../../lib/homebrew_path.sh"
dotfiles_homebrew_path
source "$SCRIPT_DIR/../../lib/log.sh"
source "$SCRIPT_DIR/../../lib/checks.sh"
source "$SCRIPT_DIR/lib/defaults.sh"

source "$SCRIPT_DIR/lib/domains.sh"

if ! $APPLY; then
	# shellcheck source=scripts/backup_system/lib/preview.sh
	source "$SCRIPT_DIR/../lib/preview.sh"
	preview_heading 'Defaults domains to selectively merge from backups/'
	preview_bullets "${DOMAINS[@]}"
	printf '\n'
	preview_heading 'Preference modules (in order)'
	for module in "$SCRIPT_DIR"/modules/[0-9]*.sh; do
		[[ -f "$module" ]] && preview_bullets "${module##*/}"
	done
	preview_footer 'Applying first saves rollback copies, merges selected settings, and restarts affected UI.' 'restore mac_system --apply'
	exit 0
fi

require_cmd gum python3 defaults
log_header "macOS Restore" "$(macos_version) • $(hostname)"
BACKUP_DIR="$SCRIPT_DIR/backups"
PORTABLE="$SCRIPT_DIR/lib/portable.py"
favorite_dir="$HOME/Library/Application Support/com.apple.sharedfilelist"
rollback_root="$HOME/.local/state/dotfiles/mac-restore"
umask 077
mkdir -p "$rollback_root" || exit 1
rollback=$(mktemp -d "$rollback_root/rollback.XXXXXXXX") || exit 1
work=$(mktemp -d) || exit 1
trap 'rm -rf -- "$work"' EXIT
log_info "Saving pre-restore preferences under $rollback"

# Stage validation and rollback inputs before changing any defaults.
if ! existing=$(defaults domains); then
	log_error 'Could not enumerate existing preferences; nothing applied.'
	exit 1
fi
existing=",${existing//, /,},"
for domain in "${DOMAINS[@]}"; do
	if defaults export "$domain" - >"$rollback/$domain.plist" 2>/dev/null; then
		python3 -c 'import plistlib,sys; plistlib.load(sys.stdin.buffer)' <"$rollback/$domain.plist" || exit 1
	elif [[ "$existing" == *",$domain,"* ]]; then
		log_error "Could not save rollback preferences for $domain; nothing applied."
		exit 1
	else
		rm -f "$rollback/$domain.plist"
		printf '%s\n' "$domain" >>"$rollback/absent-domains.txt"
	fi
	snapshot="$BACKUP_DIR/$domain.plist"
	if [[ -f "$snapshot" ]]; then
		if python3 "$PORTABLE" merge "$domain" "$snapshot" "$HOME" - >"$work/$domain.plist"; then
			:
		elif [[ $? == 3 ]]; then
			rm -f "$work/$domain.plist"
		else
			log_error "Invalid preference snapshot for $domain; nothing applied."
			exit 1
		fi
	else
		log_warn "No saved snapshot for $domain; retaining unsupplied settings."
	fi
done

favorite=
if [[ -f "$BACKUP_DIR/finder-favorites.plist" ]]; then
	if favorite=$(python3 "$PORTABLE" extract-favorites "$BACKUP_DIR/finder-favorites.plist" "$HOME" "$(macos_major)" "$work"); then
		if [[ -e "$favorite_dir/$favorite" ]]; then
			cp -p "$favorite_dir/$favorite" "$rollback/$favorite" || exit 1
		else
			printf '%s\n' "$favorite" >"$rollback/absent-finder-favorites.txt"
		fi
	elif [[ $? == 3 ]]; then
		favorite=
		log_warn 'Finder bookmarks have a different home path or macOS major version. Re-pin those folders manually.'
	else
		log_error 'Invalid Finder favorites archive; nothing applied.'
		exit 1
	fi
else
	log_warn 'No Finder favorites snapshot saved yet. Capture it on the source Mac before migrating.'
fi

# Modules supply intentional defaults; captured settings take precedence.
for module in "$SCRIPT_DIR"/modules/[0-9]*.sh; do
	[[ -f "$module" ]] || continue
	before=$STATS_FAILED
	# shellcheck source=/dev/null
	if ! source "$module" && ((STATS_FAILED == before)); then
		((STATS_FAILED += 1))
		log_error "Module failed: ${module##*/}"
	fi
done
for domain in "${DOMAINS[@]}"; do
	[[ -f "$work/$domain.plist" ]] || continue
	current="$work/current.plist"
	if ! defaults export "$domain" - >"$current" 2>/dev/null; then
		if [[ -f "$rollback/$domain.plist" ]]; then
			log_error "Could not read $domain before merging."
			((STATS_FAILED += 1))
			continue
		fi
		current=-
	fi
	if python3 "$PORTABLE" merge "$domain" "$work/$domain.plist" "$HOME" "$current" >"$work/merged.plist" &&
		defaults import "$domain" "$work/merged.plist"; then
		((STATS_APPLIED += 1))
	else
		((STATS_FAILED += 1))
		log_error "Could not apply captured settings for $domain."
	fi
done
location=$(defaults read com.apple.screencapture location 2>/dev/null)
if [[ "$location" == "$HOME/"* ]]; then
	mkdir -p -- "$location" || ((STATS_FAILED += 1))
elif [[ ! -d "$location" ]]; then
	log_warn 'Saved screenshot directory is unavailable; using ~/Pictures/Screenshots.'
	defaults_set com.apple.screencapture location -string "$HOME/Pictures/Screenshots"
fi
if [[ -n "$favorite" ]]; then
	if mkdir -p "$favorite_dir" && temp=$(mktemp "$favorite_dir/.restore.XXXXXX") &&
		cp "$work/$favorite" "$temp" && mv "$temp" "$favorite_dir/$favorite"; then
		killall sharedfilelistd 2>/dev/null || true
	else
		[[ -z ${temp:-} ]] || rm -f "$temp"
		((STATS_FAILED += 1))
		log_error 'Could not restore Finder favorites.'
	fi
fi

# These processes may not be running, for example outside a GUI login.
killall Dock Finder SystemUIServer 2>/dev/null || true
defaults_summary
log_info "Rollback snapshots: $rollback"
((STATS_FAILED == 0))
