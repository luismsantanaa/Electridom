"""End-to-end test of the fixed DXF pipeline on a real plan file.

Usage: python scripts/test_real_dxf.py <path.dxf>
"""

from __future__ import annotations

import sys

sys.path.insert(0, ".")

from app.services.dxf.classifier import SpaceClassifier  # noqa: E402
from app.services.dxf.parser import DxfParser, detect_scale  # noqa: E402
from app.services.dxf.polygon_builder import PolygonBuilder  # noqa: E402
from app.services.geometry.measurement import SpaceMeasurement  # noqa: E402


def main(path: str) -> None:
    entities = DxfParser().parse(path)
    scale = detect_scale(entities)
    polygons = PolygonBuilder().build_polygons(entities, scale=scale)

    measurer = SpaceMeasurement()
    classifier = SpaceClassifier()

    kept = []
    discarded = 0
    for polygon in polygons:
        dims = measurer.calculate(polygon, scale=scale)
        cls = classifier.classify(polygon, entities.texts, scale=scale)
        if cls["space_type"] == "descartado":
            discarded += 1
            continue
        kept.append((cls["suggested_name"], cls["space_type"], dims.area_m2, cls["method"]))

    total = sum(a for _, _, a, _ in kept)
    print(f"scale={scale} spaces={len(kept)} discarded={discarded} total_area={total:.1f} m2")
    for name, stype, area, method in sorted(kept, key=lambda r: -r[2]):
        print(f"  {str(name)[:28]:28s} type={stype:12s} area={area:7.2f} m2  ({method})")


if __name__ == "__main__":
    main(sys.argv[1])
