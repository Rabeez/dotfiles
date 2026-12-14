#!/usr/bin/python3
"""Bridge macOS Wi-Fi signal readings to OmniShell across short zero samples."""

import json
import re
import subprocess
import time

POLL_SECONDS = 3
HOLD_SECONDS = 12


def sample():
    try:
        result = subprocess.run(
            ["/usr/sbin/system_profiler", "SPAirPortDataType", "-json", "-detailLevel", "basic"],
            capture_output=True, timeout=4, check=True,
        )
        report = json.loads(result.stdout)
    except (OSError, subprocess.SubprocessError, ValueError):
        return None, None
    for report_item in report.get("SPAirPortDataType", []):
        for interface in report_item.get("spairport_airport_interfaces", []):
            if interface.get("spairport_status_information") != "spairport_status_connected":
                continue
            network = interface.get("spairport_current_network_information", {})
            match = re.match(r"^(-\d+) dBm", network.get("spairport_signal_noise", ""))
            return (interface.get("_name"), network.get("_name")), int(match[1]) if match else None
    return None, None


def main():
    published = None
    last_network, last_good, last_at = None, None, 0.0
    while True:
        network, rssi = sample()
        now = time.monotonic()
        if not network or network != last_network or now - last_at >= HOLD_SECONDS:
            last_good = None
        if rssi is not None:
            last_good, last_at = rssi, now
        last_network = network
        value = str(last_good) if last_good is not None else "unavailable"
        if value != published:
            print(json.dumps(["state", "rssi", value]), flush=True)
            published = value
        time.sleep(POLL_SECONDS)


if __name__ == "__main__":
    main()
