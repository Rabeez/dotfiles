# These tests deliberately use only the standard library.
# ruff: noqa: PT009, PT027
import importlib.util
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location(
    "agent_usage", ROOT / ".config/omniwm/shell/widgets/agent-usage/fetch.py"
)
usage = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(usage)


def fixture():
    return {
        "ok": True, "name": "Codex", "provider": "openai-codex",
        "stats": {
            "activeDays": 3, "totalSessions": 5,
            "modelUsage": {"A": {"inputTokens": 12}, "B": {"outputTokens": 8, "cacheReadInputTokens": 26}},
        },
        "windows": [
            {"label": "5-Hour", "windowSeconds": 18000, "usedPercent": 34, "resetsAt": "2026-12-28T12:34:59.000Z"},
            {"label": "Weekly", "windowSeconds": 604800, "usedPercent": 100, "limited": True},
        ],
    }


class AgentUsageTests(unittest.TestCase):
    def test_only_projects_successful_codex_snapshot(self):
        codex = fixture()
        codex["unexpected"] = "private data"
        codex["windows"].reverse()
        result = usage.project([{"provider": "other", "error": "private error"}, {"result": codex}])
        self.assertEqual([window["remaining"] for window in result["windows"]], [66, 0])
        self.assertTrue(result["windows"][1]["limited"])
        self.assertGreater(result["windows"][0]["resetAt"], 0)
        self.assertEqual((result["activeDays"], result["totalSessions"]), (3, 5))
        self.assertEqual(result["models"], [{"name": "B", "tokens": 34}, {"name": "A", "tokens": 12}])
        self.assertIsNone(result["credits"])
        self.assertIsNone(result["capReached"])
        self.assertNotIn("private", json.dumps(result))

    def test_detects_credit_balance_and_spend_cap_without_treating_as_windows(self):
        codex = fixture()
        codex["windows"] += [
            {"label": "Credits", "isCurrency": True, "usedValue": 4.5},
            {"label": "Spend cap", "limited": True},
        ]
        result = usage.project([codex])
        self.assertEqual(result["credits"], {"balance": 4.5, "limited": False})
        self.assertTrue(result["capReached"])
        self.assertEqual(len(result["windows"]), 2)

    @patch.object(usage.shutil, "which", lambda *_args, **_kwargs: "pi-quotas")
    @patch.object(usage.subprocess, "run")
    @patch.object(usage.http.client, "HTTPSConnection")
    @patch.object(Path, "read_bytes", return_value=b'{"openai-codex":{"access":"test","accountId":"a"}}')
    def test_click_fills_only_missing_credits_for_same_account(self, read, connect, run):
        codex = fixture()
        run.return_value.stdout = json.dumps([codex])
        response = connect.return_value.getresponse.return_value
        response.status = 200
        payload = {"account_id": "a", "credits": {"balance": "4.50"}, "spend_control": {"reached": True}}
        response.read.return_value = json.dumps(payload)
        result = usage.fetch()
        self.assertEqual(result["credits"], {"balance": 4.5, "limited": False})
        self.assertTrue(result["capReached"])
        self.assertNotIn("account_id", json.dumps(result))

        for invalid in (
            dict(payload, account_id="b"), dict(payload, credits={}), dict(payload, credits={"balance": "NaN"}),
        ):
            response.read.return_value = json.dumps(invalid)
            fallback = usage.fetch()
            self.assertEqual(fallback["windows"], result["windows"])
            self.assertIsNone(fallback["credits"])
        response.status = 401
        self.assertIsNone(usage.fetch()["credits"])

        codex["windows"].append({"label": "Credits", "isCurrency": True, "usedValue": 0})
        run.return_value.stdout = json.dumps([codex])
        read.reset_mock()
        connect.reset_mock()
        self.assertEqual(usage.fetch()["credits"]["balance"], 0)
        read.assert_not_called()
        connect.assert_not_called()

    def test_failed_or_ambiguous_response_is_not_a_zero_balance_snapshot(self):
        codex = fixture()
        for payload in ([], [codex, codex], [dict(codex, ok=False)], [dict(codex, windows=[])]):
            with self.subTest(payload=payload), self.assertRaises(ValueError):
                usage.project(payload)

    def test_cache_survives_failure_and_is_replaced_on_retry(self):
        with tempfile.TemporaryDirectory() as tmp:
            cache = Path(tmp) / "agent-usage.json"
            good = usage.project([fixture()])
            with patch.object(usage, "CACHE", cache), patch("sys.argv", ["fetch.py"]), patch("builtins.print"):
                self.assertFalse(cache.exists())
                with patch.object(usage, "fetch", return_value=good):
                    self.assertEqual(usage.main(), 0)
                previous = cache.read_bytes()
                with patch.object(usage, "fetch", side_effect=subprocess.TimeoutExpired("pi-quotas", 15)):
                    self.assertEqual(usage.main(), 1)
                self.assertEqual(cache.read_bytes(), previous)
                self.assertEqual(usage.read_cache(cache), good)
                new = dict(good, totalSessions=6)
                with patch.object(usage, "fetch", return_value=new):
                    self.assertEqual(usage.main(), 0)
                self.assertEqual(usage.read_cache(cache), new)
                self.assertEqual(set(Path(tmp).iterdir()), {cache})
                self.assertEqual(cache.stat().st_mode & 0o777, 0o600)
                with patch("sys.argv", ["fetch.py", "--cached"]), patch.object(usage, "fetch") as fetch:
                    self.assertEqual(usage.main(), 0)
                    fetch.assert_not_called()


if __name__ == "__main__":
    unittest.main()
