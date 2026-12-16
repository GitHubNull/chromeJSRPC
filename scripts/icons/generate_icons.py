#!/usr/bin/env python3
"""Generate the extension icon set (16/48/128 px) using only the stdlib.

Renders a rounded blue gradient square with a white "</>" glyph, supersampled
for anti-aliasing, then writes PNGs into src/extension/public/icons/.
"""

from __future__ import annotations

import math
import pathlib
import struct
import zlib

SS = 4  # supersampling factor
ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT_DIR = ROOT / "src" / "extension" / "public" / "icons"

C_START = (37, 99, 235)   # blue-600
C_END = (14, 165, 233)    # sky-500
WHITE = (255, 255, 255, 255)


def render_supersampled(size: int) -> list[tuple[int, int, int, int]]:
    w = size * SS
    px: list[tuple[int, int, int, int]] = [(0, 0, 0, 0)] * (w * w)
    radius = w * 0.22
    for y in range(w):
        for x in range(w):
            dx = max(radius - x, 0.0, x - (w - 1 - radius))
            dy = max(radius - y, 0.0, y - (w - 1 - radius))
            if dx * dx + dy * dy <= radius * radius:
                t = (x + y) / (2.0 * w)
                r = int(C_START[0] + (C_END[0] - C_START[0]) * t)
                g = int(C_START[1] + (C_END[1] - C_START[1]) * t)
                b = int(C_START[2] + (C_END[2] - C_START[2]) * t)
                px[y * w + x] = (r, g, b, 255)

    def draw_line(x0: float, y0: float, x1: float, y1: float, width: float) -> None:
        hw = width / 2.0
        steps = int(max(abs(x1 - x0), abs(y1 - y0)) * 2) + 1
        for i in range(steps + 1):
            t = i / steps
            cx = x0 + (x1 - x0) * t
            cy = y0 + (y1 - y0) * t
            xmin = max(0, int(math.floor(cx - hw)))
            xmax = min(w - 1, int(math.ceil(cx + hw)))
            ymin = max(0, int(math.floor(cy - hw)))
            ymax = min(w - 1, int(math.ceil(cy + hw)))
            for yy in range(ymin, ymax + 1):
                for xx in range(xmin, xmax + 1):
                    if (xx - cx) ** 2 + (yy - cy) ** 2 <= hw * hw:
                        idx = yy * w + xx
                        if px[idx][3] != 0:
                            px[idx] = WHITE

    stroke = w * 0.085
    # "<"
    draw_line(w * 0.42, w * 0.26, w * 0.22, w * 0.50, stroke)
    draw_line(w * 0.22, w * 0.50, w * 0.42, w * 0.74, stroke)
    # "/"
    draw_line(w * 0.57, w * 0.22, w * 0.43, w * 0.78, stroke)
    # ">"
    draw_line(w * 0.58, w * 0.26, w * 0.78, w * 0.50, stroke)
    draw_line(w * 0.78, w * 0.50, w * 0.58, w * 0.74, stroke)
    return px


def downsample(px: list[tuple[int, int, int, int]], size: int) -> list[tuple[int, int, int, int]]:
    w = size * SS
    out: list[tuple[int, int, int, int]] = []
    area = SS * SS
    for y in range(size):
        for x in range(size):
            r = g = b = a = 0
            for sy in range(SS):
                row = (y * SS + sy) * w
                for sx in range(SS):
                    pr, pg, pb, pa = px[row + x * SS + sx]
                    r += pr * pa
                    g += pg * pa
                    b += pb * pa
                    a += pa
            if a == 0:
                out.append((0, 0, 0, 0))
            else:
                out.append((r // a, g // a, b // a, a // area))
    return out


def write_png(path: pathlib.Path, size: int, pixels: list[tuple[int, int, int, int]]) -> None:
    raw = bytearray()
    for y in range(size):
        raw.append(0)
        for x in range(size):
            raw.extend(pixels[y * size + x])

    def chunk(tag: bytes, data: bytes) -> bytes:
        body = tag + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    png = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(bytes(raw), 9))
        + chunk(b"IEND", b"")
    )
    path.write_bytes(png)


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for size in (16, 48, 128):
        pixels = downsample(render_supersampled(size), size)
        target = OUT_DIR / f"icon{size}.png"
        write_png(target, size, pixels)
        print(f"wrote {target.relative_to(ROOT)} ({target.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
