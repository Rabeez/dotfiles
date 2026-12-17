#!/bin/bash
# Invoked in a new Rex or tmux terminal, never through a shell string.
# Keep Git's real progress/authentication UI, then replace this helper with the
# user's interactive shell. Do not delete a partially cloned directory.
set -u

if [[ $# -lt 2 || $# -gt 3 || -z "$1" || "$2" != /* ]]; then
    printf 'Usage: clone-project.sh REPOSITORY_URL ABSOLUTE_DESTINATION [shallow|full]\n' >&2
    exit 2
fi
url="$1"
destination="$2"
case "${3-full}" in
    shallow) set -- --depth=1 ;;
    full) set -- ;;
    *) printf 'Clone depth must be shallow or full.\n' >&2; exit 2 ;;
esac
parent="${destination%/*}"
[[ -n "$parent" ]] || parent=/

status() {
    [[ -n "${REX_BLOCK:-}" ]] || return 0
    local encoded
    encoded="$(printf '%s' "$2" | base64 | tr -d '\r\n')"
    printf '\033]7501;state=%s:id=rex-clone:app=git:msg=%s\033\134' "$1" "$encoded"
}

cancelled=false
trap 'cancelled=true' INT
status working 'Cloning repository'
printf 'Cloning into %s\n\n' "$destination"
git clone --progress "$@" -- "$url" "$destination"
code=$?
trap - INT

if [[ "$cancelled" == true || "$code" -eq 130 || "$code" -eq 143 ]]; then
    status idle 'Clone cancelled'
    printf '\nClone cancelled. Any partial directory has been kept: %s\n' "$destination" >&2
    cd -- "$parent" || exit 1
elif [[ "$code" -ne 0 ]]; then
    status error "Clone failed (exit $code)"
    printf '\nClone failed (exit %s). Review the output above.\n' "$code" >&2
    printf 'Any partial directory has been kept: %s\n' "$destination" >&2
    cd -- "$parent" || exit 1
elif ! cd -- "$destination"; then
    status error 'Clone finished, but the repository directory is unavailable'
    printf '\nCould not enter the cloned repository: %s\n' "$destination" >&2
    cd -- "$parent" || exit 1
else
    status "done" 'Repository cloned'
    printf '\nClone complete. Opening your shell in %s\n' "$PWD"
    if command -v zoxide >/dev/null 2>&1; then
        zoxide add "$PWD" || printf 'Warning: could not register the project with zoxide.\n' >&2
    fi
fi

shell="${SHELL:-/bin/zsh}"
[[ -x "$shell" ]] || shell=/bin/bash
exec "$shell" -i
