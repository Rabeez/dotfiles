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


# Keep encoded pixels out of line composition, selection and frame comparisons.
# The original strings still belong to Pi's Image components. A frame borrows
# only visible payloads; the terminal's existing byte/count LRU stays in charge.
FRAME = r"""const frameImages = new Map();
const compactImage = this.imageProtocol !== "kitty" ? undefined : (line) => {
    const start = line.indexOf("\x1b_Ga=T,");
    if (start < 0) return line;
    const separator = line.indexOf(";", start);
    const end = line.lastIndexOf("\x1b\\");
    if (separator < 0 || end - separator <= 4096) return line;
    const header = line.slice(start, separator);
    if (!header.endsWith(",m=1")) return line;
    const last = line.lastIndexOf("\x1b_G", end);
    if (!line.startsWith("\x1b_Gm=0;", last)) return line;
    const short = header.slice(0, -4);
    const placement = getKittyImagePlacement(short + ";\x1b\\");
    if (!placement) return line;
    const key = placement.transmissionGeneration;
    frameImages.set(key, { line, separator, end, bytes: end + 2 - start });
    return line.slice(0, start) + short + ";@" + key + line.slice(end);
};
const restoreImage = commands => commands.replace(/;@(\d+)(?=\x1b\\)/g, (tag, key) => {
    const source = frameImages.get(Number(key));
    return source ? ",m=1" + source.line.slice(source.separator, source.end) : tag;
});
"""


def frame_edits(bundle):
    def js(text):
        return text.replace(", ", ",") if bundle else text

    def argument(call, name):
        return js(call), js(call[:-1] + ", " + name + ")")

    measure = js("entries.map((entry, index)") + ("=>measureHeight(" if bundle else " => measureHeight(")
    # A stretch stack with an assigned height never uses the measured heights.
    # Measuring anyway calls render() on the entire transcript and dock twice.
    layout = [
        (measure, '(height !== undefined && node.align === "stretch") ? [] : ' + measure),
        argument("function renderLayoutFrame(root, width, height, requestRender, reusableOutput)", "compactImage"),
        argument("paintBox(rootBox, lines, safeWidth)", "compactImage"),
        argument("function paintBox(box, screen, totalWidth)", "compactImage"),
        argument("paintBox(child, screen, totalWidth)", "compactImage"),
        ("sourceLine.replace(OSC133_ZONE_PREFIX", "(compactImage ? compactImage(sourceLine) : sourceLine).replace(OSC133_ZONE_PREFIX"),
        ("cropKittyImageLine(imageLine,", "cropKittyImageLine(compactImage ? compactImage(imageLine) : imageLine,"),
    ]
    first = "let nextLayout=" if bundle else "let nextLayout = "
    first += js("renderLayoutFrame(root, width, height, requestViewRender, reusableOutput)")
    draw = BUNDLE_PLACE if bundle else PLACE
    size = "transmissionBytes:placement.transmissionBytes" if bundle else "transmissionBytes: placement.transmissionBytes"
    screen = [
        (first, FRAME + first[:-1] + ", compactImage)"),
        argument("renderLayoutFrame(root, width, height, requestViewRender, nextLayout.renderCache)", "compactImage"),
        ("prepareKittyScreen(screen)" + ("{" if bundle else " {"), "prepareKittyScreen(screen, frameImages) {"),
        ("this.prepareKittyScreen(screen)", "this.prepareKittyScreen(screen, frameImages)"),
        (size, "transmissionBytes: frameImages.get(placement.transmissionGeneration)?.bytes ?? placement.transmissionBytes"),
        (draw, draw.replace("${image.commands}", "${restoreImage(image.commands)}")),
    ]
    return layout, screen


LAYOUT, SCREEN = frame_edits(False)
FRAME_PATCHES = {
    TUI + "layout.js": LAYOUT,
    TUI + "tui-alt-screen.js": SCREEN,
    BUNDLE_DIR: [edit for group in frame_edits(True) for edit in group],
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
        frame = FRAME_PATCHES.get(key, [])
        # The frame pass extends the previously patched Kitty draw statement.
        # Normalize it before checking compatibility with the older stages.
        if frame and frame[0][1] in updated:
            updated = transform(updated, frame, reverse=True)
        for stage in (edits, SCROLLBAR_PATCHES.get(key, []), frame):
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
