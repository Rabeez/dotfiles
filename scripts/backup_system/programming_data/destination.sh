# The machine-local destination is plain text, not shell code.
programming_destination() {
	local dest="${DOTFILES_B2_DEST-}"
	if [[ ! ${DOTFILES_B2_DEST+x} && -r "$SCRIPT_DIR/destination.local" ]]; then
		IFS= read -r dest <"$SCRIPT_DIR/destination.local" || true
	fi
	local scoped='^backblaze-main:[a-zA-Z0-9][a-zA-Z0-9-]*/[^/[:cntrl:]]+(/[^/[:cntrl:]]+)*$'
	if [[ "$dest" =~ $scoped && "/${dest#*:}/" != */../* && "/${dest#*:}/" != */./* ]]; then
		printf '%s\n' "$dest"
	else
		log_error 'Set DOTFILES_B2_DEST=backblaze-main:bucket/dedicated-prefix or add it to destination.local.'
		return 2
	fi
}
