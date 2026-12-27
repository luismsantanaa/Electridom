"""Analyze spatial clustering of polygons (sheet copies) in a real DXF.

Usage: python scripts/analyze_clusters.py <path.dxf>
"""

from __future__ import annotations

import sys
from collections import defaultdict

sys.path.insert(0, ".")

from shapely.strtree import STRtree  # noqa: E402

from app.services.dxf.parser import DxfParser  # noqa: E402
from app.services.dxf.polygon_builder import PolygonBuilder  # noqa: E402


def main(path: str) -> None:
    entities = DxfParser().parse(path)
    polygons = PolygonBuilder().build_polygons(entities, scale=1.0)
    print(f"total polygons: {len(polygons)}")

    # Connected components by geometric intersection (touch/overlap/containment)
    tree = STRtree(polygons)
    parent = list(range(len(polygons)))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    def union(a: int, b: int) -> None:
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    for i, p in enumerate(polygons):
        for j in tree.query(p):
            j = int(j)
            if j <= i:
                continue
            if p.intersects(polygons[j]):
                union(i, j)

    comps: dict[int, list[int]] = defaultdict(list)
    for i in range(len(polygons)):
        comps[find(i)].append(i)

    print(f"components: {len(comps)}")
    print()

    # Texts with insert points for context
    texts = [(t.content.strip(), t.position) for t in entities.texts if t.content.strip()]

    rows = []
    for root, idxs in comps.items():
        ps = [polygons[i] for i in idxs]
        areas = sorted((p.area for p in ps), reverse=True)
        minx = min(p.bounds[0] for p in ps)
        miny = min(p.bounds[1] for p in ps)
        maxx = max(p.bounds[2] for p in ps)
        maxy = max(p.bounds[3] for p in ps)
        # texts inside component bbox
        t_in = [t for t, (tx, ty) in texts if minx <= tx <= maxx and miny <= ty <= maxy]
        rows.append((len(ps), areas, (minx, miny, maxx, maxy), t_in))

    rows.sort(key=lambda r: -r[0])
    for n, areas, bbox, t_in in rows:
        top = ", ".join(f"{a:.1f}" for a in areas[:6])
        sample = "; ".join(sorted(set(t_in))[:12])
        print(
            f"comp n={n:3d} bbox=({bbox[0]:.0f},{bbox[1]:.0f})-({bbox[2]:.0f},{bbox[3]:.0f}) "
            f"size={bbox[2]-bbox[0]:.0f}x{bbox[3]-bbox[1]:.0f} top_areas=[{top}]"
        )
        print(f"     texts: {sample[:220]}")


if __name__ == "__main__":
    main(sys.argv[1])
