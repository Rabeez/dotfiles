#!/usr/bin/env bash
# external_tools/backup.sh — capture package manifests and portable tool settings
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/../lib/mode.sh"
backup_parse_mode "$@"
SCRIPTS_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
BACKUPS_DIR="$SCRIPT_DIR/backups"
REX_CONFIG="$SCRIPTS_DIR/../.config/rex"
SUBLIME_CONFIG="$SCRIPTS_DIR/../.config/sublime-text"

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
	preview_heading 'Package inventory'
	preview_bullets 'Homebrew, Cargo, Go, uv, and global JavaScript manifests' 'Untracked app and CLI report' 'macOS Gatekeeper audit → app-quarantine.json (no app changes)'
	printf '\nDestination: %s\n\n' "$BACKUPS_DIR"
	preview_heading 'App settings (macOS, when present)'
	preview_bullets 'Rex preferences → .config/rex/preferences.json' \
		'Sublime Text settings → .config/sublime-text/' \
		"Helium settings → $BACKUPS_DIR/net.imput.helium.plist; validates saved native exports in backups/helium-exports/"
	preview_footer 'Applying refreshes the package records and portable app settings.' 'backup external_tools --apply'
	exit 0
fi

require_cmd gum

log_header 'Package inventory' 'Capturing package manifests'
log_info "Destination: $BACKUPS_DIR"

mkdir -p "$BACKUPS_DIR" || exit 1

capture_failed=0
capture() {
	local manifest="$1" manager="$2" tmp
	shift 2
	if ! check_cmd "$manager"; then
		log_warn "$manager unavailable; keeping $manifest unchanged."
		if [[ -f "$BACKUPS_DIR/$manifest" ]] && grep -qE '^[[:space:]]*[^#[:space:]]' "$BACKUPS_DIR/$manifest"; then
			((capture_failed += 1))
		fi
		return 0
	fi
	tmp=$(mktemp "$BACKUPS_DIR/.capture.XXXXXX") || exit 1
	if "$@" "$tmp" && mv "$tmp" "$BACKUPS_DIR/$manifest"; then
		log_info "Saved $manifest"
	else
		rm -f "$tmp"
		((capture_failed += 1))
		log_error "Could not capture $manifest; keeping previous file."
	fi
}

capture_brew() {
	# Machines can still have the old formulas installed. Don't provision
	# a second copy of the plugins managed by the Zsh manifest.
	brew bundle dump --mas --tap --cask --formula --no-vscode --file=- |
		awk -F '\t' 'NR == FNR { if ($1 !~ /^#/ && NF) pinned[$1]; next }
			/^brew "/ { split($0, fields, "\""); if (fields[2] in pinned) next }
			{ print }' "$SCRIPTS_DIR/../.config/zsh/plugins.tsv" - >"$1"
}
source "$SCRIPT_DIR/inventory.sh"
manifest() {
	local manager="$1" dest="$2" items
	items=$("list_$manager" | LC_ALL=C sort -u) || return 1
	{
		printf '# %s\n' 'Installed packages (one per line)'
		if [[ -n "$items" ]]; then printf '%s\n' "$items"; fi
	} >"$dest"
}

capture Brewfile brew capture_brew
capture Cargofile cargo manifest cargo
capture Gofile go manifest go
capture UVfile uv manifest uv
for pair in npm:NPMfile pnpm:PNPMfile yarn:Yarnfile bun:Bunfile; do
	manager=${pair%%:*}
	capture "${pair#*:}" "$manager" manifest "$manager"
done

log_info "Package manifest capture: $capture_failed failed."

if [[ $(uname -s) == Darwin ]]; then
	log_header 'App quarantine' 'Checking installed applications without launching them'
	if ! check_cmd python3 || ! python3 "$SCRIPT_DIR/app-quarantine.py" capture --apply; then
		log_error 'Quarantine audit failed; keeping the previous exception inventory.'
		((capture_failed += 1))
	fi
fi

app_capture_failed=0
log_header 'App settings' 'Capturing portable macOS settings'
if [[ $(uname -s) != Darwin ]]; then
	log_info 'Skipped app settings capture: macOS only.'
