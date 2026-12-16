"""Preview or sync portable macOS Sublime Text settings; no runtime files."""

import argparse
import json
import re
import subprocess
from pathlib import Path
from tempfile import NamedTemporaryFile

SNAPSHOT = Path(__file__).resolve().parent
PREFERENCES = "Preferences.sublime-settings"
FILES = (PREFERENCES, ".neovintageousrc", "minimal_chrome.py")
# Match strings before comments/commas so paths and URLs inside strings survive.
JSONC = re.compile(r'"(?:[^"\\]|\\.)*"|//[^\r\n]*|/\*[\s\S]*?\*/')
TRAILING_COMMA = re.compile(r'"(?:[^"\\]|\\.)*"|,(?=\s*[}\]])')


def read_settings(data):
    text = JSONC.sub(lambda m: " " if m[0].startswith("/") else m[0], data.decode("utf-8-sig"))
    settings = json.loads(TRAILING_COMMA.sub(lambda m: "" if m[0] == "," else m[0], text))
    if not isinstance(settings, dict):
        raise TypeError(f"{PREFERENCES} must contain an object")
    return settings


def replace_file(path, data):
    if path.is_symlink():
        raise ValueError(f"Refusing to replace symlink: {path}")
    if path.is_file() and path.read_bytes() == data:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=path.parent, delete=False) as temporary:
        temp = Path(temporary.name)
        try:
            temporary.write(data)
            temporary.close()
            temp.replace(path)
        finally:
            temp.unlink(missing_ok=True)


def require_sublime_closed():
    result = subprocess.run(["/usr/bin/pgrep", "-x", "sublime_text"], stdout=subprocess.DEVNULL, check=False)
    if result.returncode == 0:
        raise ValueError("Quit Sublime Text before restoring settings.")
    if result.returncode != 1:
        raise ValueError("Could not determine whether Sublime Text is running.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("direction", choices=("capture", "restore"))
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--preview", action="store_true", help="list files without writing (default)")
    mode.add_argument("--apply", action="store_true", help="write the listed files")
    parser.add_argument("--if-present", action="store_true", help="during capture, skip missing live files")
    args = parser.parse_args()
    capture = args.direction == "capture"
    if args.if_present and not capture:
        parser.error("--if-present is only for capture")
    live = Path.home() / "Library/Application Support/Sublime Text/Packages/User"
    source, target = (live, SNAPSHOT) if capture else (SNAPSHOT, live)
    try:
        updates = []
        for name in FILES:
            path = source / name
            if args.if_present and not path.exists():
                continue
            data = path.read_bytes()
            if name == PREFERENCES:
                settings = read_settings(data)
                if capture and "neovintageous_build_version" in settings:
                    del settings["neovintageous_build_version"]
                    saved = target / name
                    if saved.is_file() and settings == read_settings(saved.read_bytes()):
                        continue
                    data = (json.dumps(settings, ensure_ascii=False, indent=4) + "\n").encode()
            updates.append((target / name, data))

        if args.apply and not capture:
            require_sublime_closed()

        for path, data in updates:
            if args.apply:
                replace_file(path, data)
            print(f"{'Saved' if args.apply else 'Would write'} {path}")
    except (OSError, TypeError, ValueError) as error:
        parser.exit(1, f"Sublime Text settings: {error}\n")


if __name__ == "__main__":
    main()
