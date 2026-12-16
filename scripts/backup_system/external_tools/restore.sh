#!/usr/bin/env bash
# external_tools/restore.sh — install packages from manifest files
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/../lib/mode.sh"
backup_parse_mode "$@"
SCRIPTS_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
BACKUPS_DIR="$SCRIPT_DIR/backups"

# shellcheck source=scripts/lib/homebrew_path.sh
source "$SCRIPTS_DIR/lib/homebrew_path.sh"
dotfiles_homebrew_path
# shellcheck source=scripts/lib/log.sh
source "$SCRIPTS_DIR/lib/log.sh"
# shellcheck source=scripts/lib/checks.sh
source "$SCRIPTS_DIR/lib/checks.sh"
source "$SCRIPT_DIR/node_packages.sh"

helium_snapshot="$BACKUPS_DIR/net.imput.helium.plist"
macos=false
restore_helium=false
restore_pane=false
if [[ $(uname -s) == Darwin ]]; then
	macos=true
	if grep -Eq '^[[:space:]]*cask "(colemei/pane/)?pane"([[:space:],]|$)' "$BACKUPS_DIR/Brewfile" 2>/dev/null; then
		restore_pane=true
	fi
	if [[ -f "$helium_snapshot" ]] &&
		grep -Eq '^[[:space:]]*cask "helium-browser"([[:space:],]|$)' "$BACKUPS_DIR/Brewfile" 2>/dev/null; then
		restore_helium=true
	fi
fi

if ! $APPLY; then
	# shellcheck source=scripts/backup_system/lib/preview.sh
	source "$SCRIPT_DIR/../lib/preview.sh"
	preview_heading 'Package manifests'
	for manifest in "$BACKUPS_DIR"/*file; do
		[[ -f "$manifest" && ${manifest##*/} != Miscfile ]] && preview_bullets "${manifest##*/}"
	done
	printf '\n'
	preview_heading 'Post-install hooks'
	for hook in "$SCRIPT_DIR"/post_install/*.sh; do
		[[ -f "$hook" ]] && preview_bullets "${hook##*/}"
	done
	if $macos && [[ -f "$BACKUPS_DIR/app-quarantine.json" ]]; then
		preview_bullets 'Apply saved build-specific quarantine exceptions from app-quarantine.json'
	fi
	printf '\n'
	preview_heading 'Repository-owned npm packages (when listed in NPMfile)'
	for installer in "$SCRIPT_DIR"/local-npm/*/install.sh; do
		[[ -f "$installer" ]] && preview_bullets "$(basename "$(dirname "$installer")")"
	done
	printf '\n'
	preview_heading 'App settings'
	if $macos; then
		if $restore_helium; then
			preview_bullets 'Helium: applies saved settings (quit Helium first; extension installs and native imports are manual)'
		else
			preview_bullets 'Helium: skipped (requires a saved snapshot and the cask in Brewfile)'
		fi
		if $restore_pane; then
			preview_bullets 'Pane: links the tracked Catppuccin theme and selects System appearance (quit Pane first)'
		fi
		preview_bullets 'Rex: manual (.config/rex/README.md)' 'Sublime Text: manual (.config/sublime-text/README.md)'
	else
		preview_bullets 'Skipped: portable app settings are macOS only'
	fi
	preview_footer 'Applying installs packages, runs setup hooks, and applies any automatic app settings listed above. Miscfile entries are manual.' 'restore external_tools --apply'
	exit 0
fi
require_cmd gum
source "$SCRIPT_DIR/inventory.sh"
log_header 'Homebrew and setup hooks' 'Installing from Brewfile'
export PNPM_HOME="${PNPM_HOME:-$HOME/Library/pnpm}"
export PATH="$HOME/.cargo/bin:$HOME/.bun/bin:$PNPM_HOME:$PATH"

has_entries() { [[ -f "$1" ]] && grep -qE '^[[:space:]]*[^#[:space:]]' "$1"; }
if has_entries "$BACKUPS_DIR/Brewfile"; then
	require_cmd brew
	brew bundle install --no-upgrade --file="$BACKUPS_DIR/Brewfile" || {
		log_error 'Homebrew bundle failed; stopping before language package installs.'
		exit 1
	}
fi

if $macos && [[ -f "$BACKUPS_DIR/app-quarantine.json" ]]; then
	require_cmd python3
	python3 "$SCRIPT_DIR/app-quarantine.py" restore --apply || {
		log_error 'App quarantine hook failed; stopping before app settings and language packages.'
		exit 1
	}
fi

# A hook is required when its tool is declared; unused tools need no setup.
for pair in rustup:rustup:rustup wt:worktrunk:worktrunk; do
	command_name=${pair%%:*}
	hook=${pair#*:}
	formula=${hook#*:}
	hook=${hook%%:*}
	if check_cmd "$command_name" || grep -Eq "^[[:space:]]*brew \"$formula\"" "$BACKUPS_DIR/Brewfile" 2>/dev/null; then
		bash "$SCRIPT_DIR/post_install/$hook.sh" || {
			log_error "Post-install hook failed: $hook"
			exit 1
		}
	fi
done
if grep -Eq '^[[:space:]]*cask "obsidian"([[:space:],]|$)' "$BACKUPS_DIR/Brewfile" 2>/dev/null; then
	bash "$SCRIPT_DIR/post_install/obsidian-cli.sh" || {
		log_error 'Post-install hook failed: Obsidian CLI'
		exit 1
	}
fi

log_header 'App settings' 'Restoring portable macOS settings'
if $macos; then
	if $restore_pane; then
		require_cmd python3
		python3 "$SCRIPT_DIR/pane.py" --apply || {
			log_error 'Pane theme setup failed; stopping before language package installs.'
			exit 1
		}
	fi
	if $restore_helium; then
		require_cmd python3
		log_info 'Applying saved Helium settings.'
		python3 "$SCRIPT_DIR/helium.py" bootstrap --apply || {
			log_error 'Helium settings restore failed; stopping before language package installs.'
			exit 1
		}
	else
		log_info 'Skipped Helium: requires a saved snapshot and the cask in Brewfile.'
	fi
	log_info 'Rex and Sublime Text settings are not applied here. See .config/rex/README.md and .config/sublime-text/README.md.'
else
	log_info 'Skipped app settings restore: macOS only.'
fi

log_header 'Language packages' 'Installing from saved manifests'
pairs=(cargo:Cargofile go:Gofile uv:UVfile npm:NPMfile pnpm:PNPMfile yarn:Yarnfile bun:Bunfile)
work=$(mktemp -d) || exit 1
trap 'rm -rf -- "$work"' EXIT
failed=0
# Empty and comment-only manifests do not require an installer. Never treat an
# inventory failure as "nothing installed", or silently skip a requested group.
for pair in "${pairs[@]}"; do
	manager=${pair%%:*}
	file="$BACKUPS_DIR/${pair#*:}"
	has_entries "$file" || continue
	if ! check_cmd "$manager"; then
		log_error "$manager is required by ${file##*/}. Install or activate it, then rerun."
		((failed += 1))
	elif ! "list_$manager" >"$work/$manager"; then
		log_error "Could not inspect installed $manager packages."
		((failed += 1))
	fi
