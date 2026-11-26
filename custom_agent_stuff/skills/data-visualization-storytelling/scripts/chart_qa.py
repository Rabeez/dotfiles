#!/usr/bin/env python3
"""Preflight PNG charts for dimensions and possible edge clipping.

Uses only the Python standard library. This is a heuristic: a passing result
never replaces visual inspection.
"""

from __future__ import annotations

import argparse
import json
import math
import statistics
import struct
import sys
import zlib
from collections.abc import Iterable
from pathlib import Path
from typing import TypedDict

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


class InspectionResult(TypedDict):
    path: str
    width: int
    height: int
    aspect_ratio: float
    background_rgb: tuple[int, int, int]
    edge_occupancy: dict[str, float]
    warnings: list[str]
    status: str


def paeth(a: int, b: int, c: int) -> int:
    estimate = a + b - c
    distance_a = abs(estimate - a)
    distance_b = abs(estimate - b)
    distance_c = abs(estimate - c)
    if distance_a <= distance_b and distance_a <= distance_c:
        return a
    if distance_b <= distance_c:
        return b
    return c


def decode_png(path: Path) -> tuple[int, int, list[list[tuple[int, int, int]]]]:
    data = path.read_bytes()
    if not data.startswith(PNG_SIGNATURE):
        raise ValueError(f"{path}: only PNG files are supported")

    offset = len(PNG_SIGNATURE)
    width = height = bit_depth = color_type = interlace = None
    compressed = bytearray()

    while offset < len(data):
        length = struct.unpack(">I", data[offset : offset + 4])[0]
        chunk_type = data[offset + 4 : offset + 8]
        payload = data[offset + 8 : offset + 8 + length]
        offset += 12 + length
        if chunk_type == b"IHDR":
            width, height, bit_depth, color_type, _, _, interlace = struct.unpack(
                ">IIBBBBB", payload
            )
        elif chunk_type == b"IDAT":
            compressed.extend(payload)
        elif chunk_type == b"IEND":
            break

    if (
        width is None
        or height is None
        or bit_depth is None
        or color_type is None
        or interlace is None
    ):
        raise ValueError(f"{path}: missing PNG header")
    if bit_depth != 8 or interlace != 0:
        raise ValueError(f"{path}: requires 8-bit, non-interlaced PNG")

    channels_by_type = {0: 1, 2: 3, 4: 2, 6: 4}
    if color_type not in channels_by_type:
        raise ValueError(f"{path}: unsupported PNG color type {color_type}")
    channels = channels_by_type[color_type]
    stride = width * channels
    raw = zlib.decompress(bytes(compressed))
    expected = height * (stride + 1)
    if len(raw) != expected:
        raise ValueError(f"{path}: unexpected decoded PNG size")

    rows: list[list[tuple[int, int, int]]] = []
    previous = bytearray(stride)
    cursor = 0
    for _ in range(height):
        filter_type = raw[cursor]
        cursor += 1
        source = raw[cursor : cursor + stride]
        cursor += stride
        reconstructed = bytearray(stride)
        for index, value in enumerate(source):
            left = reconstructed[index - channels] if index >= channels else 0
            up = previous[index]
            up_left = previous[index - channels] if index >= channels else 0
            if filter_type == 0:
                result = value
            elif filter_type == 1:
                result = value + left
            elif filter_type == 2:
                result = value + up
            elif filter_type == 3:
                result = value + ((left + up) // 2)
            elif filter_type == 4:
                result = value + paeth(left, up, up_left)
            else:
                raise ValueError(f"{path}: unsupported PNG filter {filter_type}")
            reconstructed[index] = result & 0xFF

        row: list[tuple[int, int, int]] = []
        for index in range(0, stride, channels):
            values = reconstructed[index : index + channels]
            if color_type == 0:
                red = green = blue = values[0]
                alpha = 255
            elif color_type == 2:
                red, green, blue = values
                alpha = 255
            elif color_type == 4:
                red = green = blue = values[0]
                alpha = values[1]
            else:
                red, green, blue, alpha = values
            factor = alpha / 255
            row.append(
                (
                    round(red * factor + 255 * (1 - factor)),
                    round(green * factor + 255 * (1 - factor)),
                    round(blue * factor + 255 * (1 - factor)),
                )
            )
        rows.append(row)
        previous = reconstructed

    return width, height, rows


def color_distance(a: tuple[int, int, int], b: tuple[int, int, int]) -> float:
    return math.sqrt(sum((x - y) ** 2 for x, y in zip(a, b, strict=True)))


def estimate_background(
    rows: list[list[tuple[int, int, int]]], sample_size: int = 12
) -> tuple[int, int, int]:
    height = len(rows)
    width = len(rows[0])
    samples: list[tuple[int, int, int]] = []
    for start_x, start_y in (
        (0, 0),
        (max(0, width - sample_size), 0),
        (0, max(0, height - sample_size)),
        (max(0, width - sample_size), max(0, height - sample_size)),
    ):
        samples.extend(
            rows[y][x]
            for y in range(start_y, min(height, start_y + sample_size))
            for x in range(start_x, min(width, start_x + sample_size))
        )
    values = [
        round(statistics.median(pixel[channel] for pixel in samples))
        for channel in range(3)
    ]
    return values[0], values[1], values[2]


def occupied_ratio(
    pixels: Iterable[tuple[int, int, int]],
    background: tuple[int, int, int],
    tolerance: float,
) -> float:
    values = list(pixels)
    if not values:
        return 0.0
    occupied = sum(color_distance(pixel, background) > tolerance for pixel in values)
    return occupied / len(values)


def inspect_image(
    path: Path,
    min_width: int,
    min_height: int,
    edge_band: int,
    tolerance: float,
    edge_threshold: float,
) -> InspectionResult:
    width, height, rows = decode_png(path)
    background = estimate_background(rows)
    band = max(1, min(edge_band, width // 2, height // 2))
    edge_ratios = {
        "top": occupied_ratio(
            (rows[y][x] for y in range(band) for x in range(width)),
            background,
            tolerance,
        ),
        "bottom": occupied_ratio(
            (rows[y][x] for y in range(height - band, height) for x in range(width)),
            background,
            tolerance,
        ),
        "left": occupied_ratio(
            (rows[y][x] for x in range(band) for y in range(height)),
            background,
            tolerance,
        ),
        "right": occupied_ratio(
            (rows[y][x] for x in range(width - band, width) for y in range(height)),
            background,
            tolerance,
        ),
    }

    warnings: list[str] = []
    if width < min_width:
        warnings.append(f"width {width}px is below requested minimum {min_width}px")
    if height < min_height:
        warnings.append(f"height {height}px is below requested minimum {min_height}px")
    for edge, ratio in edge_ratios.items():
        if ratio > edge_threshold:
            warnings.append(
                f"{edge} edge has {ratio:.1%} non-background pixels; inspect for clipping"
            )

    return {
        "path": str(path),
        "width": width,
        "height": height,
        "aspect_ratio": round(width / height, 3),
        "background_rgb": background,
        "edge_occupancy": {key: round(value, 4) for key, value in edge_ratios.items()},
        "warnings": warnings,
        "status": "review" if warnings else "pass",
    }


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Check PNG chart dimensions and flag possible edge clipping."
    )
    parser.add_argument("images", nargs="+", type=Path)
    parser.add_argument("--min-width", type=int, default=1200)
    parser.add_argument("--min-height", type=int, default=450)
    parser.add_argument("--edge-band", type=int, default=3)
    parser.add_argument("--color-tolerance", type=float, default=24.0)
    parser.add_argument("--edge-threshold", type=float, default=0.02)
    parser.add_argument("--json", action="store_true", dest="as_json")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    missing = [str(path) for path in args.images if not path.is_file()]
    if missing:
        print("Missing image(s): " + ", ".join(missing), file=sys.stderr)
        return 2

    try:
        results = [
            inspect_image(
                path,
                args.min_width,
                args.min_height,
                args.edge_band,
                args.color_tolerance,
                args.edge_threshold,
            )
            for path in args.images
        ]
    except (ValueError, zlib.error) as exc:
        print(str(exc), file=sys.stderr)
        return 2

    if args.as_json:
        print(json.dumps(results, indent=2))
    else:
        for result in results:
            print(
                f"{result['status'].upper():6} {result['path']} "
                f"{result['width']}x{result['height']} "
                f"edges={result['edge_occupancy']}"
            )
            for warning in result["warnings"]:
                print(f"       - {warning}")
        print("Visual inspection is still required.")

    return 1 if any(result["warnings"] for result in results) else 0


if __name__ == "__main__":
    raise SystemExit(main())
