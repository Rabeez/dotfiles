#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$HERE/../../../lib/log.sh"
source "$HERE/../../../lib/checks.sh"

require_cmd gum wt
# .zshrc owns the init line; do not append to a Stow-managed file.
wt config shell init zsh | /bin/zsh -n
log_info "Worktrunk shell integration is ready for the next Zsh shell"
