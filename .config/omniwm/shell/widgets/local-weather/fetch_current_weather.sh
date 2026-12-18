#!/usr/bin/env sh
set -eu

PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
export PATH
location=$(CoreLocationCLI --format '%latitude|%longitude|%locality|%country')
IFS='|' read -r lat lon city country <<EOF
$location
EOF
if ! /usr/bin/jq -en --arg lat "$lat" --arg lon "$lon" '
    ($lat | tonumber | . >= -90 and . <= 90) and ($lon | tonumber | . >= -180 and . <= 180)
' >/dev/null; then
    printf 'Could not get valid weather coordinates.\n' >&2
    exit 1
fi

forecast=$(/usr/bin/curl -fsS --max-time 10 \
    "https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m,relative_humidity_2m&hourly=precipitation_probability&forecast_days=2&timezone=auto&temperature_unit=celsius&wind_speed_unit=kmh")
/usr/bin/jq -ce --arg city "$city" --arg country "$country" '
    .current as $c |
    ($c.weather_code | tostring) as $code |
    ($c.is_day == 1) as $day |

    {
        "0":  ["Clear sky",           (if $day then "\udb81\udd99" else "\udb81\udd94" end)],
        "1":  ["Mainly clear",        (if $day then "\udb81\udd99" else "\udb81\udd94" end)],
        # U+F0595 md-weather_partly_cloudy / U+F0F31 md-weather_night_partly_cloudy
        "2":  ["Partly cloudy",       (if $day then "\udb81\udd95" else "\udb83\udf31" end)],
        "3":  ["Overcast",            "\udb81\udd90"],
        "45": ["Fog",                 "\udb81\udd91"],
        "48": ["Freezing fog",        "\udb81\udd91"],
        "51": ["Light drizzle",       "\udb81\udd97"],
        "53": ["Drizzle",             "\udb81\udd97"],
        "55": ["Heavy drizzle",       "\udb81\udd97"],
        "56": ["Freezing drizzle",    "\udb81\ude7f"],
        "57": ["Freezing drizzle",    "\udb81\ude7f"],
        "61": ["Light rain",          "\udb81\udd97"],
        "63": ["Rain",                "\udb81\udd97"],
        "65": ["Heavy rain",          "\udb81\udd96"],
        "66": ["Freezing rain",       "\udb81\ude7f"],
        "67": ["Heavy freezing rain", "\udb81\ude7f"],
        "71": ["Light snow",          "\udb81\udd98"],
        "73": ["Snow",                "\udb81\udd98"],
        "75": ["Heavy snow",          "\udb81\udd98"],
        "77": ["Snow grains",         "\udb81\udd98"],
        "80": ["Light showers",       "\udb81\udd97"],
        "81": ["Rain showers",        "\udb81\udd97"],
        "82": ["Heavy showers",       "\udb81\udd96"],
        "85": ["Snow showers",        "\udb81\udd98"],
        "86": ["Heavy snow showers",  "\udb81\udd98"],
        "95": ["Thunderstorm",        "\udb81\udd93"],
        "96": ["Thunderstorm, hail",  "\udb81\ude7e"],
        "99": ["Thunderstorm, hail",  "\udb81\ude7e"]
    } as $conditions |

    ($conditions[$code] // ["Unknown", ""]) as $condition |

    ([.hourly.time[] | . > $c.time] | index(true)) as $hour |

    {
        city: $city,
        country: $country,
        temperature: ($c.temperature_2m | round),
        feels_like: ($c.apparent_temperature | round),
        precipitation_chance: (
            if $hour == null then null
            else .hourly.precipitation_probability[$hour]
            end
        ),
        wind_speed: ($c.wind_speed_10m | round),
        humidity: $c.relative_humidity_2m,
        condition: $condition[0],
        icon: $condition[1]
    }
' <<EOF
$forecast
EOF
