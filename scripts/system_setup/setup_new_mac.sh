#!/bin/bash
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
BACKUP="$REPO/scripts/backup_system"
phase=all
apply=false
preview=false
while (($#)); do
	case "$1" in
	--apply)
		$apply && {
			echo 'Duplicate --apply' >&2
			exit 2
		}
		apply=true
		;;
	--preview) preview=true ;;
	--phase)
		[[ $# -ge 2 && "$phase" == all ]] || {
			echo 'Specify one phase' >&2
			exit 2
		}
		shift
		case "$1" in bootstrap | configure | preferences) phase="$1" ;; *)
			echo 'Unknown phase' >&2
			exit 2
			;;
		esac
		;;
	-h | --help)
		printf 'Usage: %s [--apply] [--phase bootstrap|configure|preferences]\n' "$0"
		exit 0
		;;
	*)
		echo 'Unknown arguments; see --help.' >&2
		exit 2
		;;
	esac
	shift
done

if $apply && $preview; then
	echo 'Choose --preview or --apply, not both.' >&2
	exit 2
fi

run_phase() { [[ "$phase" == all || "$phase" == "$1" ]]; }
activate_node() {
	local env_script
	require_cmd fnm
	env_script=$(fnm env --shell bash)
	eval "$env_script"
	fnm use 24
}
if ! $apply; then
	if run_phase bootstrap; then
		printf '%s\n' 'bootstrap: Command Line Tools → Homebrew → gum → font-maple-mono-nf → ghostty@tip' \
			'           Homebrew GNU tools → fnm (Node + pnpm) → external_tools/restore.sh → post_install/'
	fi
	if run_phase configure; then
		printf '%s\n' 'configure: deploy_dotfiles.sh → install_plugins.sh → install_nvim.sh → setup_nvim_plugins.sh → setup_pi.sh' \
			'           install_plugins.sh includes setup_zsh_plugins.sh --apply after Stow.'
	fi
	if run_phase preferences; then
		printf '%s\n' 'preferences: mac_system/restore.sh (snapshots, then curated modules)'
	fi
	printf '%s\n' 'Backblaze is separate. Pass --apply to run.'
	exit 0
fi
[[ "$(uname -s)" == Darwin && "$EUID" != 0 ]] || {
	echo 'Run as a macOS login user, not root.' >&2
	exit 1
}
[[ "$REPO" -ef "$HOME/dotfiles" ]] || {
	echo 'Clone this repo to ~/dotfiles before applying.' >&2
	exit 1
}
if run_phase bootstrap; then
	if ! xcode-select -p >/dev/null 2>&1; then
		xcode-select --install
		printf 'Finish the Apple Command Line Tools installer and rerun with --apply.\n' >&2
		exit 1
	fi

	if ! command -v brew >/dev/null 2>&1 && [[ ! -x /opt/homebrew/bin/brew && ! -x /usr/local/bin/brew ]]; then
		installer="$(mktemp -t dotfiles-homebrew)"
		trap 'rm -f -- "$installer"' EXIT
		/usr/bin/curl --fail --silent --show-error --location https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh -o "$installer"
		/bin/bash "$installer"
	fi
fi
if [[ -x /opt/homebrew/bin/brew ]]; then
	eval "$(/opt/homebrew/bin/brew shellenv)"
elif [[ -x /usr/local/bin/brew ]]; then
	eval "$(/usr/local/bin/brew shellenv)"
fi
export PATH="$HOME/.local/bin:$HOME/.npm-global/bin:$PATH"
source "$HERE/../lib/homebrew_path.sh"
source "$HERE/../lib/log.sh"
source "$HERE/../lib/checks.sh"
dotfiles_homebrew_path
require_cmd brew
if run_phase bootstrap; then
	brew install gum
	brew install --cask font-maple-mono-nf
	# Replace Ghostty with Rex when it is out of closed beta; install Rex manually for now.
	if [[ ! -d /Applications/Ghostty.app && ! -d "$HOME/Applications/Ghostty.app" ]]; then
		brew install --cask ghostty@tip
	fi
	brew install coreutils grep gawk make gnu-tar curl unzip gzip bc git python fnm ca-certificates
	dotfiles_homebrew_path
	fnm install 24
	activate_node
	if ! fnm default >/dev/null 2>&1; then fnm default 24; fi
	if ! command -v pnpm >/dev/null; then
		npm install --global pnpm@10
	fi
	log_info 'Restoring package manifests and post-install hooks'
	"$BACKUP/external_tools/restore.sh" --apply
	if [[ "$phase" == bootstrap ]]; then
		log_info 'Open Ghostty, then rerun with --phase configure --apply.'
	fi
fi
if run_phase configure; then
	activate_node
	require_cmd gum stow npm gstat ggrep
	"$HERE/setup_pi.sh" --check
	log_info 'Deploying dotfiles and bootstrapping plugins'
	"$HERE/deploy_dotfiles.sh"
	"$HERE/install_plugins.sh"
	"$HERE/install_nvim.sh" --apply
	"$HERE/setup_nvim_plugins.sh"
	"$HERE/setup_pi.sh"
	if [[ "$phase" == configure ]]; then
		log_info 'Next: rerun with --phase preferences --apply to restore macOS settings.'
	fi
fi
if run_phase preferences; then
	require_cmd gum python3
	log_info 'Restoring macOS preferences (will restart Dock, Finder and SystemUIServer)'
	"$BACKUP/mac_system/restore.sh" --apply
	log_info 'Setup complete. Open a new login shell; follow the README for manual steps.'
	log_info 'No automatic reboot. Log out or restart manually if a restored setting requires it.'
fi
