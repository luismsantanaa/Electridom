"""Prototype 2: meters-per-point via cota-text <-> dimension-line pairing.

Usage: python scripts/proto_pdf_scale2.py <path.pdf>
"""

from __future__ import annotations

import math
import re
import statistics
import sys

import pymupdf

NUM_RE = re.compile(r"^\d{1,2}(?:[.,]\d{1,2})?$")


def main(path: str) -> None:
    doc = pymupdf.open(path)
    for pno, page in enumerate(doc):
        # 1. Cota tokens with positions (use word granularity).
        cotas = []
        for x0, y0, x1, y1, word, *_ in page.get_text("words"):
            word = word.strip()
            if NUM_RE.match(word):
                v = float(word.replace(",", "."))
                if 0.3 <= v <= 40:
                    cotas.append((v, (x0 + x1) / 2, (y0 + y1) / 2))

        # 2. Line segments.
        segments = []
        for p in page.get_drawings():
            for item in p.get("items", []):
                if item[0] == "l":
                    a, b = item[1], item[2]
                    length = math.hypot(b.x - a.x, b.y - a.y)
                    if length > 5:
                        segments.append(((a.x + b.x) / 2, (a.y + b.y) / 2, length))

        if not cotas or not segments:
            print(f"page {pno}: no data (cotas={len(cotas)} segs={len(segments)})")
            continue

        ratios = []
        for v, cx, cy in cotas:
            # Nearest segment midpoint within 25 pt.
            best = None
            for sx, sy, length in segments:
                d = math.hypot(sx - cx, sy - cy)
                if d < 25 and (best is None or d < best[0]):
                    best = (d, length)
            if best:
                ratios.append(v / best[1])

        if len(ratios) < 5:
            print(f"page {pno}: only {len(ratios)} pairs")
            continue

        med = statistics.median(ratios)
        near = [r for r in ratios if abs(r - med) / med < 0.2]
        print(
            f"page {pno}: pairs={len(ratios)} median={med:.6f} m/pt "
            f"consistent={len(near)}/{len(ratios)} refined={statistics.median(near):.6f}"
        )


if __name__ == "__main__":
    main(sys.argv[1])
