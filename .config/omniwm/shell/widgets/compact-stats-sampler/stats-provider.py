#!/usr/bin/python3
"""Publish one bounded, ephemeral OmniShell sample; no network, files or root access."""

import ctypes as ct
import functools
import json
import os
import plistlib
import re
import select
import subprocess
import sys
import time
from collections import defaultdict
from contextlib import suppress
from pathlib import Path

CTL = "/Applications/OmniWM.app/Contents/MacOS/omniwmctl"
KEY = "compact-stats.sample"
INTERVAL = 2
# SDK sys/resource.h: CPU time is in ns; ri_energy_nj is in nanojoules.
RUSAGE_INFO_V2 = 2
RUSAGE_INFO_V6 = 6


class RUsage(ct.Structure):
    _fields_ = [("uuid", ct.c_uint8 * 16)] + [
        (name, ct.c_uint64) for name in (
            "user", "system", "pkg_idle", "interrupt", "pageins", "wired", "resident", "footprint",
            "start", "exit", "child_user", "child_system", "child_pkg_idle", "child_interrupt",
            "child_pageins", "child_elapsed", "read", "write",
        )
    ]


class EnergyUsage(RUsage):
    _fields_ = [
        ("before_energy", ct.c_uint64 * 22),  # ri_cpu_time_qos_default through ri_pcycles
        ("energy_nj", ct.c_uint64),
        ("after_energy", ct.c_uint64 * 15),  # ri_penergy_nj through ri_reserved[6]
    ]


PROC = ct.CDLL("libproc.dylib", use_errno=True)
PROC.proc_listallpids.argtypes = ct.c_void_p, ct.c_int
PROC.proc_pid_rusage.argtypes = ct.c_int, ct.c_int, ct.c_void_p
PROC.proc_pidpath.argtypes = ct.c_int, ct.c_void_p, ct.c_uint32
PROC.proc_name.argtypes = ct.c_int, ct.c_void_p, ct.c_uint32


def ioreg(*args):
    try:
        result = subprocess.check_output(  # noqa: S603 — fixed ioreg calls
            ("/usr/sbin/ioreg", *args, "-l", "-a"), stderr=subprocess.DEVNULL, timeout=1
        )
        return plistlib.loads(result)
    except (subprocess.SubprocessError, OSError, ValueError, plistlib.InvalidFileException):
        return []


def core_types():
    labels = {}
    for root in ioreg("-p", "IODeviceTree", "-r", "-n", "cpus"):
        for cpu in root.get("IORegistryEntryChildren", []):
            index = cpu.get("logical-cpu-id")
            kind = cpu.get("cluster-type", b"")
            if isinstance(index, int) and isinstance(kind, bytes) and kind.rstrip(b"\0") in (b"E", b"P"):
                labels[str(index + 1)] = kind[:1].decode("ascii")
    return labels


def process_counters():
    count = PROC.proc_listallpids(None, 0)
    if count <= 0:
        return None
    pids = (ct.c_int * (count + 256))()
    count = PROC.proc_listallpids(pids, ct.sizeof(pids))
    if count <= 0:
        return None
    usage = EnergyUsage()
    result = {}
    for pid in pids[:count]:
        if pid <= 0:
            continue
        if PROC.proc_pid_rusage(pid, RUSAGE_INFO_V6, ct.byref(usage)) == 0:
            energy = usage.energy_nj
        elif PROC.proc_pid_rusage(pid, RUSAGE_INFO_V2, ct.byref(usage)) == 0:
            energy = None
        else:
            continue  # macOS can withhold other users' or protected processes.
        result[pid, usage.start] = usage.user + usage.system, usage.footprint, energy
    return result or None


@functools.lru_cache(maxsize=256)
def process_path(pid, _generation):  # pid plus creation time (or GPU client id), not pid alone
    path = ct.create_string_buffer(4096)
    if PROC.proc_pidpath(pid, path, len(path)) > 0:
        return Path(os.fsdecode(path.value))
    return None


def process_name(pid, generation):
    executable = process_path(pid, generation)
    if executable is not None:
        bundle = next((parent for parent in executable.parents if parent.suffix == ".app"), None)
        if bundle is not None:
            return bundle.stem
        return executable.name
    path = ct.create_string_buffer(4096)
    if PROC.proc_name(pid, path, len(path)) > 0:
        return path.value.decode("utf-8", "replace")
    return f"PID {pid}"


def clean_name(name, limit=96):
    name = " ".join(name.split())
    raw = name.encode("utf-8", "replace")
    return raw.decode() if len(raw) <= limit else raw[:limit - 3].decode("utf-8", "ignore") + "…"


def encode_sample(sample):
    # Preserve complete names where possible; the IPC bound is on the encoded
    # string, including Unicode and JSON escapes, not the number of characters.
    for limit in (None, 48, 32, 16, 8):
        payload = sample.copy()
        if limit is not None:
            for key in ("gpu", "cpu", "memory", "energy"):
                if key in sample:
                    payload[key] = [{**row, "name": clean_name(row["name"], limit)} for row in sample[key]]
        text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        if len(text.encode()) <= 4096:
            return text
    return None


