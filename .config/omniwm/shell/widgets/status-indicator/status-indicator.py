#!/usr/bin/python3
"""Publish local, read-only app and session state to OmniShell."""

import json
import os
import re
import subprocess
import time
from pathlib import Path

STATUS_DIR = Path.home() / "Library/Caches/keepbusy/active"
POLL_SECONDS = 60
WIND_SCRIBE = Path("/Applications/Windscribe.app/Contents/MacOS/windscribe-cli")
APP_PROBE = Path(__file__).with_name("app-state.js")
FLAGS = ("annotate", "overlay", "windscribe", "proton", "connected", "tailscale", "tailscale_on", "keepbusy")


def keepbusy_active() -> bool:
    try:
        markers = list(STATUS_DIR.iterdir())
    except OSError:
        return False

    sessions = {}
    for marker in markers:
        if not re.fullmatch(r"[1-9][0-9]*", marker.name):
            continue
        try:
            os.kill(int(marker.name), 0)  # Check liveness without sending a signal.
            started = marker.read_text(encoding="utf-8").strip()
        except (OSError, OverflowError, ValueError):
            continue
        if started:
            sessions[marker.name] = started
    if not sessions:
        return False

    # One short process lookup, only when there are markers to validate.
    try:
        result = subprocess.run(  # noqa: S603 — fixed executable and numeric PIDs
            ["/bin/ps", "-p", ",".join(sessions), "-o", "pid=,lstart="],
            env={"LC_ALL": "C"},
            capture_output=True,
            text=True,
            timeout=2,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return False
    for line in result.stdout.splitlines():
        pid, _, started = line.strip().partition(" ")
        if sessions.get(pid) == started.strip():
            return True
    return False


def local_output(argv: list[str]) -> str:
    try:
        result = subprocess.run(  # noqa: S603 — only fixed local commands below
            argv, capture_output=True, text=True, timeout=2, check=False
        )
    except (OSError, subprocess.SubprocessError):
        return ""
    return result.stdout if result.returncode == 0 else ""


def read_flags() -> dict[str, bool]:
    try:
        apps = json.loads(local_output(["/usr/bin/osascript", "-l", "JavaScript", str(APP_PROBE)]))
    except ValueError:
        apps = {}
    flags = {name: apps.get(name) is True for name in FLAGS}
    if flags["windscribe"]:
        status = local_output([str(WIND_SCRIBE), "status"])
        flags["connected"] = bool(re.search(r"^Connection:\s*Connected to ", status, re.MULTILINE))
    if flags["proton"] and not flags["connected"]:
        services = local_output(["/usr/sbin/scutil", "--nc", "list"])
        flags["connected"] = any(
            re.match(r"^\s*\*?\s*\(Connected\)\s", line)
            and line.rstrip().endswith("[VPN:ch.protonvpn.mac]")
            for line in services.splitlines()
        )
    executable = apps.get("tailscaleExecutable")
    if isinstance(executable, str) and executable.startswith("/"):
        flags["tailscale"] = True
        try:
            status = json.loads(local_output([executable, "status", "--json", "--peers=false"]))
        except ValueError:
            status = {}
        flags["tailscale_on"] = isinstance(status, dict) and status.get("BackendState") == "Running"
    flags["keepbusy"] = keepbusy_active()
    return flags


def main() -> None:
    last: dict[str, bool] = {}
    while True:
        flags = read_flags()
        for name, value in flags.items():
            if last.get(name) != value:
                print(json.dumps(["state", name, "yes" if value else "no"]), flush=True)
        last = flags
        time.sleep(POLL_SECONDS)


if __name__ == "__main__":
    main()
