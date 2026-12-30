import runpy
import unittest
from pathlib import Path

provider = runpy.run_path(str(Path(__file__).resolve().parents[2] /
                              ".config/omniwm/shell/widgets/volume-wifi/wifi-signal.py"))
parse_sample = provider["parse_sample"]
remember = provider["remember"]


def report(signal=0, name="Example", power=True):
    return {"interface": "en0", "ssid": name, "rssi": signal, "power": power}


class WifiSignalTest(unittest.TestCase):
    def test_zero_and_missing_reports_do_not_expire_last_signal(self):
        state = remember(None, None, parse_sample(report(-63)))
        for _ in range(100):
            state = remember(*state, parse_sample(report(0, None)))
            state = remember(*state, parse_sample({}))
        assert state == (("en0", "Example"), -63)
        assert remember(*state, parse_sample(report(-71)))[1] == -71

    def test_power_off_and_network_change_clear_signal(self):
        state = (("en0", "Example"), -63)
        assert remember(*state, parse_sample(report(power=False))) == (None, None)
        assert remember(*state, parse_sample(report(0, "Other"))) == (("en0", "Other"), None)

    def test_zero_at_start_is_not_a_measurement(self):
        assert remember(None, None, parse_sample(report())) == (("en0", "Example"), None)
