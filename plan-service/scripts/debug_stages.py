"""Debug the polygon builder stages on a real DXF."""

from __future__ import annotations

import sys

sys.path.insert(0, ".")

import app.services.dxf.polygon_builder as pb  # noqa: E402
from app.services.dxf.parser import DxfParser, detect_scale  # noqa: E402


def main(path: str) -> None:
    entities = DxfParser().parse(path)
    scale = detect_scale(entities)

    orig_dedupe = pb._drop_duplicate_sheets

    def instrumented(polygons):
        clusters = pb._cluster_by_proximity(polygons)
        clusters.sort(key=len, reverse=True)
        print(f"[dedupe] {len(polygons)} polygons in {len(clusters)} clusters")
        for c in clusters:
            fp = {pb._shape_signature(p) for p in c}
            foot = pb._cluster_footprint(c)
            areas = sorted((p.area for p in c), reverse=True)[:5]
            minx = min(p.bounds[0] for p in c)
            miny = min(p.bounds[1] for p in c)
            print(
                f"  n={len(c):3d} at ({minx:.0f},{miny:.0f}) foot=({foot[0]:.2f},{foot[1]:.2f},{foot[2]:.1f}) "
                f"fp={len(fp)} top={[f'{a:.1f}' for a in areas]}"
            )
        result = orig_dedupe(polygons)
        print(f"[dedupe] kept {len(result)}")
        return result

    pb._drop_duplicate_sheets = instrumented
    polygons = pb.PolygonBuilder().build_polygons(entities, scale=scale)
    print(f"final: {len(polygons)} total_area={sum(p.area for p in polygons):.1f}")


if __name__ == "__main__":
    main(sys.argv[1])