elif ! check_cmd python3; then
	log_error 'Python 3 is required to capture app settings; keeping the snapshots unchanged.'
	((app_capture_failed += 1))
else
	capture_app() {
		local app="$1" helper="$2"
		shift 2
		log_info "Checking $app for settings to capture."
		if ! python3 "$helper" capture --apply "$@"; then
			log_error "Could not finish capturing $app settings."
			((app_capture_failed += 1))
		fi
	}
	capture_app Rex "$REX_CONFIG/preferences.py" --if-present
	capture_app 'Sublime Text' "$SUBLIME_CONFIG/sync_settings.py" --if-present
	capture_app Helium "$SCRIPT_DIR/helium.py" --if-present
	log_info "App settings capture: $app_capture_failed failed."
fi

# =============================================================================
# Untracked Warning Report
# =============================================================================
log_header "Untracked Detection" "Scanning for apps/tools not managed by package manifests"

REPORT_FILE="$BACKUPS_DIR/untracked_report.txt"
MISCFILE="$BACKUPS_DIR/Miscfile"
untracked_apps=()
untracked_bins=()

brew_prefix=""
if check_cmd brew; then
	brew_prefix="$(brew --prefix)"
fi

# --- Collect known apps from brew Caskroom + MAS ---
known_apps=()
if [[ -d "$brew_prefix/Caskroom" ]]; then
	while IFS= read -r cask_app; do
		known_apps+=("$(basename "$cask_app" .app)")
	done < <(find "$brew_prefix/Caskroom" -maxdepth 3 -name "*.app" 2>/dev/null)