done
((failed == 0)) || exit 1

install_package() {
	case "$1" in
	cargo) cargo install "$2" ;;
	uv) uv tool install "$2" ;;
	go) go install "${2}@latest" ;;
	npm)
		local installer="$SCRIPT_DIR/local-npm/$2/install.sh"
		if [[ "$2" =~ ^[[:alnum:]_-][[:alnum:]_.-]*$ && -f "$installer" ]]; then
			sh "$installer"
		else
			npm install --global "$2"
		fi
		;;
	pnpm) pnpm add --global "$2" ;;
	yarn) yarn global add "$2" ;;
	bun) bun add --global "$2" ;;
	esac
}

installed=0
skipped=0
for pair in "${pairs[@]}"; do
	manager=${pair%%:*}
	file="$BACKUPS_DIR/${pair#*:}"
	has_entries "$file" || continue
	while IFS= read -r pkg || [[ -n "$pkg" ]]; do
		pkg="${pkg#"${pkg%%[![:space:]]*}"}"
		pkg="${pkg%"${pkg##*[![:space:]]}"}"
		[[ -n "$pkg" && "$pkg" != \#* ]] || continue
		if [[ "$pkg" == -* || "$pkg" =~ [[:space:][:cntrl:]] ]]; then
			log_error "Invalid package entry in ${file##*/}: $pkg"
			((failed += 1))
		elif grep -Fqx -- "$pkg" "$work/$manager"; then
			((skipped += 1))
		elif install_package "$manager" "$pkg"; then
			printf '%s\n' "$pkg" >>"$work/$manager"
			((installed += 1))
		else
			log_error "Failed to install $manager package: $pkg"
			((failed += 1))
		fi
	done <"$file"
done
log_info "Language packages: $installed installed, $skipped already present, $failed failed."
if has_entries "$BACKUPS_DIR/Miscfile"; then
	log_warn 'See Miscfile for manual installs not performed here.'
fi
((failed == 0))
