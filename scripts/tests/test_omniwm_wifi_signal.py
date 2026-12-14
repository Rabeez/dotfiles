import runpy
import unittest
from pathlib import Path

provider = runpy.run_path(str(Path(__file__).resolve().parents[2] /
                              ".config/omniwm/shell/widgets/volume-wifi/wifi-signal.py"))
parse_sample = provider["parse_sample"]
remember = provider["remember"]


def report(status, signal="", name="Example"):
    return {"SPAirPortDataType": [{"spairport_airport_interfaces": [{
        "_name": "en0",
        "spairport_status_information": f"spairport_status_{status}",
        "spairport_current_network_information": {"_name": name, "spairport_signal_noise": signal},
    }]}]}


class WifiSignalTest(unittest.TestCase):
    def test_zero_and_missing_reports_do_not_expire_last_signal(self):
        state = remember(None, None, parse_sample(report("connected", "-63 dBm / -84 dBm")))
        for _ in range(100):
            state = remember(*state, parse_sample(report("connected", "0 dBm / -84 dBm", None)))
            state = remember(*state, parse_sample({}))
        assert state == (("en0", "Example"), -63)
        assert remember(*state, parse_sample(report("connected", "-71 dBm")))[1] == -71

    def test_disconnect_and_network_change_clear_signal(self):
        state = (("en0", "Example"), -63)
        assert remember(*state, parse_sample(report("disconnected"))) == (None, None)
        assert remember(*state, parse_sample(report("off"))) == (None, None)
        assert remember(*state, parse_sample(report("connected", "0 dBm", "Other"))) == (("en0", "Other"), None)

    def test_zero_at_start_is_not_a_measurement(self):
        assert remember(None, None, parse_sample(report("connected", "0 dBm"))) == (("en0", "Example"), None)
