import json
import runpy
import unittest
from pathlib import Path
from unittest.mock import Mock, call, patch

provider = runpy.run_path(str(Path(__file__).resolve().parents[2] /
                              ".config/omniwm/shell/widgets/status-indicator/status-indicator.py"))
read_flags = provider["read_flags"]
EXECUTABLE = "/Applications/Tailscale.app/Contents/MacOS/Tailscale"


class TailscaleStatusTest(unittest.TestCase):
    def test_visibility_and_connection_are_independent_of_other_vpns(self):
        cases = [(None, "Running", False, False), (EXECUTABLE, "Stopped", True, False),
                 (EXECUTABLE, "Running", True, True), (EXECUTABLE, None, True, False)]
        for executable, backend, visible, active in cases:
            with self.subTest(executable=executable, backend=backend):
                output = Mock(side_effect=[json.dumps({"tailscaleExecutable": executable}),
                                           json.dumps({"BackendState": backend}) if backend else ""])
                with patch.dict(read_flags.__globals__, {"local_output": output, "keepbusy_active": lambda: False}):
                    flags = read_flags()
                assert flags["tailscale"] == visible
                assert flags["tailscale_on"] == active
                assert not flags["connected"]
                assert output.call_args_list[1:] == ([call([EXECUTABLE, "status", "--json", "--peers=false"])]
                                                    if visible else [])
