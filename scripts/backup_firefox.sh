#!/usr/bin/env bash
# backup_firefox.sh — copy Zen browser chrome customizations to dotfiles
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
for lib in "$SCRIPT_DIR"/lib/*.sh; do source "$lib"; done

require_cmd gum

log_header "Firefox/Zen Backup" "Copying chrome/ to dotfiles"

SRC="${FIREFOX_CHROME_DIR:-$HOME/Library/Application Support/zen/Profiles/h8ts1lxe.Default (release)/chrome}"
DEST="$SCRIPT_DIR/../Other/Firefox"

if [[ ! -d "$SRC" ]]; then
	log_error "Source not found: $SRC"
	exit 1
fi

mkdir -p "$DEST"
cp -R "$SRC/." "$DEST/"
log_info "Backup complete"
