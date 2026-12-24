"""Find carports. They are open to the street or to a side, so their outline has gaps and
no closed polygon is found for them. The cars drawn in the plan tell where they are.
"""

from __future__ import annotations

import math
from typing import Any

import shapely
from shapely.geometry import LineString, Polygon
from shapely.ops import polygonize

from app.services.dxf.furniture import Furniture
from app.services.dxf.parser import DxfEntities

Segment = tuple[tuple[float, float], tuple[float, float]]

# Gaps are closed from small to large, so the outline follows the plan as much as it can.
GAP_LIMITS_M = (1.0, 1.5, 2.0, 3.0, 4.0, 6.0)
# One small car to a large multi-car area.
MIN_CARPORT_AREA_M2 = 10.0
MAX_CARPORT_AREA_M2 = 90.0
# Cars may stick out a little; an outline that holds less of the car is not its carport.
MIN_CAR_INSIDE_RATIO = 0.8
# A carport is its own space: it cannot take the area of rooms already found.
MAX_ROOM_OVERLAP_RATIO = 0.1

_SNAP_M = 0.002
_COLLINEAR_OFFSET_M = 0.02
_MIN_GAP_M = 0.05


def _segments(entities: DxfEntities, scale: float) -> list[Segment]:
    pairs = [(line.start, line.end) for line in entities.lines]
    for poly in entities.polylines:
        points = poly.points + (poly.points[:1] if poly.is_closed else [])
        pairs.extend(zip(points, points[1:]))
    return [
        ((a[0] * scale, a[1] * scale), (b[0] * scale, b[1] * scale)) for a, b in pairs if a != b
    ]


def _gaps(segments: list[Segment]) -> list[tuple[float, LineString]]:
    """Straight gaps between lines that continue one another, with their length."""
    rows: dict[tuple[int, int], list[tuple[float, float]]] = {}
    axes: dict[tuple[int, int], tuple[float, float, float]] = {}
    for (x1, y1), (x2, y2) in segments:
        degrees = round(math.degrees(math.atan2(y2 - y1, x2 - x1))) % 180
        ux, uy = math.cos(math.radians(degrees)), math.sin(math.radians(degrees))
        offset = x1 * uy - y1 * ux
        key = (degrees, round(offset / _COLLINEAR_OFFSET_M))
        axes.setdefault(key, (ux, uy, offset))
        start, end = sorted((x1 * ux + y1 * uy, x2 * ux + y2 * uy))
        rows.setdefault(key, []).append((start, end))

    gaps: list[tuple[float, LineString]] = []
    for key, spans in rows.items():
        ux, uy, offset = axes[key]
        spans.sort()
        reach = spans[0][1]
        for start, end in spans[1:]:
            if start - reach > _MIN_GAP_M:
                points = [(t * ux + offset * uy, t * uy - offset * ux) for t in (reach, start)]
                gaps.append((start - reach, LineString(points)))
            reach = max(reach, end)
    return gaps


def find_carports(
    entities: DxfEntities,
    furniture: list[Furniture],
    rooms: list[Any],
    scale: float = 1.0,
) -> list[Polygon]:
    """Return the outline, in meters, of the open areas where cars are parked.

    ``entities`` must not contain the linework of the cars.
    """
    cars = [Polygon(item.corners) for item in furniture if item.kind == "car"]
    pending = [car for car in cars if not any(room.contains(car.centroid) for room in rooms)]
    if not pending:
        return []
    segments = _segments(entities, scale)
    lines = [LineString(segment) for segment in segments]
    gaps = _gaps(segments)

    found: list[Polygon] = []
    for limit in GAP_LIMITS_M:
        closing = [line for length, line in gaps if length <= limit]
        faces = polygonize(shapely.unary_union(lines + closing, grid_size=_SNAP_M))
        candidates = [
            Polygon(face.exterior)
            for face in faces
            if MIN_CARPORT_AREA_M2 <= face.area <= MAX_CARPORT_AREA_M2
        ]
        for car in list(pending):
            holding = [
                face
                for face in candidates
                if face.intersection(car).area >= MIN_CAR_INSIDE_RATIO * car.area
                and all(
                    face.intersection(room).area <= MAX_ROOM_OVERLAP_RATIO * room.area
                    for room in rooms
                )
            ]
            if not holding:
                continue
            carport = min(holding, key=lambda face: face.area)
            pending.remove(car)
            if not any(carport.equals(other) for other in found):
                found.append(carport)
        if not pending:
            break
    return found
