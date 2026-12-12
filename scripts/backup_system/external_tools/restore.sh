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
	printf '\n'
	preview_heading 'Repository-owned npm packages (when listed in NPMfile)'
	for installer in "$SCRIPT_DIR"/local-npm/*/install.sh; do
		[[ -f "$installer" ]] && preview_bullets "$(basename "$(dirname "$installer")")"
	done
	preview_footer 'Applying installs packages and runs hooks. Miscfile entries are manual.' 'restore external_tools --apply'
	exit 0
fi
require_cmd gum
source "$SCRIPT_DIR/inventory.sh"
log_header 'External Tools Restore' 'Installing from saved manifests'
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
