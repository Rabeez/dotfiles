#!/usr/bin/env bash
set -euo pipefail

skill_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
skill_name="$(basename "$skill_root")"

targets=(
	"$HOME/.agents/skills/$skill_name"
	"$HOME/.config/opencode/skills/$skill_name"
)

for target in "${targets[@]}"; do
	mkdir -p "$(dirname "$target")"
	if [[ -L "$target" ]] && [[ "$(cd "$target" && pwd -P)" == "$skill_root" ]]; then
		printf 'already linked %s -> %s\n' "$target" "$skill_root"
		continue
	fi
	if [[ -e "$target" || -L "$target" ]]; then
		printf 'refusing to replace existing target: %s\n' "$target" >&2
		exit 1
	fi
	ln -s "$skill_root" "$target"
	printf 'linked %s -> %s\n' "$target" "$skill_root"
done
