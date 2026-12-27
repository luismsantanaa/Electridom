"""Deep analysis of a real DXF plan to diagnose space detection issues.

Usage: python scripts/analyze_dxf.py <path.dxf>
"""

from __future__ import annotations

import sys
from collections import Counter

import ezdxf

sys.path.insert(0, ".")

from app.services.dxf.parser import DxfParser  # noqa: E402
from app.services.dxf.polygon_builder import PolygonBuilder  # noqa: E402


def main(path: str) -> None:
    doc = ezdxf.readfile(path)
    msp = doc.modelspace()

    print("=== HEADER ===")
    print("INSUNITS:", doc.header.get("$INSUNITS", "n/a"))
    print("EXTMIN:", doc.header.get("$EXTMIN", "n/a"))
    print("EXTMAX:", doc.header.get("$EXTMAX", "n/a"))

    print("\n=== LAYERS ===")
    for layer in doc.layers:
        print(f"  {layer.dxf.name!r} color={layer.dxf.color} frozen={layer.is_frozen()} off={layer.is_off()}")

    print("\n=== ENTITY TYPES x LAYER (modelspace) ===")
    combo = Counter((e.dxftype(), e.dxf.layer) for e in msp)
    for (etype, layer), count in sorted(combo.items(), key=lambda x: -x[1])[:40]:
        print(f"  {etype:14s} layer={layer!r:30s} x{count}")

    print("\n=== CLOSED LWPOLYLINES per layer (candidate rooms) ===")
    closed = Counter()
    areas_by_layer: dict[str, list[float]] = {}
    for e in msp.query("LWPOLYLINE"):
        if e.closed:
            closed[e.dxf.layer] += 1
            pts = [(p[0], p[1]) for p in e.get_points()]
            # shoelace
            a = 0.0
            for i in range(len(pts)):
                x1, y1 = pts[i]
                x2, y2 = pts[(i + 1) % len(pts)]
                a += x1 * y2 - x2 * y1
            areas_by_layer.setdefault(e.dxf.layer, []).append(abs(a) / 2)
    for layer, count in closed.most_common():
        areas = sorted(areas_by_layer[layer], reverse=True)
        top = ", ".join(f"{a:.1f}" for a in areas[:8])
        print(f"  layer={layer!r} closed={count} areas(top8)={top}")

    print("\n=== TEXTS (sample 40) ===")
    texts = []
    for e in msp.query("TEXT MTEXT"):
        try:
            content = e.dxf.text if e.dxftype() == "TEXT" else e.text
        except Exception:
            continue
        texts.append((e.dxf.layer, content.strip()[:40]))
    for layer, t in texts[:40]:
        print(f"  [{layer}] {t!r}")
    print(f"  ... total texts: {len(texts)}")

    print("\n=== PIPELINE RESULT ===")
    entities = DxfParser().parse(path)
    builder = PolygonBuilder()
    polygons = builder.build_polygons(entities, scale=1.0)
    areas = sorted((p.area for p in polygons), reverse=True)
    print(f"polygons={len(polygons)} total_area={sum(areas):.1f} m2")
    print("top 15 areas:", [f"{a:.1f}" for a in areas[:15]])
    print("bottom 10 areas:", [f"{a:.2f}" for a in areas[-10:]])

    # Overlap analysis: how many polygons are contained inside a bigger one
    from shapely.strtree import STRtree

    tree = STRtree(polygons)
    contained = 0
    for i, p in enumerate(polygons):
        for j in tree.query(p):
            q = polygons[int(j)]
            if q is p or q.area <= p.area:
                continue
            inter = p.intersection(q).area
            if inter > 0.9 * p.area:
                contained += 1
                break
    print(f"polygons contained (>90%) inside a larger polygon: {contained}/{len(polygons)}")

    # Global bbox of polygons
    minx = min(p.bounds[0] for p in polygons)
    miny = min(p.bounds[1] for p in polygons)
    maxx = max(p.bounds[2] for p in polygons)
    maxy = max(p.bounds[3] for p in polygons)
    print(f"bbox: {maxx - minx:.1f} x {maxy - miny:.1f} m")


if __name__ == "__main__":
    main(sys.argv[1])
