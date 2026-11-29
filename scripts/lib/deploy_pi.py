"""Deploy only tracked Pi config; never copy credentials or runtime state."""
from datetime import datetime
from pathlib import Path
import os
import subprocess
import sys


def deploy(repo, agent):
    repo, agent = Path(repo).resolve(), Path(agent).absolute()
    files = subprocess.check_output(
        ["git", "-C", str(repo), "ls-files", "-z", "--",
         ".pi/agent", ".pi/session-search", ".config/pi"]
    ).decode().split("\0")
    backup = agent / "deployment-backups" / datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    for name in filter(None, files):
        source = repo / name
        if not source.is_file():
            continue
        relative = Path(name)
        if name.startswith(".pi/agent/"):
            target = agent / relative.relative_to(".pi/agent")
        else:
            target = Path.home() / relative
        if target.resolve() == source.resolve():
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        if os.path.lexists(target):
            saved = backup / relative
            saved.parent.mkdir(parents=True, exist_ok=True)
            target.rename(saved)
            print(f"Preserved existing file: {saved}")
        target.symlink_to(source)
    print(f"Pi configuration deployed to {agent}")


if __name__ == "__main__":
    deploy(*sys.argv[1:])
