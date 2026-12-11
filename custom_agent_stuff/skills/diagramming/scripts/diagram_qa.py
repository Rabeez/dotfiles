"""Check a local DOT export at its intended embed width, using only stdlib and dot."""

import argparse
import json
import math
import shutil
import struct
import subprocess
import sys
import xml.etree.ElementTree as ET
from pathlib import Path


def render(dot, source, flags, fmt):
    result = subprocess.run(  # noqa: S603 -- local source and checked layout flags; no shell.
        [dot, *flags, f"-T{fmt}", str(source.resolve())],
        capture_output=True,
        timeout=30,
        check=False,
    )
    diagnostic = result.stderr.decode(errors="replace").strip()
    if result.returncode:
        raise ValueError(diagnostic or f"Graphviz exited {result.returncode}")
    return result.stdout, diagnostic


def image_size(data, fmt):
    if fmt == "png":
        if data[:16] != b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR" or len(data) < 33:
            raise ValueError("invalid PNG header")
        size = struct.unpack_from(">II", data, 16)
    else:
        if b"<!ENTITY" in data:
            raise ValueError("SVG must not declare entities")
        root = ET.fromstring(data)  # noqa: S314 -- local Graphviz export without entities.
        if root.tag != "{http://www.w3.org/2000/svg}svg":
            raise ValueError("not an SVG image")
        # Graphviz emits intrinsic width and height in points. CSS maps 72 pt to 96 px.
        size = tuple(float(root.attrib[key].removesuffix("pt")) * 96 / 72 for key in ("width", "height"))
    if not all(math.isfinite(n) and n > 0 for n in size):
        raise ValueError("invalid image dimensions")
    return size


def geometry(layout, embed, min_text, min_shaft):
    left, _, right, _ = map(float, layout["bb"].split(","))
    pad = float(layout.get("pad", "0.0555").split(",")[0]) * 72
    extent = right - left + 2 * pad
    if extent <= 0:
        raise ValueError("empty layout extent")
    scale = embed / extent
    objects = layout.get("objects", [])
    edges = layout.get("edges", [])
    names = {obj["_gvid"]: obj["name"] for obj in objects}
    small = set()
    label_count = 0
    for item in [layout, *objects, *edges]:
        for key in ("_ldraw_", "_hldraw_", "_tldraw_"):
            size = None
            for op in item.get(key, []):
                if op["op"] == "F":
                    size = op["size"] * scale
                elif op["op"] == "T" and op["text"].strip():
                    label_count += 1
                    if size is not None and size < min_text:
                        small.add((op["text"], round(size, 1)))
    if not label_count:
        yield "no visible text labels found; check that the diagram is intentional"
    for text, size in sorted(small):
        yield f"label {text!r} is about {size:g}px at embed width (target {min_text:g}px)"
    for edge in edges:
        if not (edge.get("_hdraw_") or edge.get("_tdraw_")):
            continue  # Undirected lines and invisible layout constraints aren't arrows.
        # A Bezier's control polygon bounds its length from above. Flag only short shafts.
        length = sum(
            math.dist(a, b)
            for op in edge.get("_draw_", [])
            if op["op"] in {"b", "B", "L"}
            for a, b in zip(op["points"], op["points"][1:], strict=False)
        ) * scale
        if length < min_shaft:
            tail, head = names.get(edge["tail"], "?"), names.get(edge["head"], "?")
            yield f"arrow {tail} -> {head} has at most {length:.1f}px of shaft (target {min_shaft:g}px)"


def positive(value):
    number = float(value)
    if not math.isfinite(number) or number <= 0:
        raise argparse.ArgumentTypeError("must be a finite positive number")
    return number


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Graphviz source (.dot or .gv)")
    parser.add_argument("image", type=Path, help="existing PNG or SVG export")
    parser.add_argument("--embed-width", type=positive, required=True, help="available width in CSS pixels")
    parser.add_argument("--min-text", type=positive, default=12, help="nominal text size in CSS pixels (default: 12)")
    parser.add_argument("--min-shaft", type=positive, default=8, help="arrow shaft length in CSS pixels (default: 8)")
    parser.add_argument("--dot-arg", action="append", default=[], help="repeat a render flag, e.g. --dot-arg=-Kneato --dot-arg=-n2")
    args = parser.parse_args()
    dot = shutil.which("dot")
    if dot is None:
        print("Graphviz (dot) was not found on PATH.", file=sys.stderr)
        return 2
    fmt = args.image.suffix.lower().removeprefix(".")
    if fmt not in {"png", "svg"}:
        parser.error("expected a PNG or SVG export")
    for flag in args.dot_arg:
        if flag not in {"-n", "-n1", "-n2"} and not (
            len(flag) > 2 and flag.startswith(("-K", "-G", "-N", "-E"))
        ):
            parser.error(f"unsupported layout flag: {flag}")
    try:
        image = args.image.read_bytes()
        width, height = image_size(image, fmt)
        current, render_warning = render(dot, args.source, args.dot_arg, fmt)
        layout, layout_warning = render(dot, args.source, args.dot_arg, "json")
        embed = min(width, args.embed_width)
        warnings = list(dict.fromkeys(w for w in (render_warning, layout_warning) if w))
        if image != current:
            warnings.append("export differs from a fresh render; check source, flags, fonts, and Graphviz version")
        warnings.extend(geometry(json.loads(layout), embed, args.min_text, args.min_shaft))
    except (OSError, ValueError, KeyError, ET.ParseError, subprocess.TimeoutExpired) as error:
        print(f"ERROR: {error}", file=sys.stderr)
        return 2

    status = "REVIEW" if warnings else "PASS"
    print(f"{status} {args.image}: {width:g} x {height:g} px; {embed:g}px reading width")
    for warning in warnings:
        print(f"  - {warning}")
    print("Open the actual image: check label fit, routing, arrowheads, and contrast.")
    return 1 if warnings else 0


if __name__ == "__main__":
    sys.exit(main())
