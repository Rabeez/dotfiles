#!/usr/bin/env bash
# update_yazi_plugins.sh — reinstall yazi plugins from pinned package.toml
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR/../.."

source "$SCRIPT_DIR/../lib/homebrew_path.sh"
dotfiles_homebrew_path
source "$SCRIPT_DIR/../lib/log.sh"
source "$SCRIPT_DIR/../lib/checks.sh"

require_cmd gum ya

PACKAGE_TOML=".config/yazi/package.toml"
PLUGINS_DIR=".config/yazi/plugins"

trap 'log_error "Plugin update failed at line $LINENO"' ERR

case "${1:-}" in
-f)
	log_debug "Installing pinned plugins from $PACKAGE_TOML..."
	ya pkg install --discard
	log_info "Plugin install complete (local plugins and package cache preserved)"
	;;
-u)
	log_warn "Upgrading plugin pins in $PACKAGE_TOML — review yazi config after breaking changes"
	ya pkg upgrade
	ya pkg install --discard
	log_info "Plugin upgrade complete"
	;;
*)
	log_warn "Run with -f to reinstall pinned plugins, or -u to upgrade pins first"
	log_info "Local (unmanaged) plugins are preserved; the package cache is kept as a fallback"
	;;
esac