fi
# Also grab MAS app names from Brewfile
if [[ -f "$BACKUPS_DIR/Brewfile" ]]; then
	while IFS= read -r line; do
		if [[ "$line" =~ ^mas\ \"([^\"]+)\" ]]; then
			known_apps+=("${BASH_REMATCH[1]}")
		fi
	done <"$BACKUPS_DIR/Brewfile"
fi

# --- Collect known items from Miscfile (user-curated) ---
known_misc=()
if [[ -f "$MISCFILE" ]]; then
	while IFS= read -r line; do
		[[ -z "$line" || "$line" == \#* ]] && continue
		known_misc+=("$line")
	done <"$MISCFILE"
fi

# --- Scan /Applications for untracked apps ---
if [[ -d /Applications ]]; then
	while IFS= read -r app_path; do
		app_name="$(basename "$app_path" .app)"
		tracked=false
		for known in "${known_apps[@]:-}"; do
			if [[ "$app_name" == "$known" ]]; then
				tracked=true
				break
			fi
		done
		# Check if in Miscfile
		if ! $tracked; then
			for misc in "${known_misc[@]:-}"; do
				if [[ "$app_name" == "$misc" ]]; then
					tracked=true
					break
				fi
			done
		fi
		if ! $tracked; then
			untracked_apps+=("$app_name")
		fi
	done < <(find /Applications -maxdepth 1 -name "*.app" 2>/dev/null | sort)
fi

# --- Scan common bin dirs for untracked binaries ---
# Collect all managed binary names
managed_bins=()
# Cargo
if [[ -d "$HOME/.cargo/bin" ]]; then
	while IFS= read -r b; do
		managed_bins+=("$(basename "$b")")
	done < <(find "$HOME/.cargo/bin" -maxdepth 1 -type f 2>/dev/null)
fi
# Go
if [[ -d "$HOME/go/bin" ]]; then
	while IFS= read -r b; do
		managed_bins+=("$(basename "$b")")
	done < <(find "$HOME/go/bin" -maxdepth 1 -type f 2>/dev/null)
fi
# Node package managers
node_bin_dirs=()
if check_cmd npm; then
	npm_prefix="$(npm prefix --global 2>/dev/null || true)"
	[[ -n "$npm_prefix" ]] && node_bin_dirs+=("$npm_prefix/bin")
fi
if check_cmd pnpm; then
	pnpm_bin="$(pnpm bin --global 2>/dev/null || true)"
	[[ -n "$pnpm_bin" ]] && node_bin_dirs+=("$pnpm_bin")
fi
if check_cmd yarn && [[ "$(yarn --version 2>/dev/null | cut -d. -f1)" == "1" ]]; then
	yarn_bin="$(yarn global bin 2>/dev/null || true)"
	[[ -n "$yarn_bin" ]] && node_bin_dirs+=("$yarn_bin")
fi
if check_cmd bun; then
	bun_bin="$(bun pm bin --global 2>/dev/null || true)"
	[[ -n "$bun_bin" ]] && node_bin_dirs+=("$bun_bin")
fi
for bin_dir in "${node_bin_dirs[@]:-}"; do
	[[ -d "$bin_dir" ]] || continue
	while IFS= read -r b; do
		managed_bins+=("$(basename "$b")")
	done < <(find "$bin_dir" -maxdepth 1 \( -type f -o -type l \) 2>/dev/null)
done
# Brew
# Check /usr/local/bin and ~/.local/bin for orphans
for bin_dir in /usr/local/bin "$HOME/.local/bin"; do
	[[ -d "$bin_dir" ]] || continue
	while IFS= read -r bin_path; do
		[[ -f "$bin_path" && -x "$bin_path" ]] || continue
		bin_name="$(basename "$bin_path")"
		# Skip if managed by brew (symlink into brew prefix)
		if [[ -L "$bin_path" ]]; then
			link_target="$(readlink "$bin_path" 2>/dev/null || true)"
			if [[ (-n "$brew_prefix" && "$link_target" == *"$brew_prefix"*) || "$link_target" == *"/Cellar/"* ]]; then
				continue
			fi
		fi
		# Skip if in cargo/go bins
		skip=false
		for mb in "${managed_bins[@]:-}"; do
			if [[ "$bin_name" == "$mb" ]]; then
				skip=true
				break
			fi
		done
		$skip && continue
		# Skip if in Miscfile
		for misc in "${known_misc[@]:-}"; do
			if [[ "$bin_name" == "$misc" ]]; then
				skip=true
				break
			fi
		done
		$skip && continue
		untracked_bins+=("$bin_dir/$bin_name")
	done < <(find "$bin_dir" -maxdepth 1 -type f -o -type l 2>/dev/null | sort)
done

# --- Write report ---
report_tmp=$(mktemp "$BACKUPS_DIR/.report.XXXXXX") || exit 1
if {
	echo "# Untracked Report — $(date '+%Y-%m-%d %H:%M:%S')"
	echo "# Items below are NOT managed by brew, cargo, go, uv, npm, pnpm, Yarn, Bun, or listed in Miscfile."
	echo "# Add items to backups/Miscfile to suppress these warnings."
	echo ""
	echo "## Applications (/Applications)"
	if ((${#untracked_apps[@]} > 0)); then
		printf '  %s\n' "${untracked_apps[@]}"
	else
		echo "  (none)"
	fi
	echo ""
	echo "## Binaries (/usr/local/bin, ~/.local/bin)"
	if ((${#untracked_bins[@]} > 0)); then
		printf '  %s\n' "${untracked_bins[@]}"
	else
		echo "  (none)"
	fi
} >"$report_tmp" && mv "$report_tmp" "$REPORT_FILE"; then
	:
else
	rm -f "$report_tmp"
	((capture_failed += 1))
	log_error 'Could not save the untracked report.'
fi

# --- Print summary ---
total_untracked=$((${#untracked_apps[@]} + ${#untracked_bins[@]}))
if ((total_untracked > 0)); then
	log_warn "$total_untracked untracked item(s) detected — see $REPORT_FILE"
	if ((${#untracked_apps[@]} > 0)); then
		preview="${untracked_apps[*]:0:5}"
		((${#untracked_apps[@]} > 5)) && preview+=" ..."
		log_warn "  Apps (${#untracked_apps[@]}): $preview"
	fi
	if ((${#untracked_bins[@]} > 0)); then
		preview="$(basename -a "${untracked_bins[@]:0:5}" | tr '\n' ' ')"
		((${#untracked_bins[@]} > 5)) && preview+="..."
		log_warn "  Bins (${#untracked_bins[@]}): $preview"
	fi
else
	log_info "All detected apps/tools are tracked — nothing untracked found."
fi

log_info "Capture complete: $capture_failed inventory/report failures; $app_capture_failed app settings failures. Untracked items are advisory."
((capture_failed == 0 && app_capture_failed == 0))
