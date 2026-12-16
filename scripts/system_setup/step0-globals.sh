#!/bin/bash
# Bootstrap from macOS Terminal before dotbackup exists.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
case "${1:-}" in
	--apply) [[ $# -eq 1 ]] || exit 2 ;;
	''|--preview|--help)
		printf '%s\n' 'Usage: step0-globals.sh [--apply]' 'Plan: Apple CLT → Homebrew → global tools and runtime → build and check dotbackup → install binary and Zsh completion.'
		exit 0 ;;
	*) printf '%s\n' 'Usage: step0-globals.sh [--apply]' >&2; exit 2 ;;
esac
[[ "$(uname -s)" = Darwin && "$EUID" != 0 && "$REPO" = "$HOME/dotfiles" ]] || { printf '%s\n' 'Run as the macOS login user from ~/dotfiles.' >&2; exit 1; }
umask 077
state="$HOME/.local/state/dotbackup/setup"
mkdir -p "$state"
lock="$state/globals.lock"
mkdir "$lock" || { printf '%s\n' 'Globals setup is active or left globals.lock; inspect before removing it.' >&2; exit 1; }
work=''
trap 'if [[ -n "$work" ]]; then rm -rf -- "$work"; fi; rmdir -- "$lock"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
checkpoint() {
	printf '%s\n' "$1" > "$lock/status"
	mv -f -- "$lock/status" "$state/globals.status"
}
checkpoint 'incomplete: initializing Apple Command Line Tools'
if ! xcode-select -p >/dev/null 2>&1; then
	xcode-select --install
	printf '%s\n' 'Finish the Apple Command Line Tools installer, then rerun Step 0.' >&2
	exit 1
fi
/usr/bin/xcrun --find clang >/dev/null
/usr/bin/git -C "$REPO" rev-parse --is-inside-work-tree >/dev/null
work="$(mktemp -d)"
source "$HERE/../lib/homebrew_path.sh"
dotfiles_homebrew_path
checkpoint 'incomplete: installing or locating Homebrew'
if ! command -v brew >/dev/null 2>&1; then
	/usr/bin/curl --fail --silent --show-error --location https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh -o "$work/homebrew.sh"
	/bin/bash "$work/homebrew.sh"
	dotfiles_homebrew_path
fi
prefix="$(brew --prefix)"
[[ -d "$prefix" && -w "$prefix" ]] || { printf 'Homebrew prefix is not writable: %s\n' "$prefix" >&2; exit 1; }
failed=0
checkpoint 'incomplete: installing global tools'
for tool in gum coreutils grep gawk make gnu-tar curl unzip gzip bc git python fnm ca-certificates go; do
	if ! brew list --versions "$tool" >/dev/null && ! brew install "$tool"; then
		printf 'Global package failed: %s\n' "$tool" >&2
		failed=1
	fi
done
for cask in font-maple-mono-nf ghostty@tip; do
	if [[ "$cask" = ghostty@tip && -d /Applications/Rex.app ]]; then continue; fi
	if ! brew list --cask --versions "$cask" >/dev/null && ! brew install --cask "$cask"; then failed=1; fi
done
dotfiles_homebrew_path
if command -v fnm >/dev/null; then
	if fnm install 24 && eval "$(fnm env --shell bash)" && fnm use 24; then
		command -v pnpm >/dev/null || npm install --global pnpm@10 || failed=1
	else failed=1; fi
else failed=1; fi
checkpoint 'incomplete: building dotbackup from checkout'
command -v go >/dev/null || { printf '%s\n' 'Go is unavailable; repair the Go installation and retry Step 0.' >&2; exit 1; }
(cd "$REPO/dotbackup" && go build -mod=readonly -o "$work/dotbackup" ./cmd/dotbackup)
checkpoint 'incomplete: verifying CLI execution'
if ! "$work/dotbackup" --version; then
	printf '%s\n' 'Build succeeded but execution failed. Use an approved executable distribution or manual setup.' >&2
	exit 1
fi
"$work/dotbackup" --repo "$REPO" doctor
"$work/dotbackup" completion zsh > "$work/_dotbackup"
bin_dir="$HOME/.local/bin"
completions="$HOME/.local/share/zsh/site-functions"
mkdir -p "$bin_dir" "$completions"
for path in "$bin_dir/dotbackup" "$completions/_dotbackup"; do
	[[ ! -L "$path" && ( ! -e "$path" || -f "$path" ) ]] || { printf 'Unsafe install destination: %s\n' "$path" >&2; exit 1; }
done
install -m 0755 "$work/dotbackup" "$bin_dir/dotbackup"
install -m 0644 "$work/_dotbackup" "$completions/_dotbackup"
"$bin_dir/dotbackup" --version
if [[ "$failed" != 0 ]]; then checkpoint 'incomplete: one or more globals failed'; exit 1; fi
checkpoint complete
printf '%s\n' 'Step 0 complete. Run scripts/system_setup/step1-configure.sh --apply.'
