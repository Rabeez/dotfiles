#!/usr/bin/python3
"""Fetch weather every 30 minutes and publish the last usable reading."""

import json
import math
import os
import queue
import signal
import subprocess
import sys
import tempfile
import threading
import time
from contextlib import suppress
from pathlib import Path

FETCH = Path(__file__).with_name("fetch_current_weather.sh")
CACHE = Path.home() / "Library/Caches/local-omniwm/weather.json"
INTERVAL = 30 * 60


def reading(data):
    if not isinstance(data, dict):
        raise TypeError("expected a weather object")
    for key in ("city", "country", "condition", "icon"):
        if not isinstance(data.get(key), str):
            raise TypeError(f"invalid {key}")
    for key in ("temperature", "feels_like", "precipitation_chance", "wind_speed", "humidity"):
        value = data.get(key)
        if key == "precipitation_chance" and key in data and value is None:
            continue
        if type(value) not in (int, float) or not math.isfinite(value):
            raise ValueError(f"invalid {key}")
    return data


def fetch():
    with subprocess.Popen(  # noqa: S603 — fixed package-local helper
        ["/bin/sh", str(FETCH)], stdout=subprocess.PIPE, text=True, start_new_session=True
    ) as child:
        try:
            stdout, _ = child.communicate(timeout=45)
        except (subprocess.TimeoutExpired, SystemExit):
            with suppress(ProcessLookupError):
                os.killpg(child.pid, signal.SIGKILL)
            raise
        if child.returncode != 0:
            raise ValueError("weather helper failed")
    return reading(json.loads(stdout))


def save(data, failed):
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=CACHE.parent, mode="w", delete=False) as stream:
        temporary = Path(stream.name)
        try:
            json.dump({"reading": data, "failed": failed}, stream)
            stream.close()
            temporary.replace(CACHE)
        finally:
            temporary.unlink(missing_ok=True)


def send(frame):
    print(json.dumps(frame), flush=True)


def publish(data, failed, refreshing=False):
    send(["state", "weather", {"reading": data, "failed": failed, "refreshing": refreshing}])


def listen(actions):
    for line in sys.stdin:
        try:
            kind, request, name, _ = json.loads(line)
        except (TypeError, ValueError):
            continue
        if kind == "action" and isinstance(request, str):
            actions.put((request, name))


def main():
    last, failed = None, False
    try:
        cached = json.loads(CACHE.read_text())
        last = reading(cached["reading"]) if cached["reading"] is not None else None
        failed = cached["failed"] is True
    except (OSError, KeyError, TypeError, ValueError, OverflowError):
        pass
    actions = queue.Queue()
    threading.Thread(target=listen, args=(actions,), daemon=True).start()
    request = None
    while True:
        started = time.monotonic()
        publish(last, failed, refreshing=True)
        try:
            last = fetch()
        except (OSError, TypeError, ValueError, OverflowError, subprocess.SubprocessError) as error:
            print(f"Weather fetch failed: {error}", file=sys.stderr, flush=True)
            failed = True
        else:
            failed = False
        publish(last, failed)
        # In-memory data still survives failed fetches if the cache is unwritable.
        with suppress(OSError):
            save(last, failed)
        if request is not None:
            send(["result", request, not failed, "Weather fetch failed" if failed else {}])
        # Requests received during a fetch share its result; never start overlapping work.
        while True:
            try:
                pending, name = actions.get_nowait()
            except queue.Empty:
                break
            if name == "refresh":
                send(["result", pending, not failed, "Weather fetch failed" if failed else {}])
            else:
                send(["result", pending, False, "Unknown action"])
        request = None
        while request is None:
            try:
                pending, name = actions.get(timeout=max(0, INTERVAL - (time.monotonic() - started)))
            except queue.Empty:
                break
            if name == "refresh":
                request = pending
            else:
                send(["result", pending, False, "Unknown action"])


def stop(_signum, _frame):
    raise SystemExit(0)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, stop)
    main()