def gpu_counters():
    roots = ioreg("-r", "-c", "IOAccelerator", "-d", "2")
    clients = {}
    supported = False
    for root in roots:
        for client in root.get("IORegistryEntryChildren", []):
            if "AppUsage" not in client:
                continue
            supported = True
            creator = re.match(r"pid (\d+), (.+)", client.get("IOUserClientCreator", ""))
            if not creator or "IORegistryEntryID" not in client:
                continue
            usage = client["AppUsage"]
            if not isinstance(usage, list):
                continue
            counters = [entry["accumulatedGPUTime"] for entry in usage if isinstance(entry.get("accumulatedGPUTime"), int)]
            if counters:
                clients[int(creator[1]), client["IORegistryEntryID"], creator[2]] = sum(counters)
    return clients if supported else None


def delta(now, before):
    return max(0, now - before)


def rank(rows):
    ranked = sorted((row for row in rows if row[2] > 0), key=lambda row: (-row[2], row[0], row[1]))[:10]
    return [
        {"pid": pid, "name": clean_name(name or process_name(pid, generation)), "value": round(value, 2), **extra}
        for pid, generation, value, name, extra in ranked
    ]


def energy_apps(rows):
    totals = defaultdict(int)
    members = defaultdict(int)
    labels = {}
    for pid, start, energy in rows:
        path = process_path(pid, start)
        # Attribute nested helper apps to the outer application, but don't merge
        # separate apps (or unrelated commands) that happen to share a name.
        app = next((parent for parent in reversed(path.parents) if parent.suffix == ".app"), None) if path else None
        key = app if app is not None else (pid, start)
        totals[key] += energy
        members[key] += 1
        labels[key] = (pid, start, app.stem if app is not None else None)
    return rank((*labels[key][:2], value, labels[key][2], {"members": members[key]}) for key, value in totals.items())


def process_tables(current, previous, elapsed):
    if current is None:
        return {}
    memory, cpu, energy = [], [], []
    energy_supported = any(row[2] is not None and row[2] > 0 for row in current.values())
    for (pid, start), (time_ns, footprint, energy_nj) in current.items():
        memory.append((pid, start, footprint, None, {}))
        old = (previous or {}).get((pid, start))
        if old is not None:
            # 100% means one logical core; a multithreaded process can exceed it.
            cpu.append((pid, start, delta(time_ns, old[0]) / elapsed / 1e7, None, {}))
            if energy_nj is not None and old[2] is not None and energy_nj > old[2]:
                energy.append((pid, start, (energy_nj - old[2]) / elapsed / 1e6))  # mW
    result = {"memory": rank(memory), "energyStatus": "warming" if energy_supported else "unavailable"}
    if previous is not None:
        result["cpu"] = rank(cpu)
        if energy_supported:
            result.update(energy=energy_apps(energy), energyStatus="ready")
    return result


def gpu_table(current, previous, elapsed):
    if current is None or previous is None:
        return None
    totals = defaultdict(int)
    names = {}
    for key, counter in current.items():
        if key not in previous:
            continue  # Don't count the lifetime total of a new or recreated client.
        pid, client, name = key
        totals[pid] += delta(counter, previous[key])
        names[pid] = client, name
    return rank((pid, names[pid][0], value / elapsed / 1e6, None, {}) for pid, value in totals.items())


def samples():
    cores = core_types()
    old_processes = old_gpu = None
    last = None
    while True:
        now = time.monotonic()
        current = process_counters()
        gpu = gpu_counters()
        elapsed = now - last if last is not None else INTERVAL
        if elapsed > 3 * INTERVAL:
            old_processes = old_gpu = None
        sample = {"time": int(time.time()), "cores": cores, **process_tables(current, old_processes, elapsed)}
        old_processes, last = current, now
        gpu_processes = gpu_table(gpu, old_gpu, elapsed)
        sample["gpuStatus"] = "unsupported" if gpu is None else "warming" if gpu_processes is None else "ready"
        if gpu_processes is not None:
            sample["gpu"] = gpu_processes
        old_gpu = gpu
        yield now, sample


def main():
    if sys.argv[1:] == ["--sample"]:
        stream = samples()
        next(stream)
        time.sleep(INTERVAL)
        print(json.dumps(next(stream)[1], ensure_ascii=False))
        return
    for started, sample in samples():
        # A separate zero-size provider component is needed in 0.9.5: component bar
        # wrappers have no native popout hook. The legacy popups read this key.
        payload = encode_sample(sample)
        if payload is not None:
            # Popup expires the previous sample if delivery fails.
            with suppress(OSError, subprocess.TimeoutExpired):
                subprocess.run(  # noqa: S603 — fixed executable and argv, JSON is data
                    (CTL, "shell", "set", KEY, payload), check=False,
                    stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=1,
                )
        delay = max(0, started + INTERVAL - time.monotonic())
        if select.select([sys.stdin], [], [], delay)[0] and not sys.stdin.readline():
            return  # The host closed its pipe.


if __name__ == "__main__":
    main()
