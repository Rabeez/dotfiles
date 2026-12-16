import importlib.util
import json
import os
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("patch_pi_mcp", ROOT / "scripts/lib/patch_pi_mcp.py")
patch = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(patch)
HOST = Path(os.environ.get("PI_MCP_TEST_HOST",
    "/opt/homebrew/opt/pi-coding-agent/libexec/lib/node_modules/@earendil-works/pi-coding-agent"))


@unittest.skipUnless((HOST / "package.json").exists(), "requires installed Pi host fixture")
class PatchMcpTests(unittest.TestCase):
    def setUp(self):
        self.meta = json.loads((HOST / "package.json").read_text())
        self.paths = patch.REVIEWED[self.meta["version"]]
        self.bundle = next(name for name in self.paths if name != patch.SOURCE)

    def fixture(self, root):
        (root / "package.json").write_text(json.dumps(self.meta))
        for name in self.paths:
            edits = patch.PATCHES[patch.SOURCE if name == patch.SOURCE else "bundle"]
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
            originals = {name: (root / name).read_bytes() for name in self.paths}
            self.assertEqual(patch.patch_package(root, check=True), 2)
            self.assertEqual({name: (root / name).read_bytes() for name in self.paths}, originals)
            self.assertEqual(patch.patch_package(root), 2)
            self.assertEqual(patch.patch_package(root), 0)
            for name in self.paths:
                source = (root / name).read_text()
                self.assertIn('local-mcp/status-request/v1', source)
                self.assertIn('toolCount:', source)

    def test_unknown_bundle_never_partially_changes_source(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            self.fixture(root)
            original = (root / patch.SOURCE).read_bytes()
            with (root / self.bundle).open("a") as file:
                file.write("\n// unknown owner change\n")
            with self.assertRaises(ValueError):
                patch.patch_package(root)
            self.assertEqual((root / patch.SOURCE).read_bytes(), original)

    def test_new_host_version_is_rejected_without_writes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            self.fixture(root)
            (root / "package.json").write_text(json.dumps({**self.meta, "version": "999.0.0"}))
            originals = {name: (root / name).read_bytes() for name in self.paths}
            with self.assertRaisesRegex(ValueError, "only reviewed Pi versions"):
                patch.patch_package(root)
            self.assertEqual({name: (root / name).read_bytes() for name in self.paths}, originals)


if __name__ == "__main__":
    unittest.main()
