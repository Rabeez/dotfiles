# Shared command line for the local snapshot backends.
backup_parse_mode() {
	APPLY=false
	case "$#:${1-}" in
	0:|1:--preview|1:--dry-run) ;;
	1:--apply) APPLY=true ;;
	1:-h|1:--help) printf 'Usage: %s [--preview | --apply]\n' "${0##*/}"; exit 0 ;;
	*) printf 'Usage: %s [--preview | --apply]\n' "${0##*/}" >&2; exit 2 ;;
	esac
}
