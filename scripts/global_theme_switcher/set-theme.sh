#!/bin/bash
# set-theme.sh - Universal dark/light mode toggle for Catppuccin Mocha/Latte
# Usage: set-theme.sh [dark|light|toggle]

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/../lib/homebrew_path.sh"
dotfiles_homebrew_path
source "$SCRIPT_DIR/../lib/log.sh"
source "$SCRIPT_DIR/../lib/checks.sh"
source "$SCRIPT_DIR/vivid_cache.sh"

# Source optional machine-local overrides.
LOCAL_CONF="$SCRIPT_DIR/local.sh"
[[ -f "$LOCAL_CONF" ]] && source "$LOCAL_CONF"

STATE_FILE="$HOME/.local/state/theme-mode"
# Use live config paths (works regardless of which dotfiles repo is stowed)
CFG="$HOME/.config"

# --- Helpers ---
# Resolve symlinks for sed -i compatibility
resolve() { readlink -f "$1" 2>/dev/null || realpath "$1" 2>/dev/null || echo "$1"; }

ensure_state_dir() {
	mkdir -p "$(dirname "$STATE_FILE")"
}

get_current_mode() {
	if [[ -f "$STATE_FILE" ]]; then
		cat "$STATE_FILE"
	else
		echo "dark"
	fi
}

set_state() {
	ensure_state_dir
	echo "$1" >"$STATE_FILE"
}

# --- Per-app switchers ---

switch_macos() {
	local mode="$1"
	if [[ "$mode" == "light" ]]; then
		osascript -e 'tell app "System Events" to tell appearance preferences to set dark mode to false'
	else
		osascript -e 'tell app "System Events" to tell appearance preferences to set dark mode to true'
	fi
}

switch_wallpaper() {
	local mode="$1"
	local wallpaper=""
	if [[ "$mode" == "light" ]]; then
		wallpaper="${WALLPAPER_LIGHT-$SCRIPT_DIR/wallpapers/unicat_lavender.png}"
	else
		wallpaper="${WALLPAPER_DARK-$SCRIPT_DIR/wallpapers/darker_unicat.png}"
	fi

	if [[ -z "$wallpaper" || ! -f "$wallpaper" ]]; then
		return 0
	fi

	# Set wallpaper on all spaces/desktops.
	osascript - "$wallpaper" <<'APPLESCRIPT'
on run argv
    set wallpaperPath to item 1 of argv
    tell application "System Events"
        tell every desktop to set picture to wallpaperPath
    end tell
end run
APPLESCRIPT
}

