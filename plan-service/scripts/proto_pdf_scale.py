"""Prototype: estimate meters-per-point scale of an architectural PDF from cotas.

Usage: python scripts/proto_pdf_scale.py <path.pdf>
"""

from __future__ import annotations

import re
import sys

import pymupdf

NUM_RE = re.compile(r"^\d{1,2}(?:[.,]\d{1,2})?$")


def page_estimate(page) -> tuple[float | None, dict]:
    # Cota candidates: bare numbers between 0.05 and 40 (meters).
    values = []
    for block in page.get_text("blocks"):
        for token in re.split(r"[\s|]+", str(block[4])):
            token = token.strip()
            if NUM_RE.match(token):
                v = float(token.replace(",", "."))
                if 0.05 <= v <= 40:
                    values.append(v)
    if len(values) < 8:
        return None, {"values": len(values)}

    # Drawing core extent from line endpoints, trimming frame via percentiles.
    xs, ys = [], []
    for path in page.get_drawings():
        for item in path.get("items", []):
            if item[0] == "l":
                xs += [item[1].x, item[2].x]
                ys += [item[1].y, item[2].y]
            elif item[0] == "re":
                r = item[1]
                xs += [r.x0, r.x1]
                ys += [r.y0, r.y1]
    if len(xs) < 50:
        return None, {"points": len(xs)}

    xs.sort()
    ys.sort()

    def pct(arr, q):
        return arr[min(len(arr) - 1, int(q * len(arr)))]

    for trim in (0.0, 0.02, 0.05, 0.10):
        w = pct(xs, 1 - trim) - pct(xs, trim)
        h = pct(ys, 1 - trim) - pct(ys, trim)
        max_cota = max(values)
        scale = max_cota / max(w, h)
        print(f"  trim={trim:0.2f} core={w:.0f}x{h:.0f}pt max_cota={max_cota} -> scale={scale:.6f} m/pt")
    return None, {}


def main(path: str) -> None:
    doc = pymupdf.open(path)
    for pno, page in enumerate(doc):
        print(f"page {pno}:")
        page_estimate(page)


if __name__ == "__main__":
    main(sys.argv[1])
