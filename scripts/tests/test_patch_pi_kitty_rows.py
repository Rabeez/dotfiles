import json
import tempfile
import unittest
from pathlib import Path

from scripts.lib import patch_pi_kitty_rows as patch


class KittyRowsTest(unittest.TestCase):
    def test_version_and_chunk_name_do_not_gate_matching_renderer(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "package.json").write_text(json.dumps({
                "name": "@earendil-works/pi-coding-agent", "version": "42.0.0",
            }))
            bundle = root / patch.BUNDLE_DIR / "new-build-name.js"
            originals = {}
            for key, edits in patch.PATCHES.items():
                file = bundle if key == patch.BUNDLE_DIR else root / key
                file.parent.mkdir(parents=True, exist_ok=True)
                text = "\n".join(before for before, _ in [*edits, *patch.SCROLLBAR_PATCHES.get(key, [])])
                for before, _ in patch.FRAME_PATCHES.get(key, []):
                    if before not in (patch.PLACE, patch.BUNDLE_PLACE):
                        text += "\n" + before
                if file == bundle:
                    text += "\nscreen.some(isImageLine)"
                file.write_text(text)
                originals[file] = text

            assert patch.patch_package(root, check=True) == len(originals)
            assert {file: file.read_text() for file in originals} == originals
            bundle.write_text(originals[bundle].replace("screen[box.rect.y]=cropped", "changed"))
            with self.assertRaisesRegex(ValueError, "compositor changed"):  # noqa: PT027 - standard-library tests
                patch.patch_package(root)
            for file, text in originals.items():
                if file != bundle:
                    assert file.read_text() == text
            bundle.write_text(originals[bundle])
            assert patch.patch_package(root) == len(originals)
            assert patch.patch_package(root) == 0
            for key, edits in patch.SCROLLBAR_PATCHES.items():
                file = bundle if key == patch.BUNDLE_DIR else root / key
                file.write_text(patch.transform(file.read_text(), edits, reverse=True))
            assert patch.patch_package(root) == len(patch.SCROLLBAR_PATCHES)
            assert patch.patch_package(root) == 0
