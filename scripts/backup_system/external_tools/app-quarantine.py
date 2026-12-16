"""Capture build-specific Gatekeeper exceptions; never change apps during backup."""
import argparse
import json
import os
import plistlib
import re
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

MANIFEST = Path(__file__).resolve().with_name("backups") / "app-quarantine.json"
HASH = re.compile(r"[0-9a-f]{40}")
BUNDLE_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9.-]*")


def roots():
    return (Path("/Applications"), Path.home() / "Applications")


def fail(error):
    raise error


def apps():
    for root in roots():
        if not root.is_dir() or root.is_symlink():
            continue
        for directory, children, _ in os.walk(root, onerror=fail):
            for child in sorted(children):
                path = Path(directory) / child
                if path.is_symlink() or child.endswith(".app"):
                    children.remove(child)
                if child.endswith(".app") and not path.is_symlink():
                    yield path, path.relative_to(root).as_posix()


def run(*args):
    result = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,  # noqa: S603
                            text=True, errors="replace", timeout=30, check=False)
    return result.returncode, result.stdout


def assess(item):
    app, relative = item
    contents = app / "Contents"
    if any((contents / name).exists() for name in ("_MASReceipt/receipt", "_StoreReceipt/receipt")):
        return "App Store (skipped)", None
    code, output = run("/usr/sbin/spctl", "--assess", "--type", "execute", "-vv", str(app))
    if code == 0:
        return "accepted by Gatekeeper", None
    # Gatekeeper rejection can also mean revocation, malware, invalid signing or a broken bundle.
    if not any(line.endswith(": rejected") for line in output.splitlines()):
        return "assessment failed (manual review)", None
    sources = {line for line in output.splitlines() if line.startswith("source=")}
    if sources - {"source=no usable signature", "source=Unnotarized Developer ID"}:
        return "other Gatekeeper rejection (manual review)", None
    code, details = run("/usr/bin/codesign", "-dv", "--verbose=4", str(app))
    match = re.search(r"^CDHash=([0-9a-f]{40})$", details, re.MULTILINE)
    adhoc = "Signature=adhoc" in details.splitlines()
    if code or not match or not (adhoc or "source=Unnotarized Developer ID" in sources):
        return "unsigned or unclear rejection (manual review)", None
    if run("/usr/bin/codesign", "--verify", "--deep", "--strict", str(app))[0]:
        return "invalid signature (manual review)", None
    code, distribution = run("/usr/bin/syspolicy_check", "distribution", str(app))
    issues = set(re.findall(r"^([^\n \t][^\n]*)\n[ \t]+(?:File|Severity):", distribution, re.MULTILINE))
    if not code or "Notary Ticket Missing" not in issues or issues - {"Adhoc Signed App", "Notary Ticket Missing"}:
        return "other distribution issue (manual review)", None
    try:
        info = plistlib.loads((contents / "Info.plist").read_bytes())
        identifier = info["CFBundleIdentifier"]
    except (OSError, ValueError, KeyError, TypeError, plistlib.InvalidFileException):
        return "invalid bundle metadata (manual review)", None
    if not isinstance(identifier, str) or not BUNDLE_ID.fullmatch(identifier):
        return "invalid bundle metadata (manual review)", None
    return "not notarized; exception recorded", (relative, identifier, match[1])


def capture(apply):
    items = sorted(apps())
    entries = set()
    with ThreadPoolExecutor(max_workers=6) as pool:
        for (app, _), (outcome, entry) in zip(items, pool.map(assess, items), strict=True):
            quarantine = run("/usr/bin/xattr", "-p", "com.apple.quarantine", str(app))[0] == 0
            print(f"  {app.name}: {outcome}{'; quarantine attribute present' if quarantine else ''}")
            if entry:
                entries.add(entry)
    print(f"Checked {len(items)} app bundles; {len(entries)} build-specific exception(s).")
    if apply:
        with tempfile.NamedTemporaryFile(mode="w", dir=MANIFEST.parent, delete=False) as output:
            temp = Path(output.name)
            try:
                json.dump(sorted(entries), output, indent=2)
                output.write("\n")
                output.close()
                temp.replace(MANIFEST)
            finally:
                temp.unlink(missing_ok=True)


def load_entries():
    if not MANIFEST.is_file():
        return set()
    entries = json.loads(MANIFEST.read_text())
    if not isinstance(entries, list):
        raise TypeError("Expected an app quarantine inventory list")
    result = set()
    for entry in entries:
        if not isinstance(entry, list) or len(entry) != 3 or not all(isinstance(v, str) for v in entry):
            raise ValueError("Invalid app quarantine record")
        relative, identifier, digest = entry
        p = Path(relative)
        if (p.is_absolute() or ".." in p.parts or p.as_posix() != relative or p.suffix != ".app"
                or not BUNDLE_ID.fullmatch(identifier) or not HASH.fullmatch(digest)):
            raise ValueError("Invalid app quarantine record")
        result.add(tuple(entry))
    return result


def restore(apply):
    allowed = load_entries()
    if not apply:
        for relative, _, _ in sorted(allowed):
            print(f"Quarantine exception if the saved build matches: {relative}")
        return
    if not allowed:
        return
    names = {row[0] for row in allowed}
    found = set()
    for app, relative in apps():
        if relative not in names:
            continue
        found.add(relative)
        _, entry = assess((app, relative))
        if entry not in allowed:
            print(f"Left quarantine unchanged for {relative}: build or assessment does not match.")
            continue
        # -s prevents recursive xattr from following links outside the bundle.
        code, output = run("/usr/bin/xattr", "-drs", "com.apple.quarantine", str(app))
        if code:
            raise RuntimeError(output.strip() or f"Could not clear quarantine for {relative}")
        print(f"Cleared quarantine for {relative}.")
    for relative in sorted(names - found):
        print(f"Not installed yet: {relative}. Rerun the quarantine hook after installing it manually.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("capture", "restore"))
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    if sys.platform != "darwin":
        return 0
    try:
        (capture if args.action == "capture" else restore)(args.apply)
    except (OSError, TypeError, ValueError, RuntimeError, subprocess.SubprocessError) as exc:
        print(f"App quarantine: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
