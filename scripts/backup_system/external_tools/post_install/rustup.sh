#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$HERE/../../../lib/log.sh"
source "$HERE/../../../lib/checks.sh"

require_cmd gum rustup
if ! rustup default >/dev/null 2>&1; then
	log_info "Installing the default stable Rust toolchain"
	rustup default stable
fi
