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
    # Pi discovers the extension via package.json, not the package exports.
    # Switch that entry to the patched source while leaving child/API bundles alone.
    names = ("pi-subagents", "assignments", "chat-status", "fleet-preview", "source-entry")
    layers = [ASSETS / f"{name}-{VERSION}.patch" for name in names]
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

    # Validate the full chain without changing the installed package. Later
    # layers can touch earlier hunks, so peel off installed layers newest first.
    files = {Path(line.removeprefix("+++ b/").split("\t", 1)[0])
             for layer in layers for line in layer.read_text().splitlines() if line.startswith("+++ b/")}
    installed = set()
    with TemporaryDirectory(prefix="pi-fleet-check-") as temp:
        staging = Path(temp)
        for file in files:
            (staging / file).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(root / file, staging / file)
        for layer in reversed(layers):
            if not git_apply(layer, "--reverse", "--check", cwd=staging).returncode:
                require(git_apply(layer, "--reverse", cwd=staging))
                installed.add(layer)
        for layer in layers:
            require(git_apply(layer, cwd=staging))
    if check_only:
        return
    for layer in layers:
        if layer not in installed:
            require(git_apply(layer))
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
