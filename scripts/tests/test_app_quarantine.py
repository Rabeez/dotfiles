"""Exercise backup and restore without assessing or modifying installed apps."""
# ruff: noqa: PT009  # Standard-library unittest assertions.
import importlib.util
import json
import plistlib
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / "backup_system/external_tools/app-quarantine.py"
SPEC = importlib.util.spec_from_file_location("app_quarantine", SCRIPT)
quarantine = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(quarantine)


class Quarantine(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.app = self.root / "Folder/Fixture.app"
        contents = self.app / "Contents"
        contents.mkdir(parents=True)
        (contents / "Info.plist").write_bytes(plistlib.dumps({"CFBundleIdentifier": "org.example.fixture"}))
        self.manifest = self.root / "app-quarantine.json"
        self.enterContext(patch.object(quarantine, "MANIFEST", self.manifest))
        self.enterContext(patch.object(quarantine, "roots", return_value=(self.root,)))
        self.digest = "a" * 40
        self.additional_issue = ""
        self.sources = ""
        self.calls = []
        self.enterContext(patch.object(quarantine, "run", side_effect=self.command))

    def command(self, *args):
        self.calls.append(args)
        match Path(args[0]).name, args[1]:
            case "spctl", _:
                return 3, f"{args[-1]}: rejected\n{self.sources}"
            case "codesign", "-dv":
                return 0, f"Signature=adhoc\nCDHash={self.digest}\n"
            case "codesign", "--verify":
                return 0, ""
            case "syspolicy_check", _:
                return 70, ("Adhoc Signed App\n    Severity: Warning\n\nNotary Ticket Missing\n"
                            "    File: Fixture.app\n    Severity: Fatal\n" + self.additional_issue)
            case "xattr", "-p" | "-drs":
                return 0, ""
            case _:
                raise AssertionError(args)

    def test_preview_then_capture_and_restore_exact_build(self):
        (self.root / "Linked.app").symlink_to(self.app)
        (self.app / "Contents/Nested.app").mkdir()
        quarantine.capture(False)
        self.assertFalse(self.manifest.exists())
        quarantine.capture(True)
        self.assertEqual(json.loads(self.manifest.read_text()), [[
            "Folder/Fixture.app", "org.example.fixture", self.digest,
        ]])
        self.assertFalse(any("-drs" in args for args in self.calls))
        quarantine.restore(False)
        self.assertFalse(any("-drs" in args for args in self.calls))
        self.digest = "b" * 40
        quarantine.restore(True)
        self.assertFalse(any("-drs" in args for args in self.calls))
        self.digest = "a" * 40
        quarantine.restore(True)
        self.assertIn(("/usr/bin/xattr", "-drs", "com.apple.quarantine", str(self.app)), self.calls)

    def test_other_rejections_and_app_store_not_included(self):
        self.additional_issue = "\nBad Load Command\n    File: broken.dylib\n    Severity: Fatal\n"
        self.assertIsNone(quarantine.assess((self.app, self.app.name))[1])
        self.additional_issue = ""
        self.sources = "source=revoked certificate\n"
        self.assertIsNone(quarantine.assess((self.app, self.app.name))[1])
        receipt = self.app / "Contents/_MASReceipt/receipt"
        receipt.parent.mkdir()
        receipt.touch()
        self.calls.clear()
        self.assertEqual(quarantine.assess((self.app, self.app.name)), ("App Store (skipped)", None))
        self.assertEqual(self.calls, [])
