"""Clone helper integration: no remote/network repositories or real user shell."""
# unittest matches the existing script tests; subprocess arguments are trusted
# executables plus test-owned fixtures (the URL-injection case is deliberate).
# ruff: noqa: PT009, S603
import base64
import os
import re
import select
import shutil
import signal
import subprocess
import tempfile
import time
import unittest
from pathlib import Path

HELPER = Path(__file__).resolve().parents[2] / ".config/rex/clone-project.sh"


class RexCloneTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="rex-clone-test-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.parent = self.root / "working parent"
        self.parent.mkdir()
        self.destination = self.parent / "cloned repo"
        self.bin = self.root / "test-bin"
        self.bin.mkdir()
        self.fake_git = self.bin / "git"
        self.executable(self.fake_git, """#!/bin/bash
printf '%s\\0' "$@" > "$GIT_ARGS_LOG"
mkdir -p "${!#}"
printf 'git progress ready\\n'
if [[ "$FAKE_GIT_MODE" == wait ]]; then read -r _ || exit 130; fi
case "$FAKE_GIT_MODE" in
  fail) printf 'fatal: test clone failed\\n' >&2; exit 23 ;;
  cancel) exit 130 ;;
esac
""")
        self.executable(self.bin / "test-shell", """#!/bin/bash
printf 'SHELL_CWD:%s\\n' "$PWD"
printf 'SHELL_ARGS:%s\\n' "$*"
""")
        self.executable(self.bin / "zoxide", """#!/bin/bash
printf '%s\\n' "$@" >> "$ZOXIDE_LOG"
""")
        self.env = {
            **os.environ,
            "PATH": str(self.bin) + os.pathsep + os.environ.get("PATH", ""),
            "SHELL": str(self.bin / "test-shell"),
            "REX_BLOCK": "test-clone-block",
            "GIT_ARGS_LOG": str(self.root / "git-args"),
            "ZOXIDE_LOG": str(self.root / "zoxide-args"),
            "FAKE_GIT_MODE": "success",
            # A real local clone test must not invoke user hooks/signing/auth.
            "GIT_CONFIG_GLOBAL": os.devnull,
            "GIT_CONFIG_NOSYSTEM": "1",
        }

    def executable(self, path, source):
        path.write_text(source)
        path.chmod(0o700)

    def run_helper(self, url="https://example.invalid/repo.git", mode="success", depth=None):
        args = ["/bin/bash", str(HELPER), url, str(self.destination)]
        if depth is not None:
            args.append(depth)
        return subprocess.run(
            args,
            env={**self.env, "FAKE_GIT_MODE": mode}, cwd=self.parent,
            capture_output=True, text=True, timeout=10, check=False,
        )

    def records(self, output):
        records = []
        for body in re.findall(r"\x1b\]7501;([^\x1b]*)\x1b\\", output):
            record = dict(pair.split("=", 1) for pair in body.split(":"))
            record["msg"] = base64.b64decode(record["msg"]).decode()
            self.assertEqual(record["id"], "rex-clone")
            self.assertEqual(record["app"], "git")
            records.append(record)
        return records

    def test_success_enters_repo_registers_it_and_opens_interactive_shell(self):
        result = self.run_helper()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("--progress", (self.root / "git-args").read_text())
        self.assertIn("Clone complete", result.stdout)
        self.assertIn(f"SHELL_CWD:{self.destination}", result.stdout)
        self.assertIn("SHELL_ARGS:-i", result.stdout)
        self.assertEqual([r["state"] for r in self.records(result.stdout)], ["working", "done"])
        self.assertEqual((self.root / "zoxide-args").read_text().splitlines(), ["add", str(self.destination)])

    def test_progress_is_visible_while_git_is_still_running(self):
        process = subprocess.Popen(
            ["/bin/bash", str(HELPER), "https://example.invalid/repo.git", str(self.destination)],
            env={**self.env, "FAKE_GIT_MODE": "wait"}, cwd=self.parent,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        )
        try:
            output = self.until_ready(process)
            self.assertIsNone(process.poll(), "clone must still be running")
            self.assertIn(b"Cloning into", output)
            self.assertEqual([r["state"] for r in self.records(output.decode())], ["working"])
            remaining, _ = process.communicate(input=b"continue\n", timeout=5)
            self.assertEqual(process.returncode, 0)
            self.assertIn(b"Clone complete", remaining)
        finally:
            if process.poll() is None:
                process.kill()
                process.communicate()

    def until_ready(self, process):
        output = b""
        deadline = time.monotonic() + 5
        while b"git progress ready\n" not in output:
            left = deadline - time.monotonic()
            self.assertGreater(left, 0, "no visible progress before timeout")
            readable, _, _ = select.select([process.stdout], [], [], left)
            self.assertTrue(readable, "no clone output")
            chunk = os.read(process.stdout.fileno(), 65536)
            self.assertTrue(chunk, f"helper exited before Git started: {output!r}")
            output += chunk
        return output

    def test_failure_preserves_output_and_partial_directory_in_parent_shell(self):
        result = self.run_helper(mode="fail")
        self.assertEqual(result.returncode, 0, "failed clone must leave a usable shell")
        self.assertIn("fatal: test clone failed", result.stderr)
        self.assertIn("Clone failed (exit 23)", result.stderr)
        self.assertTrue(self.destination.is_dir(), "do not delete partial work")
        self.assertIn(f"SHELL_CWD:{self.parent}", result.stdout)
        self.assertEqual([r["state"] for r in self.records(result.stdout)], ["working", "error"])
        self.assertFalse((self.root / "zoxide-args").exists())

    def test_cancelled_clone_is_idle_not_error_and_keeps_parent_shell(self):
        result = self.run_helper(mode="cancel")
        self.assertEqual(result.returncode, 0)
        self.assertIn("Clone cancelled", result.stderr)
        self.assertIn(f"SHELL_CWD:{self.parent}", result.stdout)
        self.assertEqual([r["state"] for r in self.records(result.stdout)], ["working", "idle"])
        self.assertTrue(self.destination.is_dir())
        self.assertFalse((self.root / "zoxide-args").exists())

    def test_ctrl_c_returns_to_shell_without_finishing_clone(self):
        process = subprocess.Popen(
            ["/bin/bash", str(HELPER), "https://example.invalid/repo.git", str(self.destination)],
            env={**self.env, "FAKE_GIT_MODE": "wait"}, cwd=self.parent,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
            start_new_session=True,
        )
        try:
            output = self.until_ready(process)
            os.killpg(process.pid, signal.SIGINT)
            remaining, _ = process.communicate(timeout=5)
            output += remaining
            self.assertEqual(process.returncode, 0, output.decode())
            self.assertIn(b"Clone cancelled", output)
            self.assertIn(f"SHELL_CWD:{self.parent}".encode(), output)
            self.assertEqual([r["state"] for r in self.records(output.decode())], ["working", "idle"])
        finally:
            if process.poll() is None:
                os.killpg(process.pid, signal.SIGKILL)
                process.communicate()

    def test_urls_are_literal_argv_and_cannot_run_shell_commands(self):
        url = "https://example.invalid/repo;touch${IFS}OWNED.git"
        result = self.run_helper(url=url)
        self.assertEqual(result.returncode, 0, result.stderr)
        args = (self.root / "git-args").read_bytes().split(b"\0")[:-1]
        self.assertEqual([arg.decode() for arg in args], ["clone", "--progress", "--", url, str(self.destination)])
        self.assertFalse((self.parent / "OWNED.git").exists())

    def test_only_shallow_passes_depth_and_invalid_modes_never_call_git(self):
        args_file = self.root / "git-args"
        self.assertEqual(self.run_helper(depth="invalid").returncode, 2)
        self.assertFalse(args_file.exists())
        for depth, extra in [("shallow", [b"--depth=1"]), ("full", [])]:
            with self.subTest(depth=depth):
                result = self.run_helper(depth=depth)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(args_file.read_bytes().split(b"\0")[:3 + len(extra)],
                                 [b"clone", b"--progress", *extra, b"--"])

    def test_real_local_git_clone(self):
        git = shutil.which("git")
        if not git:
            self.skipTest("git not installed")
        self.fake_git.unlink()
        source = self.root / "local source"
        subprocess.run([git, "init", "-q", str(source)], env=self.env, check=True, capture_output=True)
        (source / "README.md").write_text("test repository\n")
        subprocess.run([git, "-C", str(source), "add", "README.md"], env=self.env, check=True, capture_output=True)
        subprocess.run([
            git, "-C", str(source), "-c", "commit.gpgsign=false", "-c", "user.email=test@example.invalid",
            "-c", "user.name=Clone Test", "commit", "-qm", "initial",
        ], env=self.env, check=True, capture_output=True)
        result = self.run_helper(url=source.as_uri())
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.destination / "README.md").read_text(), "test repository\n")
        self.assertIn("Cloning into", result.stderr)
        self.assertIn(f"SHELL_CWD:{self.destination}", result.stdout)
        self.assertEqual([r["state"] for r in self.records(result.stdout)], ["working", "done"])


if __name__ == "__main__":
    unittest.main()
