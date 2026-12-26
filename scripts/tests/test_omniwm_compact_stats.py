import json
import runpy
import sys
import unittest
from pathlib import Path
from unittest.mock import patch


@unittest.skipUnless(sys.platform == "darwin", "provider binds macOS libproc")
class CompactStatsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        provider = Path(__file__).resolve().parents[2] / (
            ".config/omniwm/shell/widgets/compact-stats-sampler/stats-provider.py"
        )
        cls.module = runpy.run_path(str(provider))

    def test_process_rates_skip_reused_pid_and_counter_resets(self):
        before = {(1, 1): (100, 1, 100), (2, 1): (1, 1, 1), (3, 1): (0, 0, 40)}
        after = {(1, 1): (1000000100, 20, 200000100), (2, 2): (1000000, 100, 600), (3, 1): (0, 0, 5)}
        tables = self.module["process_tables"]
        with patch.dict(tables.__globals__, process_name=lambda pid, _: f"Process {pid}", process_path=lambda *_: None):
            sample = tables(after, before, 2)
        assert [row["pid"] for row in sample["memory"]] == [2, 1]
        assert [row["value"] for row in sample["cpu"]] == [50]
        assert [(row["pid"], row["value"]) for row in sample["energy"]] == [(1, 100)]

    def test_energy_groups_nested_helpers_by_outer_bundle(self):
        paths = {1: Path("/Apps/Example.app/Contents/MacOS/Example"),
                 2: Path("/Apps/Example.app/Contents/Helpers/Helper.app/Contents/MacOS/Helper"),
                 3: Path("/Other/Example.app/Contents/MacOS/Example")}
        group = self.module["energy_apps"]
        with patch.dict(group.__globals__, process_path=lambda pid, _: paths[pid]):
            rows = group([(1, 1, 20), (2, 1, 30), (3, 1, 10)])
        assert [(row["name"], row["members"], row["value"]) for row in rows] == [
            ("Example", 2, 50), ("Example", 1, 10),
        ]

    def test_energy_availability_is_distinct_from_zero_activity(self):
        tables = self.module["process_tables"]
        assert tables({(1, 1): (0, 0, None)}, {}, 2)["energyStatus"] == "unavailable"
        assert tables({(1, 1): (0, 0, 42)}, None, 2)["energyStatus"] == "warming"
        assert tables({(1, 1): (0, 0, 42)}, {(1, 1): (0, 0, 42)}, 2)["energy"] == []

    def test_gpu_sums_clients_and_skips_new_or_reset_counters(self):
        before = {(1, 10, "one"): 1, (1, 11, "one"): 2, (2, 20, "reset"): 100}
        after = {(1, 10, "one"): 800000001, (1, 11, "one"): 500000002,
                 (2, 20, "reset"): 1, (3, 30, "new"): 900000000}
        table = self.module["gpu_table"]
        with patch.dict(table.__globals__, process_name=lambda pid, _: f"Process {pid}"):
            self.assertEqual([(row["pid"], row["value"]) for row in table(after, before, 2)], [(1, 650)])
        self.assertIsNone(table(None, before, 2))

    def test_four_top_tens_fit_shell_ipc_with_multibyte_names(self):
        rows = [(pid, 1, pid, "測試" * 26, {"members": 100}) for pid in range(10000, 10020)]
        rank = self.module["rank"]
        energy = rank(rows)
        others = rank((pid, start, size, name, {}) for pid, start, size, name, _ in rows)
        assert len(energy) == 10
        assert energy[0]["value"] == 10019
        value = {"energy": energy, "gpu": others, "cpu": others, "memory": others,
                 "time": 1790000000, "energyStatus": "ready", "cores": {str(i): "P" for i in range(32)}}
        encoded = self.module["encode_sample"](value)
        self.assertIsNotNone(encoded)
        self.assertLessEqual(len(encoded.encode()), 4096)
        decoded = json.loads(encoded)
        for key in ("gpu", "cpu", "memory", "energy"):
            self.assertEqual([row["pid"] for row in decoded[key]], [row["pid"] for row in value[key]])