switch_tmux() {
	local mode="$1"
	local flavor="mocha"
	[[ "$mode" == "light" ]] && flavor="latte"
	local conf="$(resolve "$CFG/tmux/tmux.conf")"

	# Update config file for persistence
	/usr/bin/sed -i '' "s/set -g @catppuccin_flavor \".*\"/set -g @catppuccin_flavor \"$flavor\"/" "$conf"
	if [[ "$mode" == "light" ]]; then
		/usr/bin/sed -i '' 's/set -g popup-style "bg=#1e1e2e,fg=#cdd6f4"/set -g popup-style "bg=#eff1f5,fg=#4c4f69"/' "$conf"
		/usr/bin/sed -i '' 's/set -g popup-border-style "fg=#6c7086,bg=#1e1e2e"/set -g popup-border-style "fg=#9ca0b0,bg=#eff1f5"/' "$conf"
		/usr/bin/sed -i '' 's/set -g menu-style "bg=#1e1e2e,fg=#cdd6f4"/set -g menu-style "bg=#eff1f5,fg=#4c4f69"/' "$conf"
		/usr/bin/sed -i '' 's/set -g menu-border-style "fg=#cba6f7,bg=#1e1e2e"/set -g menu-border-style "fg=#8839ef,bg=#eff1f5"/' "$conf"
		/usr/bin/sed -i '' 's/set -g menu-selected-style "bg=#585b70,fg=#cdd6f4"/set -g menu-selected-style "bg=#ccd0da,fg=#4c4f69"/' "$conf"
	else
		/usr/bin/sed -i '' 's/set -g popup-style "bg=#eff1f5,fg=#4c4f69"/set -g popup-style "bg=#1e1e2e,fg=#cdd6f4"/' "$conf"
		/usr/bin/sed -i '' 's/set -g popup-border-style "fg=#9ca0b0,bg=#eff1f5"/set -g popup-border-style "fg=#6c7086,bg=#1e1e2e"/' "$conf"
		/usr/bin/sed -i '' 's/set -g menu-style "bg=#eff1f5,fg=#4c4f69"/set -g menu-style "bg=#1e1e2e,fg=#cdd6f4"/' "$conf"
		/usr/bin/sed -i '' 's/set -g menu-border-style "fg=#8839ef,bg=#eff1f5"/set -g menu-border-style "fg=#cba6f7,bg=#1e1e2e"/' "$conf"
		/usr/bin/sed -i '' 's/set -g menu-selected-style "bg=#ccd0da,fg=#4c4f69"/set -g menu-selected-style "bg=#585b70,fg=#cdd6f4"/' "$conf"
	fi

	# Live-reload if tmux is running
	if command -v tmux &>/dev/null && tmux info &>/dev/null 2>&1; then
		local plugin_dir="$HOME/.config/tmux/plugins/tmux"
		if [[ ! -f "$plugin_dir/themes/catppuccin_${flavor}_tmux.conf" ]]; then
			log_warn "Catppuccin tmux theme is missing; skipping live reload"
			return 0
		fi
		tmux set -g @catppuccin_flavor "$flavor"

		# Force-load the flavor theme (override -ogq vars)
		local tmp_theme="/tmp/catppuccin_tmux_reload.conf"
		{
			# Unset all catppuccin/theme vars so -ogq can re-set them
			tmux show -g 2>/dev/null | grep -E "^@(thm_|catppuccin_|_ctp_)" | cut -d' ' -f1 | while read -r var; do
				echo "set -gu $var"
			done
			sed 's/set -ogq/set -gq/g' "$plugin_dir/themes/catppuccin_${flavor}_tmux.conf"
		} >"$tmp_theme"
		tmux source "$tmp_theme"

		# Re-run the full plugin entry point (vars are now unset so -ogq works fresh)
		tmux run-shell "$plugin_dir/catppuccin.tmux"

		# Also re-source user tmux.conf to reapply custom status format
		tmux source-file "$HOME/.config/tmux/tmux.conf" 2>/dev/null || true

		# Update popup/menu styling
		if [[ "$mode" == "light" ]]; then
			tmux set -g popup-style "bg=#eff1f5,fg=#4c4f69"
			tmux set -g popup-border-style "fg=#9ca0b0,bg=#eff1f5"
			tmux set -g menu-style "bg=#eff1f5,fg=#4c4f69"
			tmux set -g menu-border-style "fg=#8839ef,bg=#eff1f5"
			tmux set -g menu-selected-style "bg=#ccd0da,fg=#4c4f69"
		else
			tmux set -g popup-style "bg=#1e1e2e,fg=#cdd6f4"
			tmux set -g popup-border-style "fg=#6c7086,bg=#1e1e2e"
			tmux set -g menu-style "bg=#1e1e2e,fg=#cdd6f4"
			tmux set -g menu-border-style "fg=#cba6f7,bg=#1e1e2e"
			tmux set -g menu-selected-style "bg=#585b70,fg=#cdd6f4"
		fi

		rm -f "$tmp_theme"
	fi
}

switch_neovim() {
	local mode="$1"
	local scheme="catppuccin-mocha"
	[[ "$mode" == "light" ]] && scheme="catppuccin-latte"

	# Write state file for nvim startup
	echo "$scheme" >"$HOME/.config/nvim/colorscheme" 2>/dev/null || true

	# Live-reload the editor and Markdown reader (NVIM_APPNAME sets the socket basename).
	local socks
	socks=$(find "${TMPDIR:-/tmp}" -type s \( -path '*/nvim*/nvim.*' -o -path '*/nvim*/nvim-mdview.*' \) 2>/dev/null || true)
	for sock in $socks; do
		nvim --server "$sock" --remote-send "<Cmd>colorscheme $scheme<CR>" 2>/dev/null || true
	done
}

switch_bat() {
	local mode="$1"
	local conf="$(resolve "$CFG/bat/config")"
	if [[ "$mode" == "light" ]]; then
		/usr/bin/sed -i '' 's/--theme="Catppuccin Mocha"/--theme="Catppuccin Latte"/' "$conf"
	else
		/usr/bin/sed -i '' 's/--theme="Catppuccin Latte"/--theme="Catppuccin Mocha"/' "$conf"
	fi
}

