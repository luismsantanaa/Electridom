"""Read the dimensions drawn by the draftsman and place them on the detected rooms.

A DIMENSION entity stores the exact points it measures, so it is the best evidence of the
size of a room. Plans usually have them on a separate copy of the floor plan ("PL.
DIMENSIONADO"), while rooms are detected on the architectural sheet. Both copies share
their walls, so the shift between them is found by matching equal wall segments; sheet
titles are not needed.
"""

from __future__ import annotations

import logging
import math
from collections import Counter, defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, Literal

from shapely import affinity
from shapely.geometry import Point, Polygon

from app.services.dxf.doors import Door
from app.services.dxf.parser import DxfEntities

logger = logging.getLogger(__name__)

Point2D = tuple[float, float]
Bounds = tuple[float, float, float, float]
Segment = tuple[Point2D, Point2D]

# Dimensions of one sheet are close to each other; sheets are further apart (meters).
_GROUP_GAP_M = 3.0
# Segments shorter than this are furniture and hatches; they would only add noise.
_MIN_WALL_M = 0.5
# A shift between two copies must be backed by this many equal segments, and by this share
# of the segments around the dimensions.
_MIN_MATCHES = 10
_MIN_MATCH_RATIO = 0.25

# A drawn dimension confirms a wall-to-wall distance within this error (meters).
EXACT_TOLERANCE_M = 0.03
# Up to a wall thickness away, the draftsman measured the same room to another face.
FACE_TOLERANCE_M = 0.2
# Consecutive dimensions of one chain share their extension line.
_CHAIN_GAP_M = 0.03
# A chain outside the room (along the facade) can also measure it, this far away.
_CHAIN_REACH_M = 4.0
# A doorway recess or a column is no deeper than a wall.
RECESS_DEPTH_M = 0.25

CONFIRMED = 0.99
CONFIRMED_OTHER_FACE = 0.9
# Without a dimension of its own, a side is as good as the plan it is measured on.
GEOMETRY_IN_VERIFIED_PLAN = 0.9
GEOMETRY_WITH_UNITS = 0.75
GEOMETRY_WITHOUT_UNITS = 0.4
# Outlines that are far from a rectangle have no single width and length.
_IRREGULAR_FILL = 0.7
_IRREGULAR_PENALTY = 0.15


@dataclass(frozen=True)
class DrawnDimension:
    """A dimension in meters, on the coordinates of the architectural sheet."""

    start: Point2D
    end: Point2D
    line: Point2D  # a point of the dimension line
    angle: float  # degrees
    value: float


@dataclass(frozen=True)
class Side:
    """Clear distance between two opposite walls."""

    value: float
    source: Literal["dimension", "geometry"]
    confidence: float


@dataclass(frozen=True)
class RoomMeasure:
    width: Side
    length: Side

    @property
    def confidence(self) -> float:
        return (self.width.confidence + self.length.confidence) / 2

    def as_dict(self) -> dict[str, Any]:
        # To the centimeter, halves up, as the numbers written on the plan.
        return {
            "width_m": round(self.width.value + 1e-6, 2),
            "length_m": round(self.length.value + 1e-6, 2),
            "width_source": self.width.source,
            "length_source": self.length.source,
            "confidence": round(self.confidence, 4),
        }


# --------------------------------------------------------------------------- reading


def _drawn_dimensions(entities: DxfEntities) -> list[DrawnDimension]:
    return [
        DrawnDimension(dim.start, dim.end, dim.def_point, dim.angle, dim.value)
        for dim in entities.measured
        if dim.start is not None and dim.end is not None and dim.value
    ]


def _groups(dimensions: list[DrawnDimension]) -> list[list[DrawnDimension]]:
    """Split the dimensions by sheet: groups separated by empty space."""

    def box(dim: DrawnDimension) -> Bounds:
        xs, ys = zip(dim.start, dim.end, dim.line)
        return (min(xs), min(ys), max(xs), max(ys))

    def near(a: Bounds, b: Bounds) -> bool:
        gap = _GROUP_GAP_M
        return (
            a[0] - gap <= b[2] and b[0] - gap <= a[2] and a[1] - gap <= b[3] and b[1] - gap <= a[3]
        )

    groups: list[tuple[Bounds, list[DrawnDimension]]] = []
    for dim in dimensions:
        bounds, members = box(dim), [dim]
        apart = []
        for other in groups:
            if near(bounds, other[0]):
                o = other[0]
                bounds = (
                    min(bounds[0], o[0]),
                    min(bounds[1], o[1]),
                    max(bounds[2], o[2]),
                    max(bounds[3], o[3]),
                )
                members = other[1] + members
            else:
                apart.append(other)
        groups = [*apart, (bounds, members)]
    return [members for _, members in groups]


