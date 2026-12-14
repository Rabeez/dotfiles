"""Patch regression tests; requires the installed, pinned pi-lsp package.

Run: PATH=/opt/homebrew/bin:$PATH python3 -m unittest scripts/tests/test_patch_pi_lsp.py -v
The integration harness uses actual LSP JSON-RPC processes, not a model.
"""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

spec = importlib.util.spec_from_file_location(
    "patch_pi_lsp", Path(__file__).resolve().parents[1] / "lib/patch_pi_lsp.py"
)
patch = importlib.util.module_from_spec(spec)
spec.loader.exec_module(patch)
AGENT = Path(os.environ.get("PI_CODING_AGENT_DIR", os.environ.get("PI_AGENT_DIR", Path.home() / ".pi/agent")))
PACKAGE = AGENT / "npm/node_modules/pi-lsp"


@unittest.skipUnless(PACKAGE.is_dir(), "install pi-lsp@0.1.7 first")
class PatchTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="pi-lsp-patch-")
        self.addCleanup(self.tmp.cleanup)
        self.package = Path(self.tmp.name) / "pi-lsp"
        shutil.copytree(PACKAGE / "extensions", self.package / "extensions")
        shutil.copyfile(PACKAGE / "package.json", self.package / "package.json")
        (self.package / "node_modules").symlink_to(PACKAGE.parent, target_is_directory=True)
        for name in patch.PATCHES:
            source = (self.package / name).read_text()
            source = patch.upstream_source(name, source)
            self.assertEqual(patch.digest(source), patch.HASHES[name])
            (self.package / name).write_text(source)

    def test_idempotent_and_reinstall(self):
        self.assertEqual(patch.patch_package(self.package), 3)
        first = {name: (self.package / name).read_bytes() for name in patch.PATCHES}
        self.assertEqual(patch.patch_package(self.package), 0)
        self.assertEqual(first, {name: (self.package / name).read_bytes() for name in patch.PATCHES})
        for name, edits in patch.PATCHES.items():
            (self.package / name).write_text(patch.transform(first[name].decode(), edits, reverse=True))
        self.assertEqual(patch.patch_package(self.package), 3)
        self.assertEqual(first, {name: (self.package / name).read_bytes() for name in patch.PATCHES})

    def test_migrate_legacy_patch(self):
        for name, edits in patch.LEGACY_PATCHES.items():
            source = (self.package / name).read_text()
            (self.package / name).write_text(patch.transform(source, edits))
        self.assertEqual(patch.patch_package(self.package), 1)
        self.assertEqual(patch.patch_package(self.package), 0)
        for name in patch.PATCHES:
            self.assertEqual(patch.digest(patch.upstream_source(name, (self.package / name).read_text())),
                             patch.HASHES[name])

    def test_migrate_previous_snapshot_patch(self):
        for name, edits in patch.PRE_REFRESH_PATCHES.items():
            source = (self.package / name).read_text()
            (self.package / name).write_text(patch.transform(source, edits))
        self.assertEqual(patch.patch_package(self.package), 1)
        self.assertEqual(patch.patch_package(self.package), 0)

    def test_luals_completion_patch_is_exact_and_idempotent(self):
        installed = Path.home() / ".local/share/nvim/mason/packages/lua-language-server"
        if not installed.is_dir():
            self.skipTest("Mason LuaLS not installed")
        package = Path(self.tmp.name) / "lua-language-server"
        originals = {}
        for name, (expected, edits) in patch.LUALS_PATCHES.items():
            text = (installed / name).read_text()
            if patch.digest(text) != expected:
                text = patch.transform(text, edits, reverse=True)
            self.assertEqual(patch.digest(text), expected)
            originals[name] = text
            target = package / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(text)
        last = next(reversed(originals))
        (package / last).write_text("-- unknown provider source\n")
        with self.assertRaises(ValueError):
            patch.patch_luals(package)
        first = next(iter(originals))
        self.assertEqual((package / first).read_text(), originals[first])
        (package / last).write_text(originals[last])
        self.assertEqual(patch.patch_luals(package), len(originals))
        self.assertEqual(patch.patch_luals(package), 0)

    def test_wrong_version_and_source_fail_without_partial_writes(self):
        metadata = json.loads((self.package / "package.json").read_text())
        metadata["version"] = "0.1.8"
        (self.package / "package.json").write_text(json.dumps(metadata))
        with self.assertRaisesRegex(ValueError, "Only pi-lsp"):
            patch.patch_package(self.package)
        metadata["version"] = "0.1.7"
        (self.package / "package.json").write_text(json.dumps(metadata))
        (self.package / "extensions/_shared/trust.ts").write_text("// drift\n")
        with self.assertRaises(ValueError):
            patch.patch_package(self.package)
        self.assertEqual(patch.digest((self.package / "extensions/pi-lsp/index.ts").read_text()),
                         patch.HASHES["extensions/pi-lsp/index.ts"])

    def test_patched_source_drift_is_not_hidden_by_idempotence(self):
        patch.patch_package(self.package)
        target = self.package / "extensions/_shared/config.ts"
        target.write_text(target.read_text() + "\n// unexpected edit\n")
        with self.assertRaises(ValueError):
            patch.patch_package(self.package)

    def test_lsp_protocol_and_real_servers(self):
        patch.patch_package(self.package)
        subprocess.run(
            ["node", str(Path(__file__).with_name("pi_lsp_harness.cjs")), str(self.package), str(AGENT)],
            check=True, timeout=180,
        )

    def test_patched_typescript(self):
        patch.patch_package(self.package)
        config = {
            "compilerOptions": {
                "target": "ES2022", "module": "ESNext", "moduleResolution": "Bundler",
                "strict": True, "noEmit": True, "skipLibCheck": True,
                "esModuleInterop": True, "types": ["node"],
                "typeRoots": [str(AGENT / "node_modules/@types")],
                "baseUrl": str(AGENT),
                "paths": {
                    "@earendil-works/pi-coding-agent": ["node_modules/@earendil-works/pi-coding-agent/dist/index.d.ts"],
                    "@earendil-works/pi-tui": ["node_modules/@earendil-works/pi-tui/dist/index.d.ts"],
                    "typebox": ["npm/node_modules/@heyhuynhgiabuu/pi-diff/node_modules/typebox/build/index.d.mts"],
                },
            },
            "include": ["extensions/**/*.ts"],
        }
        (self.package / "tsconfig.json").write_text(json.dumps(config))
        subprocess.run(
            ["node", str(AGENT / "node_modules/typescript/bin/tsc"), "-p", str(self.package)],
            check=True, timeout=60,
        )


if __name__ == "__main__":
    unittest.main()
