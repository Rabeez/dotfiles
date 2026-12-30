"""Fetch one Open-Meteo snapshot for the Weather bar, tooltip, and popup."""

import argparse
import json
import math
import subprocess
import tempfile
import time
from datetime import datetime
from pathlib import Path
from urllib.parse import urlencode

CACHE = Path.home() / "Library/Caches/local-omniwm/weather-forecast.json"
LOCATION = CACHE.with_name("weather-location.json")
API = "https://api.open-meteo.com/v1/forecast"
CURRENT = "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,is_day,precipitation,wind_speed_10m,wind_gusts_10m"
HOURLY = "temperature_2m,apparent_temperature,precipitation_probability,precipitation,rain,weather_code,is_day,wind_gusts_10m,uv_index,visibility"
DAILY = "temperature_2m_max,temperature_2m_min,sunrise,sunset,weather_code"
NEXT_HOURS = 6


def number(value):
    return type(value) in (int, float) and math.isfinite(value)


def label_time(iso):
    if not isinstance(iso, str):
        return None
    instant = datetime.fromisoformat(iso)
    return instant.strftime("%I:%M %p").lstrip("0")


def lunar_cycle(epoch):
    # Low-precision geocentric elongation, using the leading periodic terms
    # of Meeus, Astronomical Algorithms (2nd ed., ch. 25 and 47).
    # Longitude difference gives waxing/waning; the drawn disc ignores libration.
    days = epoch / 86400 - 10957.5  # J2000.0, within about a minute of TT.
    moon_mean = 218.3164477 + 13.17639648 * days
    elongation = 297.8501921 + 12.19074912 * days
    sun_anomaly = 357.5291092 + 0.98560028 * days
    moon_anomaly = 134.9633964 + 13.06499295 * days
    latitude_arg = 93.2720950 + 13.22935024 * days
    sun_mean = 280.46646 + 0.98564736 * days

    def sine(angle):
        return math.sin(math.radians(angle % 360))

    moon_longitude = (
        moon_mean + 6.289 * sine(moon_anomaly) + 1.274 * sine(2 * elongation - moon_anomaly)
        + 0.658 * sine(2 * elongation) + 0.214 * sine(2 * moon_anomaly)
        - 0.186 * sine(sun_anomaly) - 0.114 * sine(2 * latitude_arg)
    )
    sun_longitude = sun_mean + 1.915 * sine(sun_anomaly) + 0.020 * sine(2 * sun_anomaly)
    return ((moon_longitude - sun_longitude) / 360) % 1


def sunlight(now, sunrise, sunset):
    if not isinstance(sunrise, str) or not isinstance(sunset, str):
        return None, None
    rise, setting = datetime.fromisoformat(sunrise), datetime.fromisoformat(sunset)
    seconds = (setting - rise).total_seconds()
    if seconds <= 0:
        return None, None
    return round(seconds / 60), (now - rise).total_seconds() / seconds


def alerts(row, *, hourly=False):
    code = row.get("weather_code")
    result = []

    def at_least(field, limit):
        return number(row.get(field)) and row[field] >= limit

    if code in (95, 96, 99):
        result.append("Thunderstorms")
    if code in (65, 82) or (hourly and (at_least("precipitation", 7.5) or at_least("rain", 7.5))):
        result.append("Heavy precipitation" if code not in (65, 82) and not at_least("rain", 7.5) else "Heavy rain")
    if at_least("wind_gusts_10m", 60):
        result.append("Strong gusts")
    if at_least("temperature_2m", 40) or at_least("apparent_temperature", 40):
        result.append("Extreme heat")
    if code in (56, 57, 66, 67):
        result.append("Freezing precipitation")
    if at_least("uv_index", 6):
        result.append("High UV")
    if number(row.get("visibility")) and row["visibility"] <= 1000:
        result.append("Poor visibility")
    return result


def rows(block, fields):
    timestamps = block["time"]
    if not isinstance(timestamps, list) or not all(isinstance(stamp, str) for stamp in timestamps):
        raise ValueError("Invalid forecast times")
    for index, stamp in enumerate(timestamps):
        row = {"time": stamp}
        for field in fields.split(","):
            values = block.get(field)
            if isinstance(values, list) and index < len(values):
                row[field] = values[index]
        yield row