def _long_segments(entities: DxfEntities, bounds: Bounds) -> list[Segment]:
    minx, miny, maxx, maxy = bounds
    pairs: list[Segment] = [(line.start, line.end) for line in entities.lines]
    for poly in entities.polylines:
        points = poly.points + (poly.points[:1] if poly.is_closed else [])
        pairs.extend(zip(points, points[1:]))
    found = []
    for start, end in pairs:
        if not (minx <= start[0] <= maxx and miny <= start[1] <= maxy):
            continue
        if math.dist(start, end) >= _MIN_WALL_M:
            first, second = sorted((start, end))
            found.append((first, second))
    return found


def _shift(source: list[Segment], target: list[Segment]) -> Point2D | None:
    """Displacement that puts ``source`` on ``target``, or None when they differ."""
    by_vector: dict[tuple[float, float], list[Point2D]] = defaultdict(list)
    for (x1, y1), (x2, y2) in source:
        by_vector[(round(x2 - x1, 2), round(y2 - y1, 2))].append((x1, y1))
    votes: Counter[tuple[float, float]] = Counter()
    exact: dict[tuple[float, float], list[Point2D]] = defaultdict(list)
    for (x1, y1), (x2, y2) in target:
        for x0, y0 in by_vector.get((round(x2 - x1, 2), round(y2 - y1, 2)), []):
            key = (round(x1 - x0, 1), round(y1 - y0, 1))
            votes[key] += 1
            exact[key].append((x1 - x0, y1 - y0))
    if not votes:
        return None
    # A shift near a rounding edge splits its votes, so gather the ones around the winner.
    (cx, cy), _ = votes.most_common(1)[0]
    around = [
        shift
        for key, shifts in exact.items()
        if abs(key[0] - cx) < 0.15 and abs(key[1] - cy) < 0.15
        for shift in shifts
    ]
    fine = Counter((round(x, 2), round(y, 2)) for x, y in around)
    (fx, fy), _ = fine.most_common(1)[0]
    agreeing = [(x, y) for x, y in around if abs(x - fx) <= 0.015 and abs(y - fy) <= 0.015]
    if len(agreeing) < max(_MIN_MATCHES, _MIN_MATCH_RATIO * min(len(source), len(target))):
        return None
    return (
        sum(x for x, _ in agreeing) / len(agreeing),
        sum(y for _, y in agreeing) / len(agreeing),
    )


def dimensions_on_sheets(
    entities: DxfEntities,
    sheets: Sequence[Bounds],
) -> list[list[DrawnDimension]]:
    """Dimensions that measure each sheet, moved onto its coordinates (all in meters)."""
    result: list[list[DrawnDimension]] = [[] for _ in sheets]
    targets = [_long_segments(entities, bounds) for bounds in sheets]
    for group in _groups(_drawn_dimensions(entities)):
        xs = [p[0] for d in group for p in (d.start, d.end, d.line)]
        ys = [p[1] for d in group for p in (d.start, d.end, d.line)]
        source = _long_segments(entities, (min(xs), min(ys), max(xs), max(ys)))
        shifts = [_shift(source, target) for target in targets]
        matching = [i for i, shift in enumerate(shifts) if shift is not None]
        if not matching:
            continue
        best = max(matching, key=lambda i: _overlap(source, targets[i], shifts[i]))
        dx, dy = shifts[best] or (0.0, 0.0)
        result[best].extend(
            DrawnDimension(
                (d.start[0] + dx, d.start[1] + dy),
                (d.end[0] + dx, d.end[1] + dy),
                (d.line[0] + dx, d.line[1] + dy),
                d.angle,
                d.value,
            )
            for d in group
        )
    logger.info("Drawn dimensions per sheet: %s", [len(dims) for dims in result])
    return result


def _overlap(source: list[Segment], target: list[Segment], shift: Point2D | None) -> int:
    """How many source segments exist on the target after the shift."""
    if shift is None:
        return 0
    known = {tuple(round(v, 1) for p in segment for v in p) for segment in target}
    return sum(
        tuple(round(p[i] + shift[i], 1) for p in segment for i in (0, 1)) in known
        for segment in source
    )


