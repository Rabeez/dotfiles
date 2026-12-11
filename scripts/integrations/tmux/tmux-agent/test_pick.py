"""Exercise the actual picker and colorizer under macOS Bash, without a live UI."""

import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


class PickerTest(unittest.TestCase):
    def run_picker(self, timing=False, cancel=False):
        here = Path(__file__).resolve().parent
        with tempfile.TemporaryDirectory(prefix="tmux-agent-test-") as directory:
            root = Path(directory)
            for name in ("pick.sh", "colorize.sh", "colorize.awk"):
                shutil.copy2(here / name, root / name)

            def executable(name, body):
                path = root / name
                path.write_text("#!/bin/bash\n" + body + "\n")
                path.chmod(0o755)

            executable(
                "extract.sh",
                "printf '%s\\n' $'%42\\t* opencode\\tIDLE\\tproject\\tsession\\tTitle\\t123'",
            )
            executable("jq", "exit 0")
            executable("gdate", "printf '1234567890\\n'")
            executable(
                "fzf",
                'printf "%s\\n" "$@" >"$TEST_FZF_ARGS"\n'
                + ("exit 130" if cancel else 'IFS= read -r row; printf "%s\\n" "$row"'),
            )
            executable("tmux", 'printf "%s\\n" "$*" >>"$TEST_TMUX_LOG"')
            env = {
                **os.environ,
                "HOME": str(root),
                "PATH": f"{root}:/usr/bin:/bin",
                "TMUX_AGENT_TIME": "1" if timing else "0",
                "TMUX_AGENT_TIME_LOG": str(root / "timing.log"),
                "TEST_FZF_ARGS": str(root / "fzf.args"),
                "TEST_TMUX_LOG": str(root / "tmux.log"),
            }
            result = subprocess.run(
                ["/bin/bash", str(root / "pick.sh")],
                env=env,
                capture_output=True,
                text=True,
                timeout=10,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(result.stderr, "")
            args = (root / "fzf.args").read_text().splitlines()
            self.assertEqual("--bind" in args, timing)
            log = root / "tmux.log"
            if cancel:
                self.assertFalse(log.exists())
            else:
                self.assertEqual(
                    log.read_text().splitlines(),
                    [
                        "switch-client -t %42",
                        "select-window -t %42",
                        "select-pane -t %42",
                    ],
                )

    def test_default_picker_reaches_fzf_and_selects_pane(self):
        self.run_picker()

    def test_timing_mode_reaches_fzf_and_selects_pane(self):
        self.run_picker(timing=True)

    def test_cancellation_does_not_switch_panes(self):
        self.run_picker(cancel=True)


if __name__ == "__main__":
    unittest.main()
