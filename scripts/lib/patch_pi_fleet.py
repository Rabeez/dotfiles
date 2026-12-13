"""Apply the pinned Pi Fleet presentation patch without touching runner code."""

import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

VERSION = "0.90.0"
ASSETS = Path(__file__).with_name("pi_fleet")


def apply(root: Path, check_only: bool = False) -> None:
    meta = json.loads((root / "package.json").read_text())
    if meta.get("name") != "pi-subagents" or meta.get("version") != VERSION:
        raise ValueError(f"Expected pi-subagents {VERSION} in {root}; rebase the Fleet patch before upgrading.")
    patch = ASSETS / f"pi-subagents-{VERSION}.patch"
    assignments = ASSETS / f"assignments-{VERSION}.patch"
    fleet = Path("src/tui/fleet.js")
    helper = root / "src/tui/fleet-workbench.js"

    git = shutil.which("git")
    if not git:
        raise ValueError("Git is required to apply the Fleet patch.")

    def git_apply(asset: Path, *options: str, cwd: Path = root):
        return subprocess.run(  # noqa: S603 — fixed git subcommand and repository-owned patch
            [git, "apply", *options, str(asset)], cwd=cwd, capture_output=True, text=True, check=False
        )

    def require(result):
        if result.returncode:
            raise ValueError(f"Fleet patch does not match the installed package; reinstall the pinned version.\n{result.stderr.strip()}")

    # Validate both layers before writing, whether the package is pristine,
    # already has the workbench, or also has the assignment header.
    forward = git_apply(patch, "--check")
    updated = not git_apply(assignments, "--reverse", "--check").returncode
    if updated:
        require(git_apply(patch, "--reverse", "--check", f"--exclude={fleet}"))
    elif forward.returncode:
        require(git_apply(patch, "--reverse", "--check"))

    with TemporaryDirectory(prefix="pi-fleet-check-") as temp:
        staging = Path(temp)
        (staging / fleet).parent.mkdir(parents=True)
        shutil.copyfile(root / fleet, staging / fleet)
        if updated:
            require(git_apply(assignments, "--reverse", cwd=staging))
            require(git_apply(patch, "--reverse", "--check", f"--include={fleet}", cwd=staging))
        else:
            if not forward.returncode:
                require(git_apply(patch, f"--include={fleet}", cwd=staging))
            require(git_apply(assignments, "--check", cwd=staging))
    if check_only:
        return
    if not forward.returncode:
        require(git_apply(patch))
    if not updated:
        require(git_apply(assignments))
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
