"""Add the manual usage-status refresh event to the pinned pi-quotas package."""

import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path

VERSION = "0.5.0"
PATCH = Path(__file__).resolve().with_name("pi_quotas") / f"pi-quotas-{VERSION}.patch"


def apply(root: Path, check_only: bool = False) -> None:
    meta = json.loads((root / "package.json").read_text())
    if meta.get("name") != "@latentminds/pi-quotas" or meta.get("version") != VERSION:
        raise ValueError(f"Expected @latentminds/pi-quotas {VERSION} in {root}; review the usage refresh patch before upgrading.")

    git = shutil.which("git")
    if not git:
        raise ValueError("Git is required to apply the pi-quotas patch.")

    def git_apply(*options: str):
        return subprocess.run(  # noqa: S603 — fixed subcommand and repository-owned patch
            [git, "apply", *options, str(PATCH)], cwd=root, capture_output=True, text=True, check=False
        )

    if not git_apply("--reverse", "--check").returncode:
        return
    result = git_apply("--check" if check_only else "--whitespace=error")
    if result.returncode:
        raise ValueError(f"pi-quotas patch does not match the installed package; reinstall the pinned version.\n{result.stderr.strip()}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("package_dir", type=Path)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    try:
        apply(args.package_dir.resolve(), args.check)
    except (ValueError, OSError) as exc:
        sys.exit(str(exc))
