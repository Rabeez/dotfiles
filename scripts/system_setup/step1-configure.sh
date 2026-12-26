#!/bin/bash
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$HERE/../lib/homebrew_path.sh"
dotfiles_homebrew_path
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$HOME/.bun/bin:$PATH"
if [[ ! -x "$HOME/.local/bin/dotbackup" ]]; then
	printf '%s\n' 'dotbackup is not installed. Run scripts/system_setup/step0-globals.sh --apply.' >&2
	exit 1
fi
exec "$HOME/.local/bin/dotbackup" setup 1 "$@"
