#!/usr/bin/env sh
set -eu

# The native popout and this CLI read the same manifest. The long string keeps
# the editable payload JSON, without evaluating Luau from the shell.
if [ "${1:-}" = --manifest ] && [ "$#" -eq 1 ]; then
    directory=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
    entries=$(awk 'NR == 1 { next } $0 == "]==]" { exit } { print }' "$directory/locations.luau" |
        /usr/bin/jq -c 'if type == "array" then .[] else error("expected a location array") end')
    output=$(mktemp -d "${TMPDIR:-/tmp}/worldclock.XXXXXX")
    trap 'rm -rf "$output"' 0
    trap 'wait; exit 1' HUP INT TERM
    batch_size=10
    count=0
    while IFS= read -r entry; do
        [ -n "$entry" ] || continue
        city=$(printf '%s\n' "$entry" | /usr/bin/jq -er '.city | strings | select(length > 0)')
        country=$(printf '%s\n' "$entry" | /usr/bin/jq -er '.country | strings | select(length > 0)')
        count=$((count + 1))
        # Separate output files keep concurrent JSON writes from interleaving.
        (
            if ! /bin/sh "$directory/fetch_global_time.sh" --entry "$city" "$country"; then
                printf 'Could not resolve %s, %s\n' "$city" "$country" >&2
            fi
        ) </dev/null >"$output/$count.json" &
        if [ "$((count % batch_size))" -eq 0 ]; then
            wait
        fi
    done <<EOF
$entries
EOF
    wait
    i=1
    while [ "$i" -le "$count" ]; do
        /bin/cat "$output/$i.json"
        i=$((i + 1))
    done | /usr/bin/jq -cs 'sort_by(.utc_offset | (if startswith("-") then -1 else 1 end) * ((.[1:3] | tonumber) * 60 + (.[4:6] | tonumber)))'
    exit 0
fi

if [ "${1:-}" = --entry ] && [ "$#" -eq 3 ]; then
    city=$2
    country=$3
else
    if [ "$#" -eq 0 ]; then
        printf 'Usage: %s City[, Country] | --manifest | --entry City Country\n' "$0" >&2
        exit 2
    fi
    query=$*
    city=${query%%,*}
    country=
    if [ "$city" != "$query" ]; then
        country=${query#*,}
        country=${country#"${country%%[![:space:]]*}"}
    fi
fi

resolve() {
    cache="${XDG_CACHE_HOME:-$HOME/.cache}/worldclock"
    mkdir -p "$cache"
    digest=$(printf '%s\n' "$city" "$country" | /usr/bin/shasum)
    file="$cache/${digest%% *}.json"
    # Retry transient timeouts once; the other lookups don't have to retry.
    if results=$(/usr/bin/curl -fsSG --compressed --connect-timeout 3 --max-time 5 --retry 1 --retry-max-time 6 \
            'https://geocoding-api.open-meteo.com/v1/search' \
            --data-urlencode "name=$city" --data-urlencode 'count=100' --data-urlencode 'language=en') &&
        metadata=$(printf '%s\n' "$results" | /usr/bin/jq -ce --arg country "$country" '
            first(.results[]? | select(.timezone and
                ($country == "" or ((.country // "") | ascii_downcase) == ($country | ascii_downcase) or
                    ((.country_code // "") | ascii_downcase) == ($country | ascii_downcase))))
            | {city: .name, region: (.admin1 // ""), country: .country, tz: .timezone}
        ') && valid_timezone "$metadata"; then
        if ! (tmp=$(mktemp "$cache/time.XXXXXX") &&
            trap 'rm -f "$tmp"' 0 &&
            printf '%s\n' "$metadata" >"$tmp" && mv -f "$tmp" "$file"); then
            printf 'Could not cache the time zone for %s, %s\n' "$city" "$country" >&2
        fi
        printf '%s\n' "$metadata"
    elif [ -s "$file" ] && metadata=$(/bin/cat "$file") && valid_timezone "$metadata"; then
        printf '%s\n' "$metadata" | /usr/bin/jq -c '.cached = true'
    else
        return 1
    fi
}

valid_timezone() {
    zone=$(printf '%s\n' "$1" | /usr/bin/jq -er '.tz | strings | select(length > 0)') || return 1
    case "$zone" in
        /*|*..*|*[!A-Za-z0-9_+/-]*) return 1 ;;
    esac
    [ -f "/usr/share/zoneinfo/$zone" ]
}

metadata=$(resolve)
tz=$(printf '%s\n' "$metadata" | /usr/bin/jq -er '.tz')
region=$(printf '%s\n' "$metadata" | /usr/bin/jq -er '.region // ""')
[ -n "$country" ] || country=$(printf '%s\n' "$metadata" | /usr/bin/jq -er '.country')

time=$(TZ="$tz" /bin/date '+%H %M %z')
read -r hour minute offset <<EOF
$time
EOF
sign_hours=${offset%??}
minutes=${offset#???}
/usr/bin/jq -cn --arg city "$city" --arg region "$region" --arg country "$country" \
    --arg tz "$tz" --arg hour "$hour" --arg minute "$minute" --arg offset "$sign_hours:$minutes" \
    --argjson cached "$(printf '%s\n' "$metadata" | /usr/bin/jq -c '.cached == true')" \
    '{city:$city, region:$region, country:$country, tz:$tz, hour:($hour|tonumber), min:($minute|tonumber), utc_offset:$offset, cached:$cached}'
