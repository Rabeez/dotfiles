#!/usr/bin/env bash
# Use the checked-in Lazy lock and Neovim's own Mason configuration.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$HERE/../lib/homebrew_path.sh"
dotfiles_homebrew_path
source "$HERE/../lib/log.sh"
source "$HERE/../lib/checks.sh"
require_cmd gum
nvim="${NVIM_BIN:-$HOME/.local/opt/neovim/bin/nvim}"
[[ -x "$nvim" ]] || { log_error 'Run install_nvim.sh --apply first'; exit 1; }
log_info 'Restoring pinned Neovim plugins'
"$nvim" --headless '+Lazy! restore' +qa
log_info 'Installing configured Mason tools'
"$nvim" --headless '+MasonToolsInstallSync' +qa