# --------------------------------------------------------------------------- measuring


def main_angle(polygon: Polygon) -> float:
    """Direction of the walls of a room, in degrees from 0 to 90."""
    weights: Counter[int] = Counter()
    exact: dict[int, list[tuple[float, float]]] = defaultdict(list)
    coords = list(polygon.exterior.coords)
    for (x1, y1), (x2, y2) in zip(coords, coords[1:]):
        length = math.hypot(x2 - x1, y2 - y1)
        angle = math.degrees(math.atan2(y2 - y1, x2 - x1)) % 90
        key = round(angle) % 90
        weights[key] += length  # type: ignore[assignment]
        exact[key].append((angle if angle < 89.5 else angle - 90, length))
    key = weights.most_common(1)[0][0]
    total = sum(length for _, length in exact[key]) or 1.0
    return sum(angle * length for angle, length in exact[key]) / total


def _wall_positions(coords: list[Point2D], axis: int) -> tuple[float, float]:
    """Clear extent of a straightened room along one axis.

    Doorway recesses stick out of the room by the thickness of the wall, so near each end
    the longest wall counts, not the outermost point.
    """
    walls: list[tuple[float, float]] = []  # (position, length)
    for a, b in zip(coords, coords[1:]):
        if abs(a[axis] - b[axis]) <= 0.02:
            walls.append(((a[axis] + b[axis]) / 2, abs(a[1 - axis] - b[1 - axis])))
    values = [c[axis] for c in coords]

    def dominant(limit: float) -> float:
        near = [(pos, size) for pos, size in walls if abs(pos - limit) <= RECESS_DEPTH_M]
        if not near:
            return limit
        return max(near, key=lambda w: sum(s for p, s in near if abs(p - w[0]) <= 0.02))[0]

    return dominant(min(values)), dominant(max(values))


def _rows(dims: Sequence[DrawnDimension], angle: float, axis: int) -> list[list[_Span]]:
    """Dimensions parallel to an axis of the straightened room, grouped by line."""
    cos, sin = math.cos(math.radians(-angle)), math.sin(math.radians(-angle))

    def turn(p: Point2D) -> Point2D:
        return (p[0] * cos - p[1] * sin, p[0] * sin + p[1] * cos)

    rows: dict[int, list[_Span]] = defaultdict(list)
    for dim in dims:
        off = (dim.angle - angle - 90 * axis) % 180
        if min(off, 180 - off) > 2:
            continue
        start, end = sorted((turn(dim.start)[axis], turn(dim.end)[axis]))
        cross = turn(dim.line)[1 - axis]
        rows[round(cross / 0.05)].append(_Span(start, end, cross, dim.value))
    return [sorted(row, key=lambda s: s.start) for row in rows.values()]


@dataclass(frozen=True)
class _Span:
    start: float
    end: float
    cross: float
    value: float


def _chains(row: list[_Span]) -> list[_Span]:
    """Every run of consecutive dimensions of a line, added up.

    A run never starts or ends with the thickness of a wall: that is not part of the room.
    """
    chains: list[_Span] = []
    for i, first in enumerate(row):
        if first.value <= RECESS_DEPTH_M:
            continue
        end, value = first.end, first.value
        chains.append(first)
        for span in row[i + 1 :]:
            if abs(span.start - end) > _CHAIN_GAP_M:
                continue
            end, value = span.end, value + span.value
            if span.value > RECESS_DEPTH_M:
                chains.append(_Span(first.start, end, first.cross, value))
    return chains


def _measure_side(
    coords: list[Point2D],
    axis: int,
    rows: list[list[_Span]],
    geometry_confidence: float,
) -> Side:
    low, high = _wall_positions(coords, axis)
    cross = [c[1 - axis] for c in coords]
    best: tuple[float, float] | None = None  # (error, value)
    for chain in (chain for row in rows for chain in _chains(row)):
        error = max(abs(chain.start - low), abs(chain.end - high))
        distance = max(min(cross) - chain.cross, chain.cross - max(cross), 0.0)
        limit = FACE_TOLERANCE_M if distance == 0 else EXACT_TOLERANCE_M
        if error <= limit and distance <= _CHAIN_REACH_M and (best is None or error < best[0]):
            best = (error, chain.value)
    if best is None:
        return Side(high - low, "geometry", geometry_confidence)
    exact = best[0] <= EXACT_TOLERANCE_M
    return Side(best[1], "dimension", CONFIRMED if exact else CONFIRMED_OTHER_FACE)


