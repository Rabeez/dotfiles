#!/usr/bin/env bash
# Install deployed plugin dependencies without starting a real tmux workspace.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$HERE/../lib/homebrew_path.sh"
dotfiles_homebrew_path
source "$HERE/../lib/log.sh"
source "$HERE/../lib/checks.sh"
require_cmd gum brew bat ya npm tmux git
config="${XDG_CONFIG_HOME:-$HOME/.config}"

log_info 'Installing pinned Zsh plugins'
"$HERE/setup_zsh_plugins.sh" --apply

log_info 'Building bat cache and installing pinned Yazi plugins'
bat cache --build
"$HERE/update_yazi_plugins.sh" -f

log_info 'Installing the locked OpenCode LSP parser'
npm ci --ignore-scripts --prefix "$config/opencode/lsp-support"

log_info 'Installing tmux plugins for the fallback environment'
tpm="$(brew --prefix tpm)/share/tpm/bin/install_plugins"
[[ -x "$tpm" ]] || {
	log_error 'Install Homebrew tpm first'
	exit 1
}
# Handle empty directories left by the old gitlink or a partial TPM install.
scout="$config/tmux/plugins/tmux-scout"
if [[ -d "$scout" && -z "$(ls -A "$scout")" ]]; then
	git clone https://github.com/qeesung/tmux-scout.git "$scout"
fi
work="$(mktemp -d)"
socket="$work/tmux.sock"
trap 'tmux -S "$socket" kill-server 2>/dev/null || true; rm -rf -- "$work"' EXIT
tmux -S "$socket" -f /dev/null new-session -d /bin/sleep 3600
tmux -S "$socket" set-environment -g TMUX_PLUGIN_MANAGER_PATH "$config/tmux/plugins/"
TMUX="$socket,$$,0" "$tpm"

[[ -f "$scout/tmux-scout.tmux" && -e "$scout/.git" ]] || {
	log_error "tmux-scout checkout missing or incomplete: $scout"
	exit 1
}

patch="$HERE/../integrations/tmux/tmux-scout-opencode-v2.patch"
if git -C "$scout" apply --reverse --check "$patch" 2>/dev/null; then
	log_info 'Keep tmux-scout OpenCode compatibility patch'
elif git -C "$scout" apply --check "$patch" 2>/dev/null; then
	git -C "$scout" apply "$patch"
	log_info 'Applied tmux-scout OpenCode compatibility patch'
else
	log_error "tmux-scout OpenCode patch no longer applies; review $scout before updating. Checkout left unchanged."
	exit 1
fi