def project(data, place, epoch):
    now = data["current"]
    timestamp = now["time"]
    if not isinstance(timestamp, str) or not all(number(now.get(field)) for field in CURRENT.split(",")):
        raise ValueError("Incomplete current weather")
    instant = datetime.fromisoformat(timestamp)
    days = list(rows(data["daily"], DAILY))
    hours = list(rows(data["hourly"], HOURLY))
    upcoming = [hour for hour in hours if hour["time"] > timestamp][:NEXT_HOURS]
    if len(upcoming) != NEXT_HOURS or len(days) != 7 or days[0]["time"] != timestamp[:10]:
        raise ValueError("Incomplete forecast coverage")
    if any(not all(number(hour.get(field)) for field in ("temperature_2m", "weather_code", "is_day")) for hour in upcoming):
        raise ValueError("Incomplete hourly forecast")
    if any(not all(number(day.get(field)) for field in ("temperature_2m_max", "temperature_2m_min", "weather_code")) for day in days):
        raise ValueError("Incomplete weekly forecast")

    current_hour = next((hour for hour in hours if hour["time"] == instant.strftime("%Y-%m-%dT%H:00")), {})
    warning_order = dict.fromkeys(alerts(now))
    # Visibility and UV are hourly-only; don't use projected temperature or rain as current readings.
    for warning in alerts({field: current_hour.get(field) for field in ("visibility", "uv_index")}):
        warning_order.setdefault(warning, None)
    for hour in upcoming:
        for warning in alerts(hour, hourly=True):
            warning_order.setdefault(warning, label_time(hour["time"]))

    rise, setting = days[0].get("sunrise"), days[0].get("sunset")
    day_minutes, sun_progress = sunlight(instant, rise, setting)
    cycle = lunar_cycle(epoch)
    return {
        "place": place[:100], "zone": data.get("timezone_abbreviation") or "Local time", "updatedAt": epoch,
        "temp": now["temperature_2m"], "feels": now["apparent_temperature"], "humidity": now["relative_humidity_2m"],
        "wind": now["wind_speed_10m"], "code": now["weather_code"], "day": now["is_day"] == 1,
        "rainChance": upcoming[0].get("precipitation_probability"),
        "hours": [{"label": label_time(hour["time"]).replace(":00", ""), "temp": hour["temperature_2m"],
                   "code": hour["weather_code"], "day": hour["is_day"] == 1,
                   "rain": hour.get("precipitation_probability")} for hour in upcoming],
        "days": [{"label": "Today" if index == 0 else datetime.fromisoformat(day["time"]).strftime("%a"),
                  "high": day["temperature_2m_max"], "low": day["temperature_2m_min"],
                  "code": day["weather_code"]} for index, day in enumerate(days)],
        "sunrise": label_time(rise), "sunset": label_time(setting),
        "dayMinutes": day_minutes, "sunProgress": sun_progress,
        "moon": int(cycle * 8 + 0.5) % 8, "moonCycle": cycle,
        "alerts": [{"label": label, "when": when or "Now"} for label, when in warning_order.items()],
    }


def locate():
    # Use absolute executables: OmniWM doesn't inherit an interactive PATH.
    cli = next((str(path) for root in ("/opt/homebrew/bin", "/usr/local/bin")
                if (path := Path(root) / "CoreLocationCLI").is_file()), None)
    if not cli:
        raise FileNotFoundError("CoreLocationCLI")
    result = subprocess.run(  # noqa: S603
        [cli, "--format", "%latitude|%longitude|%locality|%country"], capture_output=True, check=True, text=True, timeout=14,
    )
    lat, lon, city, country = result.stdout.strip().split("|", 3)
    lat, lon = round(float(lat), 2), round(float(lon), 2)
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise ValueError("Invalid local coordinates")
    place = ", ".join(part for part in (city.strip(), country.strip()) if part and not part.startswith("%")) or "Current location"
    return lat, lon, place


def request(lat, lon, **fields):
    query = urlencode({"latitude": lat, "longitude": lon, **fields})
    result = subprocess.run(  # noqa: S603
        ["/usr/bin/curl", "-fsS", "--max-time", "10", f"{API}?{query}"], capture_output=True, check=True, timeout=12,
    )
    return json.loads(result.stdout)


def fetch():
    lat, lon, place = locate()
    data = request(lat, lon, current=CURRENT, hourly=HOURLY, daily=DAILY, timezone="auto", forecast_days=7)
    return project(data, place, int(time.time())), (lat, lon)


def fetch_icon():
    lat, lon = json.loads(LOCATION.read_bytes())
    current = request(lat, lon, current="temperature_2m,weather_code,is_day")["current"]
    temp, code, day = (current[field] for field in ("temperature_2m", "weather_code", "is_day"))
    if not all(number(value) for value in (temp, code, day)):
        raise ValueError("Incomplete current conditions")
    return {"temp": temp, "code": int(code), "day": bool(day), "updatedAt": int(time.time())}


def save(encoded, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, mode="w", delete=False) as stream:
        temporary = Path(stream.name)
        try:
            stream.write(encoded + "\n")
            stream.close()
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--icon", action="store_true", help="fetch only current icon fields for the last known location")
    modes.add_argument("--cached", action="store_true", help="read the last good snapshot without network or location access")
    args = parser.parse_args()
    try:
        if args.icon:
            print(json.dumps(fetch_icon(), separators=(",", ":"), allow_nan=False))
            return 0
        if args.cached:
            snapshot = json.loads(CACHE.read_bytes())
        else:
            snapshot, coordinates = fetch()
        if not isinstance(snapshot, dict) or len(snapshot.get("days", [])) != 7 or not number(snapshot.get("updatedAt")):
            return 1
        encoded = json.dumps(snapshot, separators=(",", ":"), allow_nan=False)
    except (KeyError, OSError, TypeError, ValueError, subprocess.SubprocessError):
        return 1
    print(encoded)
    if not args.cached:
        try:
            save(encoded, CACHE)
            save(json.dumps(coordinates), LOCATION)
        except OSError:
            return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
