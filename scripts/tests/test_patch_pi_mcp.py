import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("patch_pi_mcp", ROOT / "scripts/lib/patch_pi_mcp.py")
patch = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(patch)
HOST = Path("/opt/homebrew/Cellar/pi-coding-agent/1.6.1/libexec/lib/node_modules/@earendil-works/pi-coding-agent")


@unittest.skipUnless((HOST / patch.BUNDLE).exists(), "requires reviewed Pi 1.6.1 host fixture")
class PatchMcpTests(unittest.TestCase):
    def fixture(self, root):
        (root / "package.json").write_text(json.dumps({"name": "@earendil-works/pi-coding-agent", "version": "1.6.1"}))
        for name, edits in patch.PATCHES.items():
            source = (HOST / name).read_text()
            if 'local-mcp/status/v1' in source:
                source = patch.transform(source, edits, reverse=True)
            target = root / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(source)

    def test_exact_sources_patch_once_and_are_idempotent(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            self.fixture(root)
            self.assertEqual(patch.patch_package(root), 2)
            self.assertEqual(patch.patch_package(root), 0)
            for name in patch.PATCHES:
                source = (root / name).read_text()
                self.assertIn('local-mcp/status-request/v1', source)
                self.assertIn('toolCount:', source)

    def test_unknown_bundle_never_partially_changes_source(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            self.fixture(root)
            original = (root / patch.SOURCE).read_bytes()
            with (root / patch.BUNDLE).open("a") as file:
                file.write("\n// unknown owner change\n")
            with self.assertRaises(ValueError):
                patch.patch_package(root)
            self.assertEqual((root / patch.SOURCE).read_bytes(), original)

    def test_new_host_version_is_rejected_without_writes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            self.fixture(root)
            (root / "package.json").write_text('{"name":"@earendil-works/pi-coding-agent","version":"1.6.2"}')
            with self.assertRaises(ValueError):
                patch.patch_package(root)


if __name__ == "__main__":
    unittest.main()
