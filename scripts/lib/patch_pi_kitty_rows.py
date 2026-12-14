"""Fix Kitty image rows when Pi still uses the affected compositor."""
import json
import sys
from pathlib import Path

TUI = "node_modules/@earendil-works/pi-tui/dist/"
BUNDLE_DIR = "dist/bundle/chunks/"
# Kitty transmits the placement in one command or a contiguous series of
# chunks. Keep those bytes out of every visible-column slicing operation.
SPLIT = r"""function splitKittyRow(line) {
    const match = /(?:\x1b_G[^\x1b]*\x1b\\)+/.exec(line);
    if (!match) return undefined;
    const prefix = line.slice(0, match.index);
    return { column: visibleWidth(prefix), commands: match[0], text: prefix + line.slice(match.index + match[0].length) };
}
"""
COMPOSITE = """    const baseImage = splitKittyRow(baseLine);
    const overlayImage = splitKittyRow(overlayLine);
    if (!baseImage && isImageLine(baseLine)) return baseLine;
    if (baseImage || overlayImage) {
        const text = compositeTuiLine(baseImage?.text ?? baseLine, overlayImage?.text ?? overlayLine,
            startCol, overlayWidth, totalWidth);
        const image = overlayImage ?? baseImage;
        const column = image.column + (overlayImage ? startCol : 0);
        return sliceByColumn(text, 0, column, true) + image.commands + sliceByColumn(text, column, totalWidth - column, true);
    }
"""
CROP = 'screen[box.rect.y] = compositeTuiLine(screen[box.rect.y] ?? "", cropped, box.rect.x, box.rect.width, totalWidth);'
TEXT = 'splitKittyRow(preparedKittyScreen.lines[row] ?? "")?.text ?? preparedKittyScreen.lines[row] ?? ""'
PLACE = r"""const image = splitKittyRow(preparedKittyScreen.lines[row] ?? "");
                if (image) buffer += `\x1b[${row + 1};${image.column + 1}H${image.commands}`;"""
BUNDLE_PLACE = r"""{if(!fullRedraw&&!imagesNeedRedraw&&screen[row]===this.previousScreen[row])continue;let image=splitKittyRow(preparedKittyScreen.lines[row]??"");if(image)buffer+=`\x1B[${row+1};${image.column+1}H${image.commands}`}"""
ANCHOR = "function compositeTuiLine(baseLine,overlayLine,startCol,overlayWidth,totalWidth){"
BUNDLE_TEXT_DRAW = r"""buffer+=`\x1B[${row+1};1H${preparedKittyScreen.lines[row]??""}`"""

PATCHES = {
    TUI + "tui.js": [
        ("/** Composite overlay content into a terminal line at a fixed column. */", "export " + SPLIT + "/** Composite overlay content into a terminal line at a fixed column. */"),
        ("    if (isImageLine(baseLine))\n        return baseLine;\n", COMPOSITE),
    ],
    TUI + "layout.js": [
        ("if (box.rect.x === 0 && box.rect.width >= totalWidth)\n                    screen[box.rect.y] = cropped;", CROP),
    ],
    TUI + "tui-alt-screen.js": [
        ("CURSOR_MARKER, compositeTuiLine, dispatchMouseEvent", "CURSOR_MARKER, compositeTuiLine, splitKittyRow, dispatchMouseEvent"),
        (r"""                if (isImageLine(preparedKittyScreen.lines[row] ?? ""))
                    continue;
                buffer += `\x1b[${row + 1};1H${preparedKittyScreen.lines[row] ?? ""}`;""",
         r"""                buffer += `\x1b[${row + 1};1H${""" + TEXT + "}`;"),
        (r"""if (!isImageLine(preparedKittyScreen.lines[row] ?? ""))
                    continue;
                buffer += `\x1b[${row + 1};1H${preparedKittyScreen.lines[row] ?? ""}`;""", PLACE),
    ],
    BUNDLE_DIR: [
        (ANCHOR + "if(isImageLine(baseLine))return baseLine;", SPLIT + ANCHOR + COMPOSITE),
        ("box.rect.x===0&&box.rect.width>=totalWidth&&(screen[box.rect.y]=cropped)", CROP.rstrip(";")),
        ('||isImageLine(preparedKittyScreen.lines[row]??"")||(' + BUNDLE_TEXT_DRAW + ");",
         "||(" + BUNDLE_TEXT_DRAW.replace('preparedKittyScreen.lines[row]??""', TEXT) + ");"),
        ('!fullRedraw&&!imagesNeedRedraw&&screen[row]===this.previousScreen[row]||isImageLine(preparedKittyScreen.lines[row]??"")&&(' + BUNDLE_TEXT_DRAW + ")", BUNDLE_PLACE),
    ],
}


