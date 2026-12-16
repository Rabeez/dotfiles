#!/usr/bin/python3
"""Count outdated Homebrew packages, retaining the last successful count."""

import json
import os
import queue
import subprocess
import sys
import tempfile
import threading
import time
from contextlib import suppress
from pathlib import Path

CACHE = Path.home() / "Library/Caches/local-omniwm/brew-outdated"
BREW_PATHS = ("/opt/homebrew/bin/brew", "/usr/local/bin/brew")
INTERVAL = 10 * 60 * 60
STARTUP_RETRY = 10 * 60


def count_outdated():
    brew = next((path for path in BREW_PATHS if os.access(path, os.X_OK)), None)
    if not brew:
        raise FileNotFoundError("Homebrew not found")
    result = subprocess.run(  # noqa: S603 — fixed Homebrew candidates
        [brew, "outdated", "--quiet"],
        capture_output=True,
        timeout=120,
        check=True,
        env={**os.environ, "HOMEBREW_NO_AUTO_UPDATE": "1"},
    )
    # Equivalent to wc -l, without a pipeline masking brew's exit status.
    return result.stdout.count(b"\n")


def save(count):
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=CACHE.parent, mode="w", delete=False) as stream:
        temporary = Path(stream.name)
        try:
            stream.write(f"{count}\n")
            stream.close()
            temporary.replace(CACHE)
        finally:
            temporary.unlink(missing_ok=True)


def send(frame):
    print(json.dumps(frame), flush=True)


def publish(count, *, retrying=False, refreshing=False):
    send(["state", "outdated", {"count": count, "retrying": retrying, "refreshing": refreshing}])


def listen(actions):
    for line in sys.stdin:
        try:
            kind, request, name, _ = json.loads(line)
        except (TypeError, ValueError):
            continue
        if kind == "action" and isinstance(request, str):
            actions.put((request, name))


def finish(request, name, succeeded):
    if name != "refresh":
        send(["result", request, False, "Unknown action"])
    else:
        send(["result", request, succeeded, {} if succeeded else "Homebrew check failed"])


def main():
    last = None
    with suppress(OSError, ValueError):
        value = int(CACHE.read_text())
        if value >= 0:
            last = value
    actions = queue.Queue()
    threading.Thread(target=listen, args=(actions,), daemon=True).start()
    startup = True
    request = None
    while True:
        started = time.monotonic()
        publish(last, refreshing=True)
        try:
            last = count_outdated()
        except (OSError, subprocess.SubprocessError):
            succeeded = False
        else:
            succeeded = True
            with suppress(OSError):
                save(last)
        retrying = startup and not succeeded
        startup = False
        publish(last, retrying=retrying)
        if request is not None:
            finish(request, "refresh", succeeded)
        # Requests queued during a check share its result.
        while True:
            try:
                pending, name = actions.get_nowait()
            except queue.Empty:
                break
            finish(pending, name, succeeded)
        deadline = time.monotonic() + STARTUP_RETRY if retrying else started + INTERVAL
        request = None
        while request is None:
            try:
                pending, name = actions.get(timeout=max(0, deadline - time.monotonic()))
            except queue.Empty:
                break
            if name == "refresh":
                request = pending
            else:
                finish(pending, name, False)


if __name__ == "__main__":
    main()
