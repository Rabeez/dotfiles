"""Golden backup/restore contracts. All writes target disposable local fixtures."""
# ruff: noqa: PT009, S603  # unittest assertions; commands run against controlled fixtures.
import json
import os
import plistlib
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1]


class Recovery(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.home = self.root / "home"
        self.bin = self.root / "bin"
        self.home.mkdir()
        self.bin.mkdir()
        self.repo = self.home / "dotfiles"
        self.backup = self.repo / "scripts/backup_system"
        self.backup.parent.mkdir(parents=True)
        shutil.copytree(SCRIPTS / "backup_system", self.backup, ignore=shutil.ignore_patterns(
            "backups", "plists", "destination.local", "__pycache__"))
        shutil.copytree(SCRIPTS / "lib", self.repo / "scripts/lib", ignore=shutil.ignore_patterns("__pycache__"))
        shutil.copytree(SCRIPTS / "utilities", self.repo / "scripts/utilities")
        quarantine = self.backup / "external_tools/app-quarantine.py"
        # Keep the actual capture/restore entry point but never enumerate host apps.
        source = quarantine.read_text()
        self.assertIn('Path("/Applications")', source)
        quarantine.write_text(source.replace('Path("/Applications")', 'Path.home() / "SystemApps"'))
        self.env = dict(HOME=str(self.home), HOMEBREW_PREFIX=str(self.root),
                        PATH=f"{self.bin}:{self.repo}/scripts/utilities:/usr/bin:/bin",
                        FIXTURE=str(self.root), TMPDIR=str(self.root), LC_ALL="C")
        (self.bin / "python3").symlink_to(sys.executable)
        self.stub("gum", 'case "$1" in confirm) [ "${CANCEL:-no}" = no ];; *) printf "%s\\n" "$*" >&2;; esac')

    def stub(self, name, contents, *, python=False):
        path = self.bin / name
        path.write_text((f"#!{sys.executable}\n" if python else "#!/bin/sh\n") + contents + "\n")
        path.chmod(0o755)

    def invoke(self, *args, ok=True, **env):
        result = subprocess.run(args, env=dict(self.env, **env), cwd=self.root,
                                text=True, capture_output=True, timeout=50, check=False)
        self.assertEqual(result.returncode == 0, ok, result.stdout + result.stderr)
        return result.stdout + result.stderr

    def test_programming_recovery(self):
        for tool in ("rclone", "jq"):
            real = shutil.which(tool)
            if not real:
                self.skipTest(f"Install {tool} to exercise local file transfers")
            self.env[f"REAL_{tool.upper()}"] = real
        (self.bin / "jq").symlink_to(self.env["REAL_JQ"])
        self.env["DOTFILES_B2_DEST"] = "backblaze-main:bucket/projects"
        self.stub("rclone", '''
import os, subprocess, sys
from pathlib import Path
p = Path(os.environ['FIXTURE']); args = sys.argv[1:]
if args == ['listremotes']:
    print('backblaze-main:'); sys.exit()
if '--b2-versions' in args:
    print('{"bytes":9999999999,"sizeless":0}'); sys.exit()
view = p/'bucket'
if '--b2-version-at' in args:
    idx = args.index('--b2-version-at'); del args[idx:idx+2]; view = p/'history'
if args[0] == 'check' and os.getenv('FAIL_VERIFY'):
    sys.exit(2)
assert not any(':' in a and not a.startswith('backblaze-main:bucket') for a in args)
args = [str(view)+a.removeprefix('backblaze-main:bucket') if a.startswith('backblaze-main:bucket') else a for a in args]
os.execv(os.environ['REAL_RCLONE'], [os.environ['REAL_RCLONE'], '--config', '/dev/null', *args])
''', python=True)
        src = self.home / "Programming"
        cloud = self.root / "bucket/projects"
        old = self.root / "history/projects"
        for path in (src, cloud, old):
            path.mkdir(parents=True)
        (src / "same-stat").write_text("new")
        (cloud / "same-stat").write_text("old")
        (old / "same-stat").write_text("old")
        os.utime(cloud / "same-stat", ns=(0, (src / "same-stat").stat().st_mtime_ns))
        (cloud / "remote-only").write_text("keep this")
        (src / ".hidden").write_text("retain")
        (src / "node_modules").mkdir()
        (src / "node_modules/big").write_text("skip this")
        preview = self.invoke("backup", "programming_data")
        self.assertIn("Keep remote-only", preview)
        self.assertRegex(preview, r"Update\s+1")
        self.assertIn("free-tier headroom", preview)
        self.assertEqual((cloud / "same-stat").read_text(), "old")
        self.invoke("backup", "programming_data", "--apply", CANCEL="yes")
        self.assertEqual((cloud / "same-stat").read_text(), "old")
        self.invoke("backup", "programming_data", "--apply", ok=False, DOTFILES_B2_DEST="backblaze-main:bucket")
        self.assertIn("Backblaze storage after backup", self.invoke("backup", "programming_data", "--apply"))
        self.assertEqual((cloud / "same-stat").read_text(), "new")
        self.assertEqual((cloud / "remote-only").read_text(), "keep this")
        self.assertTrue((cloud / ".hidden").exists())
        self.assertFalse((cloud / "node_modules").exists())
        self.invoke("restore", "programming_data")
        self.assertFalse(list(self.home.glob("Programming-restore.*")))
        self.invoke("restore", "programming_data", "--at", "2026-01-01T00:00:00Z", "--apply")
        recovered, = self.home.glob("Programming-restore.*")
        self.assertEqual((recovered / "Programming/same-stat").read_text(), "old")
        self.assertFalse((recovered / "INCOMPLETE").exists())
        self.assertEqual((src / "same-stat").read_text(), "new")
        self.invoke("restore", "programming_data", "--apply", ok=False, FAIL_VERIFY="1")
        self.assertEqual(len(list(self.home.glob("Programming-restore.*/INCOMPLETE"))), 1)

    def rex_fixture(self):
        config = self.repo / ".config/rex"
        config.mkdir(parents=True)
        shutil.copy2(SCRIPTS.parent / ".config/rex/preferences.py", config)
        shutil.copytree(SCRIPTS.parent / ".config/sublime-text", self.repo / ".config/sublime-text",
                        ignore=shutil.ignore_patterns("__pycache__"))
        self.stub("uname", 'printf "Darwin\\n"')
        (self.bin / "python3").unlink()
        self.stub("python3", """
import os, runpy, shutil, subprocess, sys
from pathlib import Path
if Path(sys.argv[1]).name not in ('preferences.py', 'sync_settings.py', 'helium.py'):
    os.execv(sys.executable, [sys.executable, *sys.argv[1:]])
root = Path(os.environ['FIXTURE'])
live = root / 'rex.plist'
def run(args, **kwargs):
    if args == ['/usr/bin/defaults', 'export', 'com.superlogical.rex', '-']:
        return subprocess.CompletedProcess(args, 0, live.read_bytes())
    if args == ['/usr/bin/pgrep', '-x', 'Rex']:
        return subprocess.CompletedProcess(args, int(not os.getenv('REX_RUNNING')))
    if args == ['/usr/bin/pgrep', '-x', 'sublime_text']:
        return subprocess.CompletedProcess(args, int(not os.getenv('SUBLIME_RUNNING')))
    if args == ['/usr/bin/pgrep', '-u', str(os.getuid()), '-x', 'Helium']:
        return subprocess.CompletedProcess(args, int(not os.getenv('HELIUM_RUNNING')))
    assert args[:3] == ['/usr/bin/defaults', 'import', 'com.superlogical.rex'], args
    shutil.copyfile(args[3], live)
    return subprocess.CompletedProcess(args, 0)
subprocess.run = run
sys.platform = 'darwin'
sys.argv.pop(0)
runpy.run_path(sys.argv[0], run_name='__main__')
""", python=True)
        live = self.root / "rex.plist"
        live.write_bytes(plistlib.dumps({}))
        return live, config / "preferences.json"

    def test_rex_backup_and_standalone_setup(self):
        live, snapshot = self.rex_fixture()
        key = "Workspace.windowTransparencyPercent"
        state = {"Workspace.lastFocusedSession": b"local session"}
        live.write_bytes(plistlib.dumps(state | {key: 30}))
        preview = self.invoke("backup", "external_tools")
        self.assertLess(preview.index("Package inventory"), preview.index("App settings"))
        self.assertLess(preview.index("App settings"), preview.index(".config/rex/preferences.json"))
        self.assertFalse(snapshot.exists())
        output = self.invoke("backup", "external_tools", "--apply")
        self.assertLess(output.index("Package manifest capture:"), output.index("App settings"))
        self.assertLess(output.index("App settings"), output.index("Checking Rex"))
        self.assertEqual(json.loads(snapshot.read_text()), {key: 30})
        self.assertFalse(list(self.backup.rglob("preferences.json")))
        if sys.platform == "darwin":
            self.assertEqual(json.loads((self.backup / "external_tools/backups/app-quarantine.json").read_text()), [])

        live.write_bytes(plistlib.dumps({}))
        self.invoke("backup", "external_tools", "--apply")
        self.assertEqual(json.loads(snapshot.read_text()), {key: 30})
        live.write_bytes(b"broken export")
        output = self.invoke("backup", "external_tools", "--apply", ok=False)
        self.assertIn("Could not finish capturing Rex settings", output)
        self.assertIn("Package manifest capture: 0 failed", output)
        self.assertIn("App settings capture: 1 failed", output)
        self.assertEqual(json.loads(snapshot.read_text()), {key: 30})

        live.write_bytes(plistlib.dumps(state | {key: 0}))
        preview = self.invoke("restore", "external_tools")
        self.assertLess(preview.index("Package manifests"), preview.index("App settings"))
        self.assertIn("Rex: manual", preview)
        self.assertIn("Sublime Text: manual", preview)
        output = self.invoke("restore", "external_tools", "--apply")
        self.assertLess(output.index("Homebrew and setup hooks"), output.index("App settings"))
        self.assertLess(output.index("App settings"), output.index("Language packages"))
        self.assertIn("Rex and Sublime Text settings are not applied here", output)
        self.assertEqual(plistlib.loads(live.read_bytes()), state | {key: 0})
        installer = self.repo / "scripts/system_setup/setup_rex.sh"
        installer.parent.mkdir()
        shutil.copy2(SCRIPTS / "system_setup/setup_rex.sh", installer)
        self.assertIn(key, self.invoke(installer))
        self.assertIn("Quit the Rex app", self.invoke(installer, "--apply", ok=False, REX_RUNNING="1"))
        self.assertEqual(plistlib.loads(live.read_bytes()), state | {key: 0})
        self.invoke(installer, "--apply")
        self.assertEqual(plistlib.loads(live.read_bytes()), state | {key: 30})

    def test_sublime_backup_and_standalone_restore(self):
        self.rex_fixture()
        config = self.repo / ".config/sublime-text"
        sync = config / "sync_settings.py"
        live = self.home / "Library/Application Support/Sublime Text/Packages/User"
        live.mkdir(parents=True)
        prefs = "Preferences.sublime-settings"
        local = '{\n // Settings\n "url": "https://example.com/a//b",\n "neovintageous_build_version": 13200,\n}'
        (live / prefs).write_text(local)
        (live / ".neovintageousrc").write_text("let mapleader='<space>'\n")
        (live / "Package Control.sublime-settings").write_text("local state")
        plugin = (config / "minimal_chrome.py").read_bytes()

        self.assertIn(".config/sublime-text/", self.invoke("backup", "external_tools"))
        self.assertNotEqual((config / ".neovintageousrc").read_bytes(), (live / ".neovintageousrc").read_bytes())
        self.invoke("backup", "external_tools", "--apply")
        self.assertEqual(json.loads((config / prefs).read_text()), {"url": "https://example.com/a//b"})
        self.assertEqual((config / ".neovintageousrc").read_bytes(), (live / ".neovintageousrc").read_bytes())
        self.assertEqual((config / "minimal_chrome.py").read_bytes(), plugin)
        self.assertFalse((config / "Package Control.sublime-settings").exists())

        (live / prefs).write_text("{broken")
        self.assertIn("Could not finish capturing", self.invoke("backup", "external_tools", "--apply", ok=False))
        self.assertEqual(json.loads((config / prefs).read_text()), {"url": "https://example.com/a//b"})
        self.assertIn("Would write", self.invoke("python3", sync, "restore"))
        self.assertIn("Quit Sublime Text", self.invoke("python3", sync, "restore", "--apply", ok=False,
                                                      SUBLIME_RUNNING="1"))
        self.assertFalse((live / "minimal_chrome.py").exists())
        self.assertEqual((live / prefs).read_text(), "{broken")
        self.invoke("python3", sync, "restore", "--apply")
        self.assertEqual((live / "minimal_chrome.py").read_bytes(), plugin)
        self.assertEqual((live / prefs).read_bytes(), (config / prefs).read_bytes())
        self.assertEqual((live / "Package Control.sublime-settings").read_text(), "local state")

    def test_helium_backup_and_restore_under_app_settings(self):
        self.rex_fixture()
        zsh = self.repo / ".config/zsh"
        zsh.mkdir()
        (zsh / "plugins.tsv").write_text("# Fixture\n")
        self.stub("brew", """
case "$1:$2" in
bundle:dump) printf 'cask "helium-browser"\\n' ;;
bundle:install) test "$3" = --no-upgrade ;;
--prefix:) printf '%s\\n' "$FIXTURE" ;;
*) exit 1 ;;
esac""")
        root = self.home / "Library/Application Support/net.imput.helium"
        prefs = root / "Default/Preferences"
        prefs.parent.mkdir(parents=True)
        profile = {"helium": {"browser": {"layout": 2}}}
        prefs.write_text(json.dumps(profile | {"sessions": {"event_log": ["local only"]}}))
        (root / "Local State").write_text("{}")
        (root / "Default/Secure Preferences").write_text('{"pinned_tabs": [{"url": "local.test"}]}')
        snapshot = self.backup / "external_tools/backups/net.imput.helium.plist"
        native = snapshot.parent / "helium-exports/vimium.json"
        native.parent.mkdir(parents=True)
        native.write_text('{"keyMappings": "map Z scrollDown"}')

        preview = self.invoke("backup", "external_tools")
        self.assertLess(preview.index("App settings"), preview.index("Helium settings"))
        self.assertFalse(snapshot.exists())
        output = self.invoke("backup", "external_tools", "--apply")
        self.assertLess(output.index("App settings"), output.index("Checking Helium"))
        original = snapshot.read_bytes()
        self.assertEqual(plistlib.loads(original)["preferences"], profile)

        shutil.rmtree(root)
        output = self.invoke("backup", "external_tools", "--apply")
        self.assertIn("Helium: no Default profile", output)
        self.assertEqual(snapshot.read_bytes(), original)
        preview = self.invoke("restore", "external_tools")
        self.assertLess(preview.index("App settings"), preview.index("Helium: applies saved settings"))
        self.assertFalse(root.exists())
        output = self.invoke("restore", "external_tools", "--apply", ok=False, HELIUM_RUNNING="1")
        self.assertIn("Quit Helium", output)
        self.assertFalse(root.exists())
        output = self.invoke("restore", "external_tools", "--apply")
        self.assertLess(output.index("App settings"), output.index("Applying saved Helium settings"))
        self.assertLess(output.index("Applying saved Helium settings"), output.index("Language packages"))
        self.assertIn("Helium: portable settings applied", output)
        self.assertIn("vimium export available for manual import", output)
        self.assertEqual(native.read_text(), '{"keyMappings": "map Z scrollDown"}')
        restored = json.loads(prefs.read_text())
        self.assertEqual(restored["helium"], profile["helium"])
        self.assertNotIn("sessions", restored)
        self.assertFalse((root / "Default/Secure Preferences").exists())

    def test_external_tools_failed_capture_preserves_inventory(self):
        self.rex_fixture()
        records = self.backup / "external_tools/backups"
        records.mkdir()
        old = records / "UVfile"
        old.write_text("important-tool\n")
        self.stub("uv", '[ "$1:$2" = tool:list ] && { [ -z "${FAIL_LIST:-}" ] || exit 7; }')
        self.invoke("backup", "external_tools", "--apply", ok=False, FAIL_LIST="1")
        self.assertEqual(old.read_text(), "important-tool\n")
        self.invoke("backup", "external_tools", "--apply")
        self.assertNotIn("important-tool", old.read_text())  # A successful empty inventory is valid.

    def test_external_restore_distinguishes_empty_missing_and_failed(self):
        records = self.backup / "external_tools/backups"
        records.mkdir()
        (records / "PNPMfile").write_text("# nothing installed\n")
        self.invoke("restore", "external_tools", "--apply")
        (records / "PNPMfile").write_text("a-tool\n")
        self.assertIn("pnpm is required", self.invoke("restore", "external_tools", "--apply", ok=False))
        self.stub("pnpm", '''
case "$1" in
root) printf '%s/bin\\n' "$HOME" ;;
list) [ -z "${FAIL_LIST:-}" ] && printf '[]\\n' ;;
add) printf '%s\\n' "$*" > "$HOME/installed" ;;
*) exit 1 ;;
esac''')
        self.stub("node", 'input=$(cat); [ "$input" = "[]" ]')
        (self.home / "bin").mkdir()
        self.invoke("restore", "external_tools", "--apply", ok=False, FAIL_LIST="1")
        self.assertFalse((self.home / "installed").exists())
        self.invoke("restore", "external_tools", "--apply")
        self.assertEqual((self.home / "installed").read_text().strip(), "add --global a-tool")

    def test_mac_replays_preferences_without_recents_and_saves_rollback(self):
        mac = self.backup / "mac_system"
        state = self.root / "defaults"
        state.mkdir()
        self.stub("sw_vers", "echo 26.1")
        self.stub("sudo", "exit 0")
        self.stub("killall", "exit 0")
        self.stub("defaults", '''
import os, plistlib, sys
from pathlib import Path
root = Path(os.environ['FIXTURE'])/'defaults'; command, *args = sys.argv[1:]
if command == 'domains':
    print(', '.join(f.stem for f in root.glob('*.plist'))); sys.exit()
domain, *args = args; path = root/(domain+'.plist')
data = plistlib.loads(path.read_bytes()) if path.exists() else {}
if command == 'export':
    if not path.exists(): sys.exit(1)
    sys.stdout.buffer.write(path.read_bytes())
elif command == 'import':
    if domain == os.getenv('FAIL_IMPORT'): sys.exit(1)
    path.write_bytes(Path(args[0]).read_bytes())
elif command == 'write':
    key, kind, value = args
    data[key] = {'-bool': lambda: value == 'true', '-int': lambda: int(value), '-float': lambda: float(value)}.get(kind, lambda: value)()
    path.write_bytes(plistlib.dumps(data))
elif command == 'read':
    if args[0] not in data: sys.exit(1)
    v = data[args[0]]; print(int(v) if isinstance(v, bool) else f'{v:g}' if isinstance(v, float) else v)
else:
    sys.exit(9)
''', python=True)
        domains = subprocess.check_output(["/bin/bash", "-c", 'source "$1"; printf "%s\\n" "${DOMAINS[@]}"', "bash", mac / "lib/domains.sh"], text=True).splitlines()
        for domain in domains:
            (state / f"{domain}.plist").write_bytes(plistlib.dumps({}))
        finder = state / "com.apple.finder.plist"
        screenshots = state / "com.apple.screencapture.plist"
        screenshot_dir = self.home / "Pictures/My Screenshots"
        finder.write_bytes(plistlib.dumps(dict(ShowPathbar=False, FXRecentFolders=["old"])))
        screenshots.write_bytes(plistlib.dumps(dict(location=str(screenshot_dir))))
        favorites = self.home / "Library/Application Support/com.apple.sharedfilelist/com.apple.LSSharedFileList.FavoriteItems.sfl4"
        favorites.parent.mkdir(parents=True)
        old_pins = plistlib.dumps({"test-pins": ["keep"]})
        favorites.write_bytes(old_pins)
        self.invoke("backup", "mac_system", "--apply")
        self.assertNotIn("FXRecentFolders", plistlib.loads((mac / "backups/com.apple.finder.plist").read_bytes()))
        original = plistlib.dumps(dict(ShowPathbar=True, FXRecentFolders=["fresh"], keepOnTarget=True))
        finder.write_bytes(original)
        favorites.write_bytes(plistlib.dumps({"new": True}))
        self.invoke("restore", "mac_system")
        self.assertEqual(finder.read_bytes(), original)
        self.invoke("restore", "mac_system", "--apply")
        expected = plistlib.loads(finder.read_bytes())
        self.assertEqual(expected["FXRecentFolders"], ["fresh"])
        self.assertTrue(expected["keepOnTarget"])
        self.assertFalse(expected["ShowPathbar"])
        self.assertTrue(screenshot_dir.is_dir())
        self.assertEqual(favorites.read_bytes(), old_pins)
        rollback, = self.home.glob(".local/state/dotfiles/mac-restore/*/com.apple.finder.plist")
        self.assertEqual(rollback.read_bytes(), original)
        self.invoke("restore", "mac_system", "--apply", ok=False, FAIL_IMPORT="com.apple.finder")
        before = finder.read_bytes()
        (mac / "backups/com.apple.finder.plist").write_text("invalid plist")
        self.invoke("restore", "mac_system", "--apply", ok=False)
        self.assertEqual(finder.read_bytes(), before)


if __name__ == "__main__":
    unittest.main()
