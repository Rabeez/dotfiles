#!/usr/bin/env bash
# Internal, write-capable setup step; called after setup_new_mac.sh --apply.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
source "$HERE/../lib/homebrew_path.sh"
dotfiles_homebrew_path
source "$HERE/../lib/checks.sh"
require_cmd stow
cd "$REPO"

# Never use --adopt: an unmanaged config should stop deployment, not rewrite the repo.
stow --simulate --target "$HOME" .
# Don't fold a new ~/.config symlink over repo-local directories ignored by Stow.
# A pre-existing folded link is left alone.
mkdir -p "$HOME/.config"
stow --target "$HOME" .
