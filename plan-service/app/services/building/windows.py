"""Windows of a drawing: the glass, a line between the two faces of an outer wall."""

from __future__ import annotations

import math
from collections.abc import Sequence
from typing import Any

from shapely import STRtree
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import unary_union

WINDOW_WIDTH_M = (0.4, 4.0)
SILL_M = 0.9
WINDOW_HEIGHT_M = 1.2
BATHROOM_SILL_M = 1.6
BATHROOM_HEIGHT_M = 0.5
# From the glass to each face of the wall.
_TO_FACE_M = (0.015, 0.2)
_PARALLEL = 0.02
_SAME_WINDOW_M = 0.3
_OUTSIDE_M = 0.45
_WALL_GAP_M = 0.25
_COURTYARD_M2 = 6.0


def _covered(glass: LineString, others: Sequence[LineString]) -> set[int]:
    """Sides of the glass, 1 or -1, on which a parallel line runs along all of it."""
    (x1, y1), (x2, y2) = glass.coords[0], glass.coords[-1]
    ux, uy = (x2 - x1) / glass.length, (y2 - y1) / glass.length
    share = {1: 0.0, -1: 0.0}
    for other in others:
        (a, b), (c, d) = other.coords[0], other.coords[-1]
        offsets = [(x - x1) * -uy + (y - y1) * ux for x, y in ((a, b), (c, d))]
        if abs(offsets[0] - offsets[1]) > _PARALLEL * max(other.length, 1.0):
            continue
        if not _TO_FACE_M[0] <= abs(offsets[0]) <= _TO_FACE_M[1]:
            continue
        along = sorted((x - x1) * ux + (y - y1) * uy for x, y in ((a, b), (c, d)))
        overlap = min(along[1], glass.length) - max(along[0], 0.0)
        side = 1 if offsets[0] > 0 else -1
        share[side] = max(share[side], overlap / glass.length)
    return {side for side, part in share.items() if part >= 0.9}


def _outer_walls(rooms: Sequence[Polygon]) -> Any:
    """Outline of the building and of its courtyards, without the gaps between rooms."""
    house = unary_union([room.buffer(_WALL_GAP_M) for room in rooms]).buffer(-_WALL_GAP_M)
    rings = []
    for part in getattr(house, "geoms", [house]):
        rings.append(part.exterior)
        rings += [hole for hole in part.interiors if Polygon(hole).area >= _COURTYARD_M2]
    return unary_union(rings)


def find_windows(
    segments: Sequence[LineString],
    rooms: Sequence[tuple[Polygon, str]],
) -> list[dict[str, Any]]:
    """Windows in drawing coordinates. ``rooms`` are outlines with their type.

    Only on the outline of the building: the lines between two rooms are shelves, sills
    or a wall drawn with its plaster.
    """
    if not rooms or not segments:
        return []
    outline = _outer_walls([room for room, _ in rooms]).buffer(_OUTSIDE_M)
    tree = STRtree(list(segments))
    found: list[tuple[LineString, dict[str, Any]]] = []
    glasses = [
        s
        for s in segments
        if WINDOW_WIDTH_M[0] <= s.length <= WINDOW_WIDTH_M[1] and outline.contains(s)
    ]
    for glass in sorted(glasses, key=lambda s: -s.length):
        near = [
            segments[i] for i in tree.query(glass.buffer(_TO_FACE_M[1])) if segments[i] != glass
        ]
        if _covered(glass, near) != {1, -1}:
            continue
        # A window with two sashes has several lines
        if any(glass.distance(other) < _SAME_WINDOW_M for other, _ in found):
            continue
        middle = glass.interpolate(0.5, normalized=True)
        kind = min(rooms, key=lambda room: room[0].distance(Point(middle)))[1]
        bathroom = kind in ("bano", "baño", "bathroom")
        found.append(
            (
                glass,
                {
                    "start": tuple(glass.coords[0]),
                    "end": tuple(glass.coords[-1]),
                    "sill": BATHROOM_SILL_M if bathroom else SILL_M,
                    "height": BATHROOM_HEIGHT_M if bathroom else WINDOW_HEIGHT_M,
                },
            )
        )
    return [window for _, window in found]


def width_of(opening: dict[str, Any]) -> float:
    return math.dist(opening["start"], opening["end"])
