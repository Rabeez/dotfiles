#!/usr/bin/env bash
# lib/vivid_cache.sh — regenerate the vivid LS_COLORS cache and patch in
# extra basenames (AI agent manifests, planning docs, etc.) that reuse the
# same styling vivid gives to README.md.
#
# Public API:
#   vivid_cache_path         → prints the cache file path
#   vivid_cache_regenerate <mode>
#     mode = dark|light. Runs `vivid generate` for the matching Catppuccin
#     flavor into the cache and appends AI-agent basename aliases that
#     mirror the *README.md= entry.
#   vivid_cache_ensure <mode>
#     Same as regenerate, but only if the cache is missing. Used at shell
#     startup.
#
# Aliased basenames (added on top of vivid's built-ins):
#   AGENTS.md, CLAUDE.md, CURSOR.md, COPILOT.md, GEMINI.md, WINDSURF.md,
#   OPENCODE.md, AGENT.md, .cursorrules, .clinerules
#
# vivid's own filetypes.yml already covers README*, CHANGELOG.md,
# INSTALL.md, CONTRIBUTING.md, CODE_OF_CONDUCT.md, CONTRIBUTORS.md, CHANGES.md.

# Extra basenames to receive the same LS_COLORS styling as README.md.
# Keep in sync with ~/.config/eza/theme.yml (icon overrides).
VIVID_CACHE_README_ALIASES=(
	AGENTS.md
	AGENT.md
	CLAUDE.md
	CURSOR.md
	COPILOT.md
	GEMINI.md
	WINDSURF.md
	OPENCODE.md
	.cursorrules
	.clinerules
)

vivid_cache_path() {
	printf '%s\n' "$HOME/.cache/vivid-ls-colors"
}

_vivid_cache_flavor() {
	# Map dark|light → Catppuccin flavor.
	case "$1" in
	light) printf 'catppuccin-latte\n' ;;
	*) printf 'catppuccin-mocha\n' ;;
	esac
}

_vivid_cache_patch_readme_aliases() {
	# Append `:*<alias>=<readme_color>` for each alias to the cache file,
	# reusing whatever escape sequence vivid emitted for *README.md=.
	# Silently no-op if the README rule isn't found (e.g. vivid changed
	# its filetypes.yml upstream).
	local cache="$1"
	[[ -f "$cache" ]] || return 0

	local readme_color
	readme_color="$(
		tr ':' '\n' <"$cache" | awk -F= '/^\*README\.md=/ { print $2; exit }'
	)"
	[[ -z "$readme_color" ]] && return 0

	# vivid emits a single line with `:`-separated entries and no trailing
	# newline. Append our aliases in the same shape.
	local alias
	for alias in "${VIVID_CACHE_README_ALIASES[@]}"; do
		printf ':*%s=%s' "$alias" "$readme_color" >>"$cache"
	done
}

vivid_cache_regenerate() {
	local mode="${1:-dark}"
	local cache
	cache="$(vivid_cache_path)"

	command -v vivid >/dev/null 2>&1 || return 0

	mkdir -p "$(dirname "$cache")"
	local tmp
	tmp="$(mktemp "${cache}.XXXXXX")" || return 1
	if ! vivid generate "$(_vivid_cache_flavor "$mode")" >"$tmp"; then
		rm -f "$tmp"
		return 1
	fi
	_vivid_cache_patch_readme_aliases "$tmp"
	mv "$tmp" "$cache"
}

vivid_cache_ensure() {
	local mode="${1:-dark}"
	local cache
	cache="$(vivid_cache_path)"
	# Existing pre-upgrade caches also need the agent-manifest aliases.
	if [[ -f "$cache" ]] && grep -qF '*AGENTS.md=' "$cache"; then
		return 0
	fi
	vivid_cache_regenerate "$mode"
}
