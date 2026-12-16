"""Helium migration contracts; never write to the live profile or Cocoa domain."""
# ruff: noqa: PT009, PT027  # Standard-library unittest assertions.

import contextlib
import importlib.util
import io
import json
import plistlib
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / "backup_system/external_tools/helium.py"
spec = importlib.util.spec_from_file_location("helium", SCRIPT)
helium = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helium)


class Helium(unittest.TestCase):
    def setUp(self):
        work = self.enterContext(tempfile.TemporaryDirectory())
        self.home = Path(work) / "home"
        self.snapshot = Path(work) / "net.imput.helium.plist"
        self.enterContext(patch.object(Path, "home", return_value=self.home))
        self.enterContext(patch.object(helium, "SNAPSHOT", self.snapshot))
        self.running = self.enterContext(patch.object(helium, "running", return_value=False))
        self.enterContext(contextlib.redirect_stdout(io.StringIO()))
        self.root = helium.profile_root()
        self.profile = self.root / "Default/Preferences"
        self.secure = self.root / "Default/Secure Preferences"
        self.local = self.root / "Local State"

    def test_capture_allowlist_and_keep_previous_snapshot_on_failure(self):
        helium.write_json(self.profile, {
            "helium": {"browser": {"layout": 2, "open_tab_urls": ["private.local"]}},
            "browser": {"window_placement": {"top": 100}},
            "sessions": {"event_log": ["private.local"]},
            "extensions": {"theme": {"pack": "/Users/person/theme"}},
            "signin": {"username": "private@example.net"},
        })
        helium.write_json(self.secure, {
            "pinned_tabs": [{"url": "private.local"}],
            "protection": {"super_mac": "machine-bound"},
            "extensions": {"settings": {
                "a" * 32: {"location": 1, "from_webstore": True, "manifest": {"key": "secret"}},
                "b" * 32: {"location": 1, "from_webstore": True, "manifest": {"theme": {}}},
                "c" * 32: {"location": 4, "from_webstore": False},
            }},
        })
        helium.write_json(self.local, {"helium": {"widevine_consent": True}, "profile": {"last_used": "work"}})
        self.assertEqual(helium.capture(False), 0)
        self.assertFalse(self.snapshot.exists())
        with patch.object(helium, "mac_preferences", return_value={
            "SUEnableAutomaticChecks": False, "LastRunAppBundlePath": "/private/path",
        }):
            self.assertEqual(helium.capture(True), 0)
        original = self.snapshot.read_bytes()
        self.assertEqual(plistlib.loads(original), {
            "version": 1, "macOS": {"SUEnableAutomaticChecks": False},
            "preferences": {"helium": {"browser": {"layout": 2}}},
            "localState": {"helium": {"widevine_consent": True}},
            "webStoreExtensions": ["a" * 32],
        })
        self.profile.write_text("{broken", encoding="utf-8")
        with self.assertRaises(json.JSONDecodeError):
            helium.capture(True)
        self.profile.unlink()
        with self.assertRaises(FileNotFoundError):
            helium.capture(True)
        self.assertEqual(helium.capture(True, if_present=True), 0)
        self.assertEqual(self.snapshot.read_bytes(), original)

    def test_capture_auto_catppuccin_recipe_and_print_install_order(self):
        switcher, mocha, latte = helium.AUTO_CATPPUCCIN
        helium.write_json(self.profile, {"extensions": {"theme": {"id": latte}}})
        helium.write_json(self.local, {})
        store = {"location": 1, "from_webstore": True}
        settings = {
            switcher: store,
            mocha: store | {"manifest": {"theme": {}}, "disable_reasons": [1, 134217728]},
            latte: store | {"manifest": {"theme": {}}},
        }
        with patch.object(helium, "mac_preferences", return_value={}):
            helium.write_json(self.secure, {"extensions": {"settings": settings}})
            self.assertEqual(helium.capture(True), 0)
            snapshot = helium.load_snapshot()
            self.assertEqual(snapshot["themeSetup"], helium.THEME_RECIPE)
            self.assertEqual(snapshot["webStoreExtensions"], [switcher])
            self.assertEqual(snapshot["preferences"], {})
            with contextlib.redirect_stdout(io.StringIO()) as output:
                helium.show_extensions()
            self.assertEqual(output.getvalue().splitlines(), [
                f"https://chromewebstore.google.com/detail/{item}" for item in (switcher, mocha, latte)
            ])
            del settings[mocha]
            helium.write_json(self.secure, {"extensions": {"settings": settings}})
            self.assertEqual(helium.capture(True), 0)
            self.assertNotIn("themeSetup", helium.load_snapshot())

    def test_bootstrap_fresh_and_existing_profiles(self):
        self.snapshot.write_bytes(plistlib.dumps({
            "version": 1, "macOS": {"SUEnableAutomaticChecks": False},
            "preferences": {"helium": {"browser": {"layout": 2}}},
            "localState": {"browser": {"enabled_labs_experiments": ["a@1"]}},
            "webStoreExtensions": [],
        }))
        self.assertEqual(helium.bootstrap(False), 0)
        self.assertFalse(self.root.exists())
        self.running.return_value = True
        self.assertEqual(helium.bootstrap(True), helium.CLOSED_REQUIRED)
        self.assertFalse(self.root.exists())
        self.running.return_value = False
        with patch.object(helium, "restore_mac") as native:
            self.assertEqual(helium.bootstrap(True), 0)
            native.assert_called_once_with({"SUEnableAutomaticChecks": False})
        prefs = helium.read_json(self.profile)
        self.assertEqual(prefs["helium"]["browser"]["layout"], 2)
        self.assertEqual(prefs["browser"]["theme"]["color_scheme2"], 0)
        self.assertEqual(helium.read_json(self.local)["browser"]["enabled_labs_experiments"], ["a@1"])
        self.assertFalse(self.secure.exists())

        # Applying to an existing profile must not remove or create session data.
        session = {"pinned_tabs": [{"url": "local.test"}]}
        helium.write_json(self.secure, session)
        prefs["sessions"] = {"event_log": ["local-state"]}
        prefs["helium"]["browser"]["show_reload_button"] = True
        helium.write_json(self.profile, prefs)
        with patch.object(helium, "restore_mac"):
            self.assertEqual(helium.bootstrap(True), 0)
        self.assertEqual(helium.read_json(self.profile), prefs)
        self.assertEqual(helium.read_json(self.secure), session)

        # Restoring settings must not replace a theme the user installed.
        prefs["extensions"]["theme"]["id"] = "a" * 32
        prefs["extensions"]["theme"]["pack"] = "/local/theme"
        helium.write_json(self.profile, prefs)
        with patch.object(helium, "restore_mac"):
            self.assertEqual(helium.bootstrap(True), 0)
        self.assertEqual(helium.read_json(self.profile), prefs)

    def test_second_write_failure_restores_exact_prior_bytes(self):
        self.snapshot.write_bytes(plistlib.dumps({
            "version": 1, "macOS": {}, "preferences": {"helium": {"browser": {"layout": 2}}},
            "localState": {"browser": {"enabled_labs_experiments": ["fixture@1"]}},
            "webStoreExtensions": [],
        }))
        original = b'{\n  "private_runtime_state": true\n}\n'
        helium.atomic_write(self.local, original)
        write = helium.atomic_write

        def fail_on_preferences(path, data):
            if path == self.profile:
                raise OSError("fixture: second write failed")
            write(path, data)

        for preexisting in (True, False):
            with self.subTest(preexisting=preexisting):
                if preexisting:
                    helium.atomic_write(self.profile, original)
                else:
                    self.local.unlink()
                    self.profile.unlink()
                with (patch.object(helium, "atomic_write", side_effect=fail_on_preferences),
                      self.assertRaisesRegex(OSError, "second write failed")):
                    helium.bootstrap(True)
                for path in (self.local, self.profile):
                    if preexisting:
                        self.assertEqual(path.read_bytes(), original)
                    else:
                        self.assertFalse(path.exists())
                self.assertFalse(list(self.root.glob(".helium-restore-*")))

    def test_invalid_snapshot_or_export_never_writes_profile(self):
        self.snapshot.write_bytes(b"<plist><dict>")
        with self.assertRaises((helium.ExpatError, plistlib.InvalidFileException)):
            helium.bootstrap(True)
        self.assertFalse(self.root.exists())
        self.snapshot.write_bytes(plistlib.dumps({
            "version": 1, "macOS": {}, "preferences": {}, "localState": {}, "webStoreExtensions": [],
        }))
        native = self.snapshot.with_name("incoming.json")
        native.write_text('{"keyMappings": "map Z scrollDown"}')
        self.assertEqual(helium.save_export("vimium", native, False), 0)
        target = helium.export_path("vimium")
        self.assertFalse(target.exists())
        self.assertEqual(helium.save_export("vimium", native, True), 0)
        valid = target.read_bytes()
        native.write_text('{"browsingHistory": []}')
        with self.assertRaisesRegex(ValueError, "Not a recognizable"):
            helium.save_export("vimium", native, True)
        self.assertEqual(target.read_bytes(), valid)
        target.write_bytes(native.read_bytes())
        with self.assertRaisesRegex(ValueError, "Not a recognizable"):
            helium.bootstrap(True)
        self.assertFalse(self.root.exists())

    def test_real_native_domain_commands_merge_instead_of_replacing(self):
        live = {"LastRunAppBundlePath": "/Applications/Helium.app", "SUEnableAutomaticChecks": True}
        path = self.home / "Library/Preferences/net.imput.helium.plist"
        helium.atomic_write(path, plistlib.dumps(live, fmt=plistlib.FMT_BINARY))

        def defaults(argv, **_):
            action, domain, src = argv[1:]
            self.assertEqual(domain, helium.DOMAIN)
            if action == "export":
                return subprocess.CompletedProcess(argv, 0, path.read_bytes())
            self.assertEqual(action, "import")
            path.write_bytes(Path(src).read_bytes())
            return subprocess.CompletedProcess(argv, 0)

        with patch.object(subprocess, "run", side_effect=defaults):
            helium.restore_mac({"SUEnableAutomaticChecks": False})
        self.assertEqual(plistlib.loads(path.read_bytes()), live | {"SUEnableAutomaticChecks": False})

    def test_theme_preserves_unrelated_settings_and_never_overwrites_running_profile(self):
        with self.assertRaises(FileNotFoundError):
            helium.apply_theme(True)
        self.assertFalse(self.root.exists())
        helium.write_json(self.profile, {
            "extensions": {"theme": {"id": "store-theme", "pack": "/old"}, "commands": {"keep": True}},
            "helium": {"browser": {"layout": 2}},
            "browser": {"theme": {"color_scheme2": 2}},
        })
        old = self.profile.read_bytes()
        self.assertEqual(helium.apply_theme(False), 0)
        self.running.return_value = True
        self.assertEqual(helium.apply_theme(True), helium.CLOSED_REQUIRED)
        self.assertEqual(self.profile.read_bytes(), old)
        self.running.return_value = False
        self.assertEqual(helium.apply_theme(True), 0)
        prefs = helium.read_json(self.profile)
        self.assertEqual(prefs["extensions"], {
            "theme": {"id": "user_color_theme_id"}, "commands": {"keep": True},
        })
        self.assertEqual(prefs["helium"]["browser"]["layout"], 2)
        theme = prefs["browser"]["theme"]
        self.assertEqual(theme["color_scheme2"], 0)
        self.assertEqual(theme["user_color2"] & 0xFFFFFFFF, 0xFFE5D5FC)
        self.assertFalse(theme["follows_system_colors"])
        with patch.object(helium, "write_json") as write:
            self.assertEqual(helium.apply_theme(True), 0)
            write.assert_not_called()


if __name__ == "__main__":
    unittest.main()
