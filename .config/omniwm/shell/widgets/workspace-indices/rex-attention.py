#!/usr/bin/python3
"""Publish only workspace numbers; never pass agent text to OmniShell."""
import json
import subprocess
import time
from pathlib import Path

OMNIWM = "/Applications/OmniWM.app/Contents/MacOS/omniwmctl"
REX = Path.home() / (
    "Library/Application Support/com.superlogical.rex/RexServer/Versions/Current/"
    "Rex Server.app/Contents/MacOS/rex"
)
REX_QUERY = 'return dofile(os.getenv("HOME") .. "/.config/rex/workspaces.lua").attention_pids()'


def query(argv):
    return json.loads(subprocess.check_output(argv, stderr=subprocess.DEVNULL, timeout=2))


def attention_workspaces():
    windows = query([
        OMNIWM, "query", "windows", "--bundle-id", "com.superlogical.rex",
        "--fields", "pid,workspace,is-scratchpad",
    ])["result"]["payload"]["windows"]
    eligible = [window for window in windows if not window.get("isScratchpad")]
    if not eligible:
        return ""
    pids = query([REX, "--autostart=false", "--timeout=1s", "do", "-e", REX_QUERY, "--json"])
    pids = set(pids.split(",")) if isinstance(pids, str) else set()
    names = {window["workspace"]["rawName"] for window in eligible if str(window.get("pid")) in pids}
    return ",".join(sorted(names & set("123456789")))


def main():
    last = None
    while True:
        try:
            names = attention_workspaces()
        except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
            names = ""
        if names != last:
            print(json.dumps(["state", "workspaces", names]), flush=True)
            last = names
        time.sleep(60)


if __name__ == "__main__":
    main()
