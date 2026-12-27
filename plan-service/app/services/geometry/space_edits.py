"""Join spaces that are one room, or split one that covers two."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

from shapely.geometry import LineString, MultiPolygon, Polygon
from shapely.ops import split, unary_union

# Two spaces with a wall between them still can be joined; farther apart they are not
# the same room.
MAX_GAP_M = 0.45
_MIN_PART_SHARE = 0.03


class SpaceEditError(ValueError):
    """The change makes no sense; the message is for the user."""


def outline(vertices: Any) -> Polygon:
    polygon = Polygon([(float(v["x"]), float(v["y"])) for v in vertices])
    if not polygon.is_valid:
        fixed = polygon.buffer(0)
        polygon = (
            max(fixed.geoms, key=lambda p: p.area) if isinstance(fixed, MultiPolygon) else fixed
        )
    if polygon.is_empty or polygon.area <= 0:
        raise SpaceEditError("El espacio no tiene un contorno válido")
    return polygon


def as_vertices(polygon: Polygon) -> list[dict[str, float]]:
    return [{"x": round(x, 6), "y": round(y, 6)} for x, y in list(polygon.exterior.coords)[:-1]]


def merge(outlines: Sequence[Polygon]) -> Polygon:
    """One outline around several spaces, closing the wall left between them."""
    if len(outlines) < 2:
        raise SpaceEditError("Elige al menos dos espacios")
    reach = MAX_GAP_M / 2
    joined = unary_union([o.buffer(reach, join_style="mitre") for o in outlines])
    joined = joined.buffer(-reach, join_style="mitre")
    if not isinstance(joined, Polygon):
        raise SpaceEditError("Los espacios no están juntos")
    return Polygon(joined.exterior).simplify(0.005)


def divide(polygon: Polygon, start: tuple[float, float], end: tuple[float, float]) -> list[Polygon]:
    """Parts at each side of a line, whatever its length: the main two come first."""
    dx, dy = end[0] - start[0], end[1] - start[1]
    if dx == 0 and dy == 0:
        raise SpaceEditError("La línea necesita dos puntos distintos")
    left, bottom, right, top = polygon.bounds
    factor = 2 * ((right - left) + (top - bottom)) / (dx**2 + dy**2) ** 0.5
    line = LineString(
        [
            (start[0] - dx * factor, start[1] - dy * factor),
            (end[0] + dx * factor, end[1] + dy * factor),
        ]
    )
    parts = [part for part in split(polygon, line).geoms if isinstance(part, Polygon)]
    if len(parts) < 2:
        raise SpaceEditError("La línea no cruza el espacio")
    sides: dict[bool, list[Polygon]] = {True: [], False: []}
    for part in parts:
        point = part.representative_point()
        sides[(point.x - start[0]) * dy - (point.y - start[1]) * dx > 0].append(part)
    biggest = [max(side, key=lambda p: p.area) for side in sides.values() if side]
    if len(biggest) < 2 or any(p.area < _MIN_PART_SHARE * polygon.area for p in biggest):
        raise SpaceEditError("Una de las partes queda demasiado pequeña")
    # A room with corners may give more pieces; none is lost unless it is a sliver
    others = [
        part
        for part in parts
        if not any(part is main for main in biggest)
        and part.area >= _MIN_PART_SHARE * polygon.area
    ]
    return [*biggest, *others]