switch_delta() {
	local mode="$1"
	local conf="$(resolve "$HOME/.gitconfig")"
	if [[ "$mode" == "light" ]]; then
		/usr/bin/sed -i '' 's/features = catppuccin-mocha/features = catppuccin-latte/' "$conf"
	else
		/usr/bin/sed -i '' 's/features = catppuccin-latte/features = catppuccin-mocha/' "$conf"
	fi
}

switch_starship() {
	local mode="$1"
	local conf="$(resolve "$CFG/starship.toml")"
	if [[ "$mode" == "light" ]]; then
		/usr/bin/sed -i '' 's/palette = "catppuccin_mocha"/palette = "catppuccin_latte"/' "$conf"
	else
		/usr/bin/sed -i '' 's/palette = "catppuccin_latte"/palette = "catppuccin_mocha"/' "$conf"
	fi
}

switch_lazygit() {
	local mode="$1"
	local conf="$(resolve "$CFG/lazygit/config.yml")"
	if [[ "$mode" == "light" ]]; then
		# Mocha -> Latte colors
		/usr/bin/sed -i '' \
			-e 's/#cba6f7/#8839ef/g' \
			-e 's/#a6adc8/#9ca0b0/g' \
			-e 's/#89b4fa/#1e66f5/g' \
			-e 's/#45475a/#bcc0cc/g' \
			-e 's/#f38ba8/#d20f39/g' \
			-e 's/#cdd6f4/#4c4f69/g' \
			-e 's/#f9e2af/#df8e1d/g' \
			-e 's/#b4befe/#7287fd/g' \
			-e '/^[[:space:]]*selectedLineBgColor:/{n;s/"#[[:xdigit:]]*"/"#bbc3e9"/;}' \
			-e '/^[[:space:]]*inactiveViewSelectedLineBgColor:/{n;s/"#[[:xdigit:]]*"/"#d8c9eb"/;}' \
			"$conf"
	else
		# Latte -> Mocha colors
		/usr/bin/sed -i '' \
			-e 's/#8839ef/#cba6f7/g' \
			-e 's/#9ca0b0/#a6adc8/g' \
			-e 's/#1e66f5/#89b4fa/g' \
			-e 's/#bcc0cc/#45475a/g' \
			-e 's/#d20f39/#f38ba8/g' \
			-e 's/#4c4f69/#cdd6f4/g' \
			-e 's/#df8e1d/#f9e2af/g' \
			-e 's/#7287fd/#b4befe/g' \
			-e '/^[[:space:]]*selectedLineBgColor:/{n;s/"#[[:xdigit:]]*"/"#505279"/;}' \
			-e '/^[[:space:]]*inactiveViewSelectedLineBgColor:/{n;s/"#[[:xdigit:]]*"/"#524565"/;}' \
			"$conf"
	fi
}

switch_yazi() {
	local mode="$1"
	local conf="$(resolve "$CFG/yazi/theme.toml")"
	# Use stored full theme files instead of fragile sed replacements
	if [[ "$mode" == "light" ]]; then
		cp "$SCRIPT_DIR/yazi-latte.toml" "$conf"
	else
		cp "$SCRIPT_DIR/yazi-mocha.toml" "$conf"
	fi
}

switch_btop() {
	local mode="$1"
	local conf="$(resolve "$CFG/btop/btop.conf")"
	if [[ "$mode" == "light" ]]; then
		/usr/bin/sed -i '' 's/catppuccin_mocha/catppuccin_latte/g' "$conf"
	else
		/usr/bin/sed -i '' 's/catppuccin_latte/catppuccin_mocha/g' "$conf"
	fi
}

switch_spotify_player() {
	local mode="$1"
	local conf="$(resolve "$CFG/spotify-player/app.toml")"
	if [[ "$mode" == "light" ]]; then
		/usr/bin/sed -i '' 's/theme = "Catppuccin-mocha"/theme = "Catppuccin-latte"/' "$conf"
	else
		/usr/bin/sed -i '' 's/theme = "Catppuccin-latte"/theme = "Catppuccin-mocha"/' "$conf"
	fi
}

switch_vim() {
	local mode="$1"
	local conf="$(resolve "$CFG/vim/vimrc")"
	if [[ "$mode" == "light" ]]; then
		/usr/bin/sed -i '' 's/catppuccin_mocha/catppuccin_latte/g' "$conf"
	else
		/usr/bin/sed -i '' 's/catppuccin_latte/catppuccin_mocha/g' "$conf"
	fi
}

