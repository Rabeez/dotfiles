"""Apply the pinned Pi Fleet presentation patch without touching runner code."""

import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path


VERSION = "0.90.0"
ASSETS = Path(__file__).with_name("pi_fleet")


def apply(root: Path, check_only: bool = False) -> None:
    meta = json.loads((root / "package.json").read_text())
    if meta.get("name") != "pi-subagents" or meta.get("version") != VERSION:
        raise ValueError(f"Expected pi-subagents {VERSION} in {root}; rebase the Fleet patch before upgrading.")
    patch = ASSETS / f"pi-subagents-{VERSION}.patch"
    helper = root / "src/tui/fleet-workbench.js"

    git = shutil.which("git")
    if not git:
        raise ValueError("Git is required to apply the Fleet patch.")

    def git_apply(*options: str):
        return subprocess.run(  # noqa: S603 — fixed git subcommand and repository-owned patch
            [git, "apply", *options, str(patch)], cwd=root, capture_output=True, text=True, check=False
        )

    forward = git_apply("--check")
    if forward.returncode and git_apply("--reverse", "--check").returncode:
        raise ValueError(f"Fleet patch does not match the installed package; reinstall the pinned version.\n{forward.stderr.strip()}")
    if check_only:
        return
    if not forward.returncode:
        result = git_apply()
        if result.returncode:
            raise ValueError(result.stderr.strip())
    source = (ASSETS / "workbench.js").read_bytes()
    if not helper.exists() or helper.read_bytes() != source:
        helper.write_bytes(source)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("package_dir", type=Path)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    try:
        apply(args.package_dir.resolve(), args.check)
    except (ValueError, OSError) as exc:
        sys.exit(str(exc))
