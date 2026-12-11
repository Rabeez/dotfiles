#!/usr/bin/env bash
set -euo pipefail

src="$HOME/Programming/ThirdParty/neovim"
prefix="$HOME/.local/opt/neovim"
upstream=https://github.com/neovim/neovim.git
case "$#:${1-}" in
0:|1:--preview) printf 'Would fetch Neovim master, build Release in %s, and install into %s.\nPass --apply to proceed.\n' "$src" "$prefix"; exit 0 ;;
1:--apply) ;;
1:--help|1:-h) printf 'Usage: %s [--preview | --apply]\n' "$0"; exit 0 ;;
*) printf 'Unknown arguments; see --help.\n' >&2; exit 2 ;;
esac

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$HERE/../lib/homebrew_path.sh"
dotfiles_homebrew_path
source "$HERE/../lib/log.sh"
source "$HERE/../lib/checks.sh"
require_cmd gum git cmake ninja make curl gettext

if [[ -e "$src" || -L "$src" ]]; then
	[[ -d "$src/.git" ]] || { log_error "Not a Neovim checkout: $src"; exit 1; }
	case "$(git -C "$src" remote get-url origin)" in
		"$upstream"|https://github.com/neovim/neovim|git@github.com:neovim/neovim.git) ;;
		*) log_error "Not the upstream Neovim checkout: $src"; exit 1 ;;
	esac
	[[ "$(git -C "$src" symbolic-ref --quiet --short HEAD)" == master && -z "$(git -C "$src" status --porcelain)" ]] || {
		log_error "Use a clean master checkout before installing; local edits will not be overwritten."
		exit 1
	}
	git -C "$src" fetch origin master
	git -C "$src" merge --ff-only FETCH_HEAD
	[[ "$(git -C "$src" rev-parse HEAD)" == "$(git -C "$src" rev-parse FETCH_HEAD)" ]] || {
		log_error "Local master includes commits not in upstream master; not installing."
		exit 1
	}
else
	mkdir -p "${src%/*}"
	git clone --branch master --single-branch "$upstream" "$src"
fi

log_info "Building Neovim $(git -C "$src" rev-parse --short HEAD)"
make -C "$src" CMAKE_BUILD_TYPE=Release "CMAKE_EXTRA_FLAGS=-DCMAKE_INSTALL_PREFIX=$prefix" install
"$prefix/bin/nvim" --version | sed -n '1p'
log_info "Neovim installed at $prefix/bin/nvim"
