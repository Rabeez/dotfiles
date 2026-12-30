#!/usr/bin/python3
"""Count outdated Homebrew packages, retaining the last successful count."""

import json
import os
import subprocess
import sys
import tempfile
from contextlib import suppress
from pathlib import Path

CACHE = Path.home() / "Library/Caches/local-omniwm/brew-outdated"
BREW_PATHS = ("/opt/homebrew/bin/brew", "/usr/local/bin/brew")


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


def publish(count, *, failed=False, refreshing=False):
    send(["state", "outdated", {"count": count, "failed": failed, "refreshing": refreshing}])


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
    publish(last)
    for line in sys.stdin:
        try:
            kind, request, name, _ = json.loads(line)
        except (TypeError, ValueError):
            continue
        if kind != "action" or not isinstance(request, str):
            continue
        if name != "refresh":
            finish(request, name, False)
            continue
        publish(last, refreshing=True)
        try:
            last = count_outdated()
        except (OSError, subprocess.SubprocessError):
            succeeded = False
        else:
            succeeded = True
            with suppress(OSError):
                save(last)
        publish(last, failed=not succeeded)
        finish(request, name, succeeded)


if __name__ == "__main__":
    main()
