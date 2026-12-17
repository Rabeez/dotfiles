#!/usr/bin/env sh
# Prompt inside the popup; run Git in the new session's pane, not the popup.
set -u

fail() {
    printf '%s\n' "$*" >&2
    exit 1
}

client=${1:?Expected a tmux client}
export PATH="${HOMEBREW_PREFIX:-/opt/homebrew}/bin:/usr/local/bin:$PATH"
command -v gum >/dev/null 2>&1 || fail 'Install gum to use the clone picker.'

choice=$(gum choose --header 'Clone depth' 'Shallow (latest commit only)' 'Full (complete history)') || exit 0
case "$choice" in
    Shallow*) mode=shallow ;;
    Full*) mode=full ;;
    *) exit 0 ;;
esac
url=$(gum input --header 'Repository URL' --placeholder 'https://github.com/user/repo.git') || exit 0
# Trim pasted whitespace, without interpreting the URL as shell code.
url=${url#"${url%%[![:space:]]*}"}
url=${url%"${url##*[![:space:]]}"}
case "$url" in
    '') exit 0 ;;
    *[[:space:]]*) fail 'Enter a clone URL without spaces.' ;;
esac
name=$url
while [ "${name%/}" != "$name" ]; do name=${name%/}; done
name=${name##*/}
name=${name%.git}
case "$name" in
    ''|.|..|*[!a-zA-Z0-9_.-]*) fail 'Could not derive a safe directory name from that URL.' ;;
esac

probe=$HOME/Programming/Probe
destination=$probe/$name
[ ! -e "$destination" ] && [ ! -L "$destination" ] || fail "$name already exists in Probe."
mkdir -p "$probe" || fail "Could not create $probe."
helper=$(dirname -- "$0")/../../../.config/rex/clone-project.sh
[ -r "$helper" ] || fail "Clone helper not found: $helper"

# tmux normalizes dots in session names. Use the returned ID to switch exactly.
base=$(printf '%s' "$name" | tr . _)
session=$base
suffix=1
while tmux has-session -t "=$session" 2>/dev/null; do
    session=${base}_$suffix
    suffix=$((suffix + 1))
done
id=$(tmux new-session -dP -F '#{session_id}' -s "$session" -c "$probe" -- \
    /bin/bash "$helper" "$url" "$destination" "$mode") || exit 1
tmux switch-client -c "$client" -t "$id"