# The scrollbar is painted separately, after its scroll view's image row.
# Paint its cell on the text-only row and leave Kitty placement untouched.
SCROLLBAR_ANCHOR = "function replaceScrollbarCell(line, column, totalWidth, replacement, preserveTargetBackground) {"
SCROLLBAR = """    const image = splitKittyRow(line);
    if (image) {
        const text = replaceScrollbarCell(image.text, column, totalWidth, replacement, preserveTargetBackground);
        return sliceByColumn(text, 0, image.column, true) + image.commands + sliceByColumn(text, image.column, totalWidth - image.column, true);
    }
"""
SCROLLBAR_PATCHES = {
    TUI + "layout.js": [
        (SCROLLBAR_ANCHOR + "\n", SCROLLBAR_ANCHOR + "\n" + SCROLLBAR),
        ("CURSOR_MARKER, compositeTuiLine }", "CURSOR_MARKER, compositeTuiLine, splitKittyRow }"),
    ],
    BUNDLE_DIR: [(
        SCROLLBAR_ANCHOR.replace(", ", ",").replace(" {", "{") + "if(isImageLine(line))",
        SCROLLBAR_ANCHOR + "\n" + SCROLLBAR + "if(isImageLine(line))",
    )],
}


def transform(text, edits, reverse=False):
    for before, after in reversed(edits) if reverse else edits:
        old, new = (after, before) if reverse else (before, after)
        if text.count(old) != 1:
            raise ValueError("Expected one occurrence of each Kitty compositor anchor")
        text = text.replace(old, new, 1)
    return text


def find_bundle(root):
    # Bun changes chunk names even when the renderer itself is unchanged.
    candidates = []
    for path in (root / BUNDLE_DIR).glob("*.js"):
        text = path.read_text()
        if "function compositeTuiLine(" in text and "screen.some(isImageLine)" in text:
            candidates.append(path)
    if len(candidates) != 1:
        raise ValueError("Cannot identify a unique bundled Kitty compositor")
    return candidates[0]


def patch_package(root, check=False):
    root = Path(root)
    meta = json.loads((root / "package.json").read_text())
    if meta.get("name") != "@earendil-works/pi-coding-agent":
        raise ValueError("Not a Pi coding agent package")
    pending = {}
    for key, edits in PATCHES.items():
        file = find_bundle(root) if key == BUNDLE_DIR else root / key
        text = file.read_text()
        updated = text
        for stage in (edits, SCROLLBAR_PATCHES.get(key, [])):
            if not stage:
                continue
            try:
                # Check the patched form first: some original anchors are
                # prefixes of their replacements.
                transform(updated, stage, reverse=True)
            except ValueError:
                try:
                    updated = transform(updated, stage)
                except ValueError as error:
                    raise ValueError(f"Kitty compositor changed in {file.relative_to(root)}; no files patched") from error
        if updated != text:
            pending[file] = updated
    if not check:
        for file, text in pending.items():
            file.write_text(text)
    return len(pending)


if __name__ == "__main__":
    try:
        check = sys.argv[1] == "--check"
        count = patch_package(sys.argv[2] if check else sys.argv[1], check)
        print("Pi Kitty row fix: compatible" if check else f"Pi Kitty row fix: {count} files updated")
    except (ValueError, OSError, IndexError) as error:
        sys.exit(str(error))
