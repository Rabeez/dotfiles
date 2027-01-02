"""Read pi-quotas' Codex snapshot and persist only its display data."""

import argparse
import http.client
import json
import math
import os
import shutil
import subprocess
import tempfile
import time
from datetime import datetime
from pathlib import Path

PROVIDER = "openai-codex"
CACHE = Path.home() / "Library/Caches/local-omniwm/agent-usage.json"
TOKEN_FIELDS = ("inputTokens", "outputTokens", "cacheReadInputTokens", "cacheCreationInputTokens")


def number(value):
    return value if type(value) in (int, float) and 0 <= value < math.inf else None


def reset_time(value):
    if isinstance(value, str):
        try:
            # macOS's CLT Python 3.9 does not accept a trailing Z.
            return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()  # noqa: FURB162
        except (ValueError, OverflowError):
            pass
    return None


def objects(value):
    if isinstance(value, dict):
        yield value
        value = value.values()
    elif not isinstance(value, list):
        return
    for child in value:
        yield from objects(child)


def project(payload):
    matches = [row for row in objects(payload) if row.get("provider") == PROVIDER and "windows" in row]
    if len(matches) != 1:
        raise ValueError("Expected one Codex snapshot")
    row = matches[0]
    if row.get("ok") is False or not isinstance(row["windows"], list):
        raise ValueError("Codex quota unavailable")

    windows = []
    credit_balance = None
    cap_reached = None
    for window in row["windows"]:
        if not isinstance(window, dict) or not isinstance(window.get("label"), str):
            continue
        label = window["label"]
        limited = window.get("limited") is True
        used = number(window.get("usedPercent"))
        if label.casefold() == "credits" and window.get("isCurrency") is True:
            balance = number(window.get("usedValue"))
            if balance is not None:
                credit_balance = {"balance": balance, "limited": limited}
        elif label.casefold() == "spend cap":
            cap_reached = limited or (used is not None and used >= 100)
        elif number(window.get("windowSeconds")) and used is not None:
            windows.append({
                "label": label[:40], "remaining": max(0, 100 - used), "limited": limited,
                "resetAt": reset_time(window.get("resetsAt")), "seconds": window["windowSeconds"],
            })
    if len(windows) != 2:
        raise ValueError("Expected two Codex quota windows")
    windows.sort(key=lambda window: window["seconds"])

    stats = row.get("stats")
    stats = stats if isinstance(stats, dict) else {}
    usage = stats.get("modelUsage")
    models = []
    if isinstance(usage, dict):
        for name, counts in usage.items():
            if isinstance(counts, dict):
                tokens = sum(number(counts.get(field)) or 0 for field in TOKEN_FIELDS)
                if tokens > 0:
                    models.append({"name": name[:80], "tokens": tokens})
    models.sort(key=lambda model: (-model["tokens"], model["name"]))
    return {
        "name": str(row.get("name") or "Codex")[:40], "provider": PROVIDER,
        "windows": windows, "credits": credit_balance, "capReached": cap_reached,
        "activeDays": number(stats.get("activeDays")), "totalSessions": number(stats.get("totalSessions")),
        "models": models[:6], "modelCount": len(models), "updatedAt": int(time.time()),
    }


def credit_details():
    # pi-quotas 0.1.3 discards credits from this same Codex usage response.
    auth = json.loads((Path.home() / ".pi/agent/auth.json").read_bytes())[PROVIDER]
    account = auth["accountId"]
    token = auth["access"]
    if not isinstance(account, str) or not account or not isinstance(token, str) or not token:
        raise ValueError("Missing Codex login")
    # Fixed origin, no redirects. Never put auth or the raw response in IPC or the cache.
    conn = http.client.HTTPSConnection("chatgpt.com", timeout=5)
    try:
        conn.request("GET", "/backend-api/wham/usage", headers={
            "Authorization": "Bearer " + token, "ChatGPT-Account-Id": account,
        })
        response = conn.getresponse()
        if response.status != 200:
            raise ValueError("Codex usage unavailable")
        data = json.load(response)
    finally:
        conn.close()
    if data["account_id"] != account:
        raise ValueError("Codex account mismatch")
    details = data["credits"]
    raw = details["balance"]
    balance = number(float(raw) if isinstance(raw, str) else raw)
    if balance is None:
        raise ValueError("Invalid credit balance")
    limited = details.get("has_credits") is False or details.get("overage_limit_reached") is True
    control = data.get("spend_control")
    cap = control.get("reached") if isinstance(control, dict) else None
    return {"balance": balance, "limited": limited}, cap if isinstance(cap, bool) else None


def fetch():
    env = os.environ.copy()
    home = Path.home()
    pnpm_home = env.get("PNPM_HOME") or str(home / "Library/pnpm")
    paths = [pnpm_home, str(home / ".local/bin"), "/opt/homebrew/bin", "/usr/local/bin", os.defpath]
    env["PATH"] = os.pathsep.join([env.get("PATH", ""), *paths]).lstrip(os.pathsep)
    cli = shutil.which("pi-quotas", path=env["PATH"])
    if not cli:
        raise FileNotFoundError("pi-quotas")
    command = [cli, "--json"]
    if not shutil.which("node", path=env["PATH"]):
        command = ["fnm", "exec", "--using=24", "--", *command]
    result = subprocess.run(command, env=env, capture_output=True, check=True, timeout=15)  # noqa: S603
    snapshot = project(json.loads(result.stdout))
    if snapshot["credits"] is None:
        try:
            details, cap = credit_details()
        except (OSError, http.client.HTTPException, KeyError, TypeError, ValueError):
            # A missing balance must not prevent a quota reset from reaching the bar.
            pass
        else:
            snapshot["credits"] = details
            if cap is not None:
                snapshot["capReached"] = cap
    return snapshot


def read_cache(path):
    snapshot = json.loads(path.read_bytes())
    if (not isinstance(snapshot, dict) or snapshot.get("provider") != PROVIDER
            or not snapshot.get("windows") or not number(snapshot.get("updatedAt"))):
        raise ValueError("Invalid cached snapshot")
    return snapshot


def write_cache(path, encoded):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temp = tempfile.mkstemp(prefix=".agent-usage-", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            stream.write(encoded + "\n")
        Path(temp).replace(path)
    finally:
        Path(temp).unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cached", action="store_true", help="read the last good snapshot without querying quotas")
    args = parser.parse_args()
    try:
        snapshot = read_cache(CACHE) if args.cached else fetch()
        encoded = json.dumps(snapshot, separators=(",", ":"), allow_nan=False)
        if not args.cached:
            try:
                write_cache(CACHE, encoded)
            except OSError:
                # A failed cache write should not hide a successful live update.
                print(encoded)
                return 2
        print(encoded)
    except (OSError, ValueError, subprocess.SubprocessError):
        # CLI errors can contain account/provider details. Send no raw diagnostics to IPC.
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