def _straight(polygon: Polygon, angle: float) -> list[Point2D]:
    turned = affinity.rotate(polygon, -angle, origin=(0, 0))
    # Tessellated arcs and split walls add points that are not corners.
    return [(float(x), float(y)) for x, y in turned.simplify(0.01).exterior.coords]


def measure_room(
    polygon: Polygon,
    dims: Sequence[DrawnDimension],
    *,
    known_units: bool = True,
) -> RoomMeasure:
    """Clear width and length of a room, confirmed by the drawn dimensions when possible."""
    angle = main_angle(polygon)
    coords = _straight(polygon, angle)
    base = (
        GEOMETRY_IN_VERIFIED_PLAN
        if dims
        else GEOMETRY_WITH_UNITS
        if known_units
        else GEOMETRY_WITHOUT_UNITS
    )
    hull = Polygon(coords).minimum_rotated_rectangle.area
    if hull > 0 and polygon.area / hull < _IRREGULAR_FILL:
        base -= _IRREGULAR_PENALTY
    sides = [_measure_side(coords, axis, _rows(dims, angle, axis), base) for axis in (0, 1)]
    return RoomMeasure(width=sides[0], length=sides[1])


def trim_doorways(polygon: Polygon, doors: Sequence[Door]) -> Polygon:
    """Take the doorway recesses out of a room: that floor belongs to the wall.

    Doors are shut on one face of the wall, so the room on the other side keeps a recess as
    wide as the door and as deep as the wall. ``doors`` are in meters.
    """
    angle = main_angle(polygon)
    turned = affinity.rotate(polygon, -angle, origin=(0, 0))
    coords = _straight(polygon, angle)
    low_x, high_x = _wall_positions(coords, 0)
    low_y, high_y = _wall_positions(coords, 1)
    clear = Polygon([(low_x, low_y), (high_x, low_y), (high_x, high_y), (low_x, high_y)])
    centers = [
        Point((d.hinge[0] + d.closed_end[0]) / 2, (d.hinge[1] + d.closed_end[1]) / 2) for d in doors
    ]
    outside = turned.difference(clear)
    result = turned
    for piece in getattr(outside, "geoms", [outside]):
        if piece.is_empty or piece.area < 1e-6:
            continue
        original = affinity.rotate(piece, angle, origin=(0, 0))
        if any(original.distance(center) <= RECESS_DEPTH_M for center in centers):
            result = result.difference(piece.buffer(1e-6, join_style="mitre"))
    if not isinstance(result, Polygon) or result.is_empty:
        return polygon
    return affinity.rotate(result, angle, origin=(0, 0)) if result is not turned else polygon


def wall_between(
    polygon: Polygon,
    first: Point2D,
    second: Point2D,
    dims: Sequence[DrawnDimension],
) -> tuple[float, int, float] | None:
    """Find a partly open wall between two points of the same room.

    Returns (position, axis, angle) of the cut, in the straightened coordinates. The proof
    is a dimension as short as a wall between the ones that measure each side.
    """
    angle = main_angle(polygon)
    cos, sin = math.cos(math.radians(-angle)), math.sin(math.radians(-angle))
    a, b = ((p[0] * cos - p[1] * sin, p[0] * sin + p[1] * cos) for p in (first, second))
    coords = _straight(polygon, angle)
    # The axis along which the labels are further apart comes first.
    for axis in sorted((0, 1), key=lambda i: -abs(a[i] - b[i])):
        low, high = sorted((a[axis], b[axis]))
        cross = [c[1 - axis] for c in coords]
        for row in _rows(dims, angle, axis):
            for before, wall, after in zip(row, row[1:], row[2:]):
                if (
                    0.05 <= wall.value <= RECESS_DEPTH_M
                    and low < wall.start
                    and wall.end < high
                    and min(cross) < wall.cross < max(cross)
                    and min(before.value, after.value) >= 1.0
                    and abs(before.end - wall.start) <= _CHAIN_GAP_M
                    and abs(after.start - wall.end) <= _CHAIN_GAP_M
                ):
                    return ((wall.start + wall.end) / 2, axis, angle)
    return None
