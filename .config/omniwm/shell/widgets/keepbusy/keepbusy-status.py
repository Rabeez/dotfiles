#!/usr/bin/python3
"""Publish KeepBusy's live-session state to OmniBar."""

import json
import os
import re
import subprocess
import time
from pathlib import Path

STATUS_DIR = Path.home() / "Library/Caches/keepbusy/active"
POLL_SECONDS = 30


def is_active():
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


def main():
    last = None
    while True:
        active = is_active()
        if active != last:
            print(json.dumps(["state", "active", "yes" if active else "no"]), flush=True)
            last = active
        time.sleep(POLL_SECONDS)


if __name__ == "__main__":
    main()
