# ruff: noqa: PT009, PT027
import importlib.util
import subprocess
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location(
    "weather_forecast", ROOT / ".config/omniwm/shell/widgets/local-weather/forecast.py"
)
weather = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(weather)


def fixture():
    hours = ["2026-12-28T23:00", *(f"2026-12-29T{hour:02d}:00" for hour in range(1, 8))]
    days = [*(f"2026-12-{day}" for day in range(28, 32)), *(f"2027-01-0{day}" for day in range(1, 4))]
    return {
        "timezone_abbreviation": "GMT+5",
        "current": dict.fromkeys(weather.CURRENT.split(","), 0) | {"time": "2026-12-28T23:45", "temperature_2m": 12},
        "hourly": {"time": hours, "temperature_2m": [12] * 8, "weather_code": [0] * 8, "is_day": [0] * 8,
                   "visibility": [900] + [2000] * 7, "precipitation_probability": [0, 10, 80, 0, 0, 0, 0, 0]},
        "daily": {"time": days, "temperature_2m_max": [21] * 7, "temperature_2m_min": [4] * 7, "weather_code": [3] * 7,
                  "sunrise": [f"{day}T07:04" for day in days], "sunset": [f"{day}T17:02" for day in days]},
    }


class WeatherTests(unittest.TestCase):
    def test_alert_thresholds_and_current_accumulation(self):
        def advisories(**row):
            return weather.alerts(row, hourly=True)

        self.assertEqual(advisories(weather_code=99), ["Thunderstorms"])
        self.assertEqual(advisories(weather_code=66), ["Freezing precipitation"])
        self.assertEqual(advisories(rain=7.5), ["Heavy rain"])
        self.assertEqual(advisories(precipitation=8), ["Heavy precipitation"])
        self.assertEqual(advisories(wind_gusts_10m=60, apparent_temperature=40), ["Strong gusts", "Extreme heat"])
        self.assertEqual(advisories(uv_index=6, visibility=1000), ["High UV", "Poor visibility"])
        self.assertFalse(advisories(uv_index=5.9, visibility=1001, rain=7.4, temperature_2m=39.9))
        self.assertFalse(weather.alerts({"precipitation": 7.5}))

    def test_snapshot_local_times_and_horizon(self):
        data = fixture()
        data["hourly"]["weather_code"] = [0, 95, 95, 0, 0, 0, 0, 67]
        result = weather.project(data, "Example", 947182440)
        self.assertEqual(result["rainChance"], 10)
        self.assertEqual(result["hours"][0]["label"], "1 AM")
        self.assertEqual(len(result["hours"]), 6)
        self.assertEqual(len(result["days"]), 7)
        self.assertEqual((result["days"][0]["label"], result["days"][1]["label"]), ("Today", "Tue"))
        self.assertEqual((result["sunrise"], result["sunset"], result["moon"]), ("7:04 AM", "5:02 PM", 0))
        self.assertEqual(result["alerts"], [
            {"label": "Poor visibility", "when": "Now"}, {"label": "Thunderstorms", "when": "1:00 AM"},
        ])

    def test_sun_path_and_lunar_orientation(self):
        at = datetime.fromisoformat
        sunrise, sunset = "2026-12-28T07:00", "2026-12-28T17:00"
        self.assertEqual(weather.sunlight(at("2026-12-28T12:00"), sunrise, sunset), (600, 0.5))
        self.assertLess(weather.sunlight(at("2026-12-28T02:00"), sunrise, sunset)[1], 0)
        self.assertEqual(weather.sunlight(at("2026-12-28T02:00"), None, None), (None, None))
        new_moon = 947182440
        cycle = weather.lunar_cycle(new_moon)
        self.assertLess(min(cycle, 1 - cycle), 0.02)
        self.assertTrue(0.1 < weather.lunar_cycle(new_moon + 6 * 86400) < 0.4)
        self.assertTrue(0.4 < weather.lunar_cycle(new_moon + 15 * 86400) < 0.6)
        self.assertTrue(0.6 < weather.lunar_cycle(new_moon + 23 * 86400) < 0.95)

    def test_invalid_forecast_does_not_replace_cache(self):
        data = fixture()
        good = weather.project(data, "Example", 947182440)
        data["daily"]["temperature_2m_min"] = [None] * 7
        with self.assertRaises(ValueError):
            weather.project(data, "Example", 947182440)
        with tempfile.TemporaryDirectory() as tmp:
            cache = Path(tmp) / "weather.json"
            with patch.object(weather, "CACHE", cache), patch.object(weather, "LOCATION", cache.with_suffix(".coords")), \
                 patch("sys.argv", ["forecast.py"]), patch("builtins.print"):
                with patch.object(weather, "fetch", return_value=(good, (1, 2))):
                    self.assertEqual(weather.main(), 0)
                previous = cache.read_bytes()
                with patch.object(weather, "fetch", side_effect=subprocess.TimeoutExpired("curl", 10)):
                    self.assertEqual(weather.main(), 1)
                self.assertEqual(cache.read_bytes(), previous)
                with patch("sys.argv", ["forecast.py", "--cached"]), patch.object(weather, "fetch") as fetch:
                    self.assertEqual(weather.main(), 0)
                    fetch.assert_not_called()
                with patch.object(weather, "fetch", return_value=(good | {"temp": 20}, (1, 2))):
                    self.assertEqual(weather.main(), 0)
                self.assertNotEqual(cache.read_bytes(), previous)


if __name__ == "__main__":
    unittest.main()
