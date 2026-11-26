#!/usr/bin/env bash
# Keep only the 10 most recent resurrect save files
resurrect_dir="$HOME/.tmux/resurrect"
python3 - "$resurrect_dir" <<'PY'
from pathlib import Path
import sys

files = sorted(Path(sys.argv[1]).glob("tmux_resurrect_*.txt"),
               key=lambda path: path.stat().st_mtime, reverse=True)
for path in files[10:]:
    path.unlink(missing_ok=True)
PY
