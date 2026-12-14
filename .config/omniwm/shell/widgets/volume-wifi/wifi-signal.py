#!/usr/bin/python3
"""Keep the last valid macOS Wi-Fi signal until the connection changes."""

import json
import re
import subprocess
import time

POLL_SECONDS = 3


def parse_sample(report):
    disconnected = False
    for report_item in report.get("SPAirPortDataType", []):
        for interface in report_item.get("spairport_airport_interfaces", []):
            status = interface.get("spairport_status_information")
            if status in {"spairport_status_disconnected", "spairport_status_off", "spairport_status_not_connected"}:
                disconnected = True
            if status != "spairport_status_connected":
                continue
            network = interface.get("spairport_current_network_information", {})
            match = re.match(r"^(-[1-9]\d*) dBm", network.get("spairport_signal_noise", ""))
            return "connected", (interface.get("_name"), network.get("_name")), int(match[1]) if match else None
    return ("disconnected" if disconnected else "unknown"), None, None


def remember(last_network, last_good, reading):
    status, network, rssi = reading
    if status == "disconnected":
        return None, None
    if status != "connected":
        return last_network, last_good
    if last_network is not None:
        old_interface, old_name = last_network
        interface, name = network
        if (old_interface and interface and old_interface != interface) or (old_name and name and old_name != name):
            last_good = None
        else:
            network = (interface or old_interface, name or old_name)
    return network, rssi if rssi is not None else last_good


def sample():
    try:
        result = subprocess.run(
            ["/usr/sbin/system_profiler", "SPAirPortDataType", "-json", "-detailLevel", "basic"],
            capture_output=True, timeout=4, check=True,
        )
        report = json.loads(result.stdout)
    except (OSError, subprocess.SubprocessError, ValueError):
        return "unknown", None, None
    return parse_sample(report)


def main():
    published = None
    last_network, last_good = None, None
    while True:
        last_network, last_good = remember(last_network, last_good, sample())
        # Publish the network alongside the RSSI in a single state update so
        # the widget can reject a reading from a different known network.
        name = (last_network and last_network[1]) or ""
        value = f"{last_good}\n{name}" if last_good is not None else "unavailable"
        if value != published:
            print(json.dumps(["state", "rssi", value]), flush=True)
            published = value
        time.sleep(POLL_SECONDS)


if __name__ == "__main__":
    main()
