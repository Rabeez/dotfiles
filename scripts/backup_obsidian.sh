#!/usr/bin/env bash
# backup_obsidian.sh — copy Obsidian config to dotfiles
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
for lib in "$SCRIPT_DIR"/lib/*.sh; do source "$lib"; done

require_cmd gum

log_header "Obsidian Backup" "Copying .obsidian config to dotfiles"

OBSIDIAN_VAULT="${OBSIDIAN_VAULT:-$HOME/Library/Mobile Documents/iCloud~md~obsidian/Documents/Obsidian Main}"
DEST="$SCRIPT_DIR/../Obsidian"

if [[ ! -d "$OBSIDIAN_VAULT" ]]; then
	log_error "Obsidian vault not found: $OBSIDIAN_VAULT"
	exit 1
fi

mkdir -p "$DEST/.obsidian"
cp "$OBSIDIAN_VAULT/.obsidian.vimrc" "$DEST/"
cp -R "$OBSIDIAN_VAULT/.obsidian/." "$DEST/.obsidian/"
log_info "Backup complete"