switch_superfile() {
	local mode="$1"
	local conf="$(resolve "$CFG/superfile/config.toml")"
	[[ -f "$conf" ]] || return 0
	if [[ "$mode" == "light" ]]; then
		/usr/bin/sed -i '' "s/theme = 'catppuccin-mocha-mauve'/theme = 'catppuccin-latte'/" "$conf"
	else
		/usr/bin/sed -i '' "s/theme = 'catppuccin-latte'/theme = 'catppuccin-mocha-mauve'/" "$conf"
	fi
}

switch_glow() {
	local mode="$1" flavor=mocha conf style
	conf="$(resolve "$CFG/glow/glow.yml")"
	[[ "$mode" == "light" ]] && flavor=latte
	# Glow's renderer needs an absolute path, even though its validator expands ~.
	style="$CFG/glow/catppuccin-$flavor.json"
	style="${style//&/\\&}"
	style="${style//|/\\|}"
	/usr/bin/sed -i '' "s|^style: .*|style: \"$style\"|" "$conf"
}

switch_eza() {
	local mode="$1" flavor=mocha tmp conf
	[[ "$mode" == "light" ]] && flavor=latte
	conf="$(resolve "$CFG/eza/theme.yml")"
	tmp="$(mktemp "$conf.XXXXXX")" || return 1
	if ! cat "$SCRIPT_DIR/eza-$flavor.yml" "$SCRIPT_DIR/eza-filename-icons.yml" >"$tmp" ||
		! chmod 644 "$tmp" || ! mv -f "$tmp" "$conf"; then
		rm -f "$tmp"
		return 1
	fi
}

switch_vivid_cache() {
	local mode="$1"
	command -v vivid >/dev/null 2>&1 || return 0
	vivid_cache_regenerate "$mode"
}

switch_omniwm() {
	local mode="$1" background="${OMNIWM_BACKGROUND_DARK:-}"
	if [[ "$mode" == "light" ]]; then
		background="${OMNIWM_BACKGROUND_LIGHT:-}"
	fi
	require_cmd python3
	python3 "$SCRIPT_DIR/omniwm.py" "$mode" "$CFG/omniwm" --wallpaper-background "$background"
}

switch_sketchybar() {
	local mode="$1"
	local colors="$(resolve "$CFG/sketchybar/colors.sh")"

	# Swap the palette section in colors.sh
	# BG0=mantle (opaque for BAR_COLOR, alpha for item bg), BG1=base, BG2=surface
	if [[ "$mode" == "light" ]]; then
		/usr/bin/sed -i '' \
			-e 's/0xff181926/0xffdce0e8/g' \
			-e 's/0xffcad3f5/0xff4c4f69/g' \
			-e 's/0xffed8796/0xffd20f39/g' \
			-e 's/0xffa6da95/0xff40a02b/g' \
			-e 's/0xff8aadf4/0xff1e66f5/g' \
			-e 's/0xffeed49f/0xffdf8e1d/g' \
			-e 's/0xfff5a97f/0xfffe640b/g' \
			-e 's/0xffc6a0f6/0xff8839ef/g' \
			-e 's/0xff939ab7/0xff9ca0b0/g' \
			-e 's/0xff94e2d5/0xff179299/g' \
			-e 's/^export MAUVE=0xff957AB5/export MAUVE=0xff8839ef/' \
			-e 's/^export MAUVE2=0xff8C6AB5/export MAUVE2=0xff7c5cbf/' \
			-e 's/^export BAR_COLOR=0xff181825/export BAR_COLOR=0xffe6e9ef/' \
			-e 's/^export BG0=0x80181825/export BG0=0x80e6e9ef/' \
			-e 's/^export BG1=0x801e1e2e/export BG1=0x80eff1f5/' \
			-e 's/0x80494d64/0x809ca0b0/g' \
			"$colors"
	else
		/usr/bin/sed -i '' \
			-e 's/0xffdce0e8/0xff181926/g' \
			-e 's/0xff4c4f69/0xffcad3f5/g' \
			-e 's/0xffd20f39/0xffed8796/g' \
			-e 's/0xff40a02b/0xffa6da95/g' \
			-e 's/0xff1e66f5/0xff8aadf4/g' \
			-e 's/0xffdf8e1d/0xffeed49f/g' \
			-e 's/0xfffe640b/0xfff5a97f/g' \
			-e 's/0xff9ca0b0/0xff939ab7/g' \
			-e 's/0xff179299/0xff94e2d5/g' \
			-e 's/^export MAUVE=0xff8839ef/export MAUVE=0xff957AB5/' \
			-e 's/^export MAUVE2=0xff7c5cbf/export MAUVE2=0xff8C6AB5/' \
			-e 's/^export BAR_COLOR=0xffe6e9ef/export BAR_COLOR=0xff181825/' \
			-e 's/^export BG0=0x80e6e9ef/export BG0=0x80181825/' \
			-e 's/^export BG1=0x80eff1f5/export BG1=0x801e1e2e/' \
			-e 's/0xff8839ef/0xffc6a0f6/g' \
			-e 's/0x80eff1f5/0x801e1e2e/g' \
			-e 's/0x80e6e9ef/0x80181825/g' \
			-e 's/0x809ca0b0/0x80494d64/g' \
			"$colors"
	fi

	# Load the entire bar configuration with the updated palette.
	if command -v sketchybar &>/dev/null && pgrep -x sketchybar >/dev/null; then
		sketchybar --reload
	fi
}

