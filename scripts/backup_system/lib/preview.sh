# Shared presentation for local backup and restore previews.
preview_has_gum() { [[ -t 1 ]] && command -v gum >/dev/null; }

preview_heading() {
	if preview_has_gum; then
		gum style --bold -- "$1"
	else
		printf '%s\n' "$1"
	fi
}

preview_bullets() {
	printf '  • %s\n' "$@"
}

preview_footer() {
	local summary="$1" apply_command="$2"
	printf '\n'
	if preview_has_gum; then
		gum style --border rounded --border-foreground 214 --padding '0 1' \
			-- "No changes made. $summary" "To apply: $apply_command"
	else
		printf 'No changes made. %s\nTo apply: %s\n' "$summary" "$apply_command"
	fi
}
