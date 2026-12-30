#!/usr/bin/python3
"""Keep the last valid macOS Wi-Fi signal until the connection changes."""

import json
import subprocess
import time

POLL_SECONDS = 60


# CoreWLAN can report RSSI without an SSID (Location Services may redact it).
# Do not scan for networks or invoke system_profiler just to draw a signal bar.
WIFI_READING = """ObjC.import('CoreWLAN');
const i = $.CWWiFiClient.sharedWiFiClient.interface;
JSON.stringify({power: Boolean(i.powerOn), interface: ObjC.unwrap(i.interfaceName),
    ssid: ObjC.unwrap(i.ssid), rssi: Number(i.rssiValue)});"""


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


def parse_sample(data):
    if not isinstance(data, dict) or not data.get("interface"):
        return "unknown", None, None
    if data.get("power") is False:
        return "disconnected", None, None
    if data.get("power") is not True:
        return "unknown", None, None
    rssi = data.get("rssi")
    measured = int(rssi) if type(rssi) in (int, float) and -200 <= rssi < 0 else None
    return "connected", (data["interface"], data.get("ssid")), measured


def sample():
    try:
        result = subprocess.run(  # noqa: S603 — fixed executable and inline script
            ["/usr/bin/osascript", "-l", "JavaScript", "-e", WIFI_READING],
            capture_output=True, timeout=2, check=True,
        )
        return parse_sample(json.loads(result.stdout))
    except (OSError, subprocess.SubprocessError, ValueError):
        return "unknown", None, None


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