switch_borders() {
	local mode="$1"
	local conf="$(resolve "$CFG/borders/bordersrc")"
	if [[ "$mode" == "light" ]]; then
		/usr/bin/sed -i '' 's/active_color=0xFF000000/active_color=0xFF1e66f5/; s/inactive_color=0xFF000000/inactive_color=0xFF9ca0b0/' "$conf"
	else
		/usr/bin/sed -i '' 's/active_color=0xFF1e66f5/active_color=0xFF000000/' "$conf"
		/usr/bin/sed -i '' 's/inactive_color=0xFF9ca0b0/inactive_color=0xFF000000/' "$conf"
	fi
	# Restart borders
	if pgrep -q borders 2>/dev/null; then
		pkill borders 2>/dev/null
		(sleep 0.3 && "$conf") &>/dev/null &
		disown
	fi
}

# --- Main ---
switch_configured() {
	local switcher="$1" config="$2" mode="$3"
	if [[ ! -f "$config" ]]; then
		log_warn "Skipping ${switcher#switch_}: config not found: $config"
		return 0
	fi
	"$switcher" "$mode"
}

main() {
	require_cmd gum
	local target="${1:-toggle}"

	if [[ "$target" == "toggle" ]]; then
		local current
		current="$(get_current_mode)"
		if [[ "$current" == "dark" ]]; then
			target="light"
		else
			target="dark"
		fi
	fi

	if [[ "$target" != "dark" && "$target" != "light" ]]; then
		echo "Usage: set-theme.sh [dark|light|toggle]"
		exit 1
	fi

	log_info "Switching to $target mode" "flavor=$([ "$target" == "dark" ] && echo "Catppuccin Mocha" || echo "Catppuccin Latte")"

	# Switch everything
	switch_macos "$target"
	switch_wallpaper "$target"
	switch_configured switch_omniwm "$CFG/omniwm/settings.luau" "$target"
	switch_configured switch_tmux "$CFG/tmux/tmux.conf" "$target"
	switch_neovim "$target"
	switch_configured switch_bat "$CFG/bat/config" "$target"
	switch_configured switch_delta "$HOME/.gitconfig" "$target"
	switch_configured switch_starship "$CFG/starship.toml" "$target"
	switch_configured switch_lazygit "$CFG/lazygit/config.yml" "$target"
	switch_configured switch_yazi "$CFG/yazi/theme.toml" "$target"
	switch_configured switch_btop "$CFG/btop/btop.conf" "$target"
	switch_configured switch_spotify_player "$CFG/spotify-player/app.toml" "$target"
	switch_configured switch_vim "$CFG/vim/vimrc" "$target"
	switch_configured switch_superfile "$CFG/superfile/config.toml" "$target"
	switch_configured switch_glow "$CFG/glow/glow.yml" "$target"
	switch_configured switch_eza "$CFG/eza/theme.yml" "$target"
	switch_vivid_cache "$target"
	switch_configured switch_sketchybar "$CFG/sketchybar/colors.sh" "$target"
	switch_configured switch_borders "$CFG/borders/bordersrc" "$target"

	# Publish only after the configured switchers succeed. A failure must not
	# tell shell hooks that a theme change completed when it did not.
	set_state "$target"

	log_info "Done! Theme set to $target."
}

main "$@"
