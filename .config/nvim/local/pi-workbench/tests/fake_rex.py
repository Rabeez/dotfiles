#!/usr/bin/env python3
"""Record a Rex handoff only if it would resume the expected Pi session."""

import argparse
import json
import os
import sys
from pathlib import Path

args = sys.argv[1:]
session = "session:fixture"
if args[:2] == ["whoami", "--json"]:
    print(json.dumps({"session_id": session}))
elif args[:3] == ["api", "call", "target.resolve"]:
    assert json.loads(args[3])["queries"] == [os.environ["REX_BLOCK"]]
    print(json.dumps({"results": [{"target": {"session_id": session}}]}))
else:
    assert args[:2] == ["window", "new"], args
    split = args.index("--")
    window = argparse.ArgumentParser()
    window.add_argument("-s", "--session")
    window.add_argument("--cwd")
    window.add_argument("--shell")
    window.add_argument("--keep-open", action="store_true")
    window.add_argument("--json", action="store_true")
    window.add_argument("title")
    opts = window.parse_args(args[2:split])
    assert opts.session == session
    assert opts.cwd == os.environ["PI_WORKBENCH_TEST_WORKTREE"]
    assert opts.keep_open and opts.json and opts.shell == "none"

    executable, *pi_args = args[split + 1 :]
    assert executable == os.environ["PI_WORKBENCH_TEST_BIN"]
    pi = argparse.ArgumentParser()
    pi.add_argument("--session-dir")
    pi.add_argument("--session")
    resume = pi.parse_args(pi_args)
    assert resume.session_dir == os.environ["PI_WORKBENCH_TEST_SESSION_DIR"]
    assert resume.session == os.environ["PI_WORKBENCH_TEST_SESSION_ID"]
    Path(os.environ["PI_WORKBENCH_TEST_HANDOFF"]).write_text(resume.session)
    print(json.dumps({"id": "window:fixture"}))
