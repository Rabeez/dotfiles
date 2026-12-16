#!/usr/bin/env sh
set -eu

# The native popout and this CLI read the same manifest. The long string keeps
# the editable payload JSON, without evaluating Luau from the shell.
if [ "${1:-}" = --manifest ] && [ "$#" -eq 1 ]; then
    directory=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
    entries=$(awk 'NR == 1 { next } $0 == "]==]" { exit } { print }' "$directory/locations.luau" |
        /usr/bin/jq -c 'if type == "array" then .[] else error("expected a location array") end')
    readings=$(
        while IFS= read -r entry; do
            [ -n "$entry" ] || continue
            city=$(printf '%s\n' "$entry" | /usr/bin/jq -er '.city | strings | select(length > 0)')
            country=$(printf '%s\n' "$entry" | /usr/bin/jq -er '.country | strings | select(length > 0)')
            if ! /bin/sh "$directory/fetch_global_time.sh" --entry "$city" "$country"; then
                printf 'Could not resolve %s, %s\n' "$city" "$country" >&2
            fi
        done <<EOF
$entries
EOF
    )
    printf '%s\n' "$readings" | /usr/bin/jq -cs 'sort_by(.utc_offset | (if startswith("-") then -1 else 1 end) * ((.[1:3] | tonumber) * 60 + (.[4:6] | tonumber)))'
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
    if [ ! -s "$file" ]; then
        results=$(/usr/bin/curl -fsSG --max-time 3 'https://geocoding-api.open-meteo.com/v1/search' \
            --data-urlencode "name=$city" --data-urlencode 'count=100' --data-urlencode 'language=en')
        metadata=$(printf '%s\n' "$results" | /usr/bin/jq -ce --arg country "$country" '
            first(.results[]? | select(.timezone and
                ($country == "" or ((.country // "") | ascii_downcase) == ($country | ascii_downcase) or
                    ((.country_code // "") | ascii_downcase) == ($country | ascii_downcase))))
            | {city: .name, region: (.admin1 // ""), country: .country, tz: .timezone}
        ')
        tmp=$(mktemp "$cache/time.XXXXXX")
        trap 'rm -f "$tmp"' 0
        printf '%s\n' "$metadata" >"$tmp"
        mv -f "$tmp" "$file"
    fi
    /bin/cat "$file"
}

metadata=$(resolve)
tz=$(printf '%s\n' "$metadata" | /usr/bin/jq -er '.tz')
region=$(printf '%s\n' "$metadata" | /usr/bin/jq -er '.region // ""')
[ -n "$country" ] || country=$(printf '%s\n' "$metadata" | /usr/bin/jq -er '.country')

case "$tz" in
    /*|*..*|*[!A-Za-z0-9_+/-]*) exit 1 ;;
esac
[ -f "/usr/share/zoneinfo/$tz" ] || { printf 'Unknown time zone: %s\n' "$tz" >&2; exit 1; }
time=$(TZ="$tz" /bin/date '+%H %M %z')
read -r hour minute offset <<EOF
$time
EOF
sign_hours=${offset%??}
minutes=${offset#???}
/usr/bin/jq -cn --arg city "$city" --arg region "$region" --arg country "$country" \
    --arg tz "$tz" --arg hour "$hour" --arg minute "$minute" --arg offset "$sign_hours:$minutes" \
    '{city:$city, region:$region, country:$country, tz:$tz, hour:($hour|tonumber), min:($minute|tonumber), utc_offset:$offset}'
