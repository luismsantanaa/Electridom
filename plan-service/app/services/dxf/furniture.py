"""Find furniture in a plan and use it to complete and name the rooms.

Furniture is drawn as blocks. Block names change from one draftsman to another ("in-mo3"
is a toilet in a real plan), so each block is recognised by its size and by the curves it
contains. Anything that does not match a rule is "other": it is drawn in 3D, but it says
nothing about the room.
"""

from __future__ import annotations

import math
from collections.abc import Iterable
from dataclasses import dataclass, replace
from typing import Any

from shapely.geometry import Point, Polygon

from app.services.dxf.doors import find_doors
from app.services.dxf.parser import DxfEntities, TextEntity
from app.services.dxf.space_interpretation import TYPE_DISPLAY, room_label_of

Point2D = tuple[float, float]
Range = tuple[float, float]

# Sizes in meters: smaller blocks are symbols, larger ones are sheets or whole floors.
MIN_SIZE_M = 0.3
MAX_SIZE_M = 6.0

# (short side, long side) ranges in meters.
_STOVE_SIZE: tuple[Range, Range] = ((0.4, 0.8), (0.45, 1.1))
_SINK_SIZE: tuple[Range, Range] = ((0.35, 0.65), (0.7, 1.4))
_TUB_SIZE: tuple[Range, Range] = ((0.5, 0.95), (1.35, 2.0))
_TOILET_SIZE: tuple[Range, Range] = ((0.33, 0.6), (0.55, 0.85))
_CAR_SIZE: tuple[Range, Range] = ((1.5, 2.3), (3.4, 5.6))
_BED_SIZE: tuple[Range, Range] = ((0.85, 2.3), (1.85, 3.1))

_BURNER_RADIUS: Range = (0.04, 0.16)
_DRAIN_RADIUS: Range = (0.01, 0.06)
_BOWL_RADIUS: Range = (0.08, 0.35)
_MIN_BOWL_CURVE_M = 0.6  # length of the curved outline of a toilet
_MIN_CAR_LINES = 20

# Kinds whose linework is never part of a room outline. A tub or a stove against the wall
# would cut its own area out of the room, and a car would be taken as a small room.
NOT_OUTLINE = frozenset({"stove", "sink", "tub", "toilet", "car"})
# A closed strip up to this wide (meters) with a sink in it is a kitchen counter.
MAX_COUNTER_WIDTH_M = 0.8

_ROOM_TYPE = {
    "toilet": "bano",
    "tub": "bano",
    "stove": "cocina",
    "car": "garaje",
    "bed": "dormitorio",
    "stairs": "escalera",
}


@dataclass(frozen=True)
class Furniture:
    """A piece of furniture, in meters."""

    kind: str  # stove, sink, tub, toilet, car, bed, stairs or other
    block: str  # block name
    corners: tuple[Point2D, Point2D, Point2D, Point2D]
    members: frozenset[int]  # block references that draw it

    @property
    def center(self) -> Point2D:
        return (
            sum(x for x, _ in self.corners) / 4,
            sum(y for _, y in self.corners) / 4,
        )


@dataclass
class _Shape:
    """Geometry drawn by one block reference and the ones nested in it, in meters."""

    points: list[Point2D]
    circles: list[tuple[Point2D, float]]
    curves: list[tuple[float, float]]  # (radius, length)
    lines: int = 0

    def add(self, other: _Shape) -> None:
        self.points += other.points
        self.circles += other.circles
        self.curves += other.curves
        self.lines += other.lines


def _within(value: float, limits: Range) -> bool:
    return limits[0] <= value <= limits[1]


def _shapes(entities: DxfEntities, scale: float) -> list[_Shape]:
    """Own geometry of every block reference (nested ones not included)."""
    shapes = [_Shape([], [], []) for _ in entities.block_refs]

    def scaled(point: Point2D) -> Point2D:
        return (point[0] * scale, point[1] * scale)

    for line in entities.lines:
        if line.block is not None:
            shapes[line.block].points += [scaled(line.start), scaled(line.end)]
            shapes[line.block].lines += 1
    for poly in entities.polylines:
        if poly.block is not None:
            shapes[poly.block].points += [scaled(p) for p in poly.points]
            shapes[poly.block].lines += max(1, len(poly.points) - 1)
    for arc in entities.arcs:
        if arc.block is not None:
            sweep = (arc.end_angle - arc.start_angle) % 360 or 360.0
            radius = arc.radius * scale
            cx, cy = scaled(arc.center)
            for k in range(9):
                angle = math.radians(arc.start_angle + sweep * k / 8)
                shapes[arc.block].points.append(
                    (cx + radius * math.cos(angle), cy + radius * math.sin(angle))
                )
            shapes[arc.block].curves.append((radius, radius * math.radians(sweep)))
    for circle in entities.circles:
        if circle.block is not None:
            radius = circle.radius * scale
            cx, cy = scaled(circle.center)
            shapes[circle.block].points += [
                (cx - radius, cy),
                (cx + radius, cy),
                (cx, cy - radius),
                (cx, cy + radius),
            ]
            shapes[circle.block].circles.append(((cx, cy), radius))
    for ellipse in entities.ellipses:
        if ellipse.block is not None:
            major = math.hypot(*ellipse.major_axis) * scale
            sweep = (ellipse.end_param - ellipse.start_param) % math.tau or math.tau
            mean = major * (1 + ellipse.ratio) / 2
            shapes[ellipse.block].curves.append((mean, mean * sweep))
    return shapes


def _rectangle(points: list[Point2D], degrees: float) -> tuple[Point2D, ...]:
    """Bounding rectangle of the points, aligned with the rotation of the block."""
    cos, sin = math.cos(math.radians(degrees)), math.sin(math.radians(degrees))
    us = [x * cos + y * sin for x, y in points]
    vs = [y * cos - x * sin for x, y in points]
    corners = [(min(us), min(vs)), (max(us), min(vs)), (max(us), max(vs)), (min(us), max(vs))]
    return tuple((u * cos - v * sin, u * sin + v * cos) for u, v in corners)


def _is_burner_grid(circles: list[tuple[Point2D, float]]) -> bool:
    """True for four or more burners at different places; concentric rings count once."""
    centers: list[Point2D] = []
    for center, radius in circles:
        if _within(radius, _BURNER_RADIUS) and all(math.dist(center, c) > 0.12 for c in centers):
            centers.append(center)
    return 4 <= len(centers) <= 6


def _kind(shape: _Shape, short: float, long: float) -> str:
    def fits(size: tuple[Range, Range]) -> bool:
        return _within(short, size[0]) and _within(long, size[1])

    has_drain = any(_within(radius, _DRAIN_RADIUS) for _, radius in shape.circles)
    bowl = sum(length for radius, length in shape.curves if _within(radius, _BOWL_RADIUS))
    if fits(_STOVE_SIZE) and _is_burner_grid(shape.circles):
        return "stove"
    if fits(_SINK_SIZE) and has_drain:
        return "sink"
    if fits(_TUB_SIZE) and has_drain:
        return "tub"
    if fits(_TOILET_SIZE) and bowl >= _MIN_BOWL_CURVE_M:
        return "toilet"
    if fits(_CAR_SIZE) and shape.lines >= _MIN_CAR_LINES:
        return "car"
    if fits(_BED_SIZE):
        return "bed"
    return "other"


def find_furniture(entities: DxfEntities, scale: float = 1.0) -> list[Furniture]:
    """Return the furniture of a drawing parsed with ``expand_blocks=True``.

    ``scale`` converts drawing units to meters. Whole floors are often a block too, so a
    reference that is too large is opened to look at the ones nested in it.
    """
    refs = entities.block_refs
    own = _shapes(entities, scale)
    children: list[list[int]] = [[] for _ in refs]
    for index, ref in enumerate(refs):
        if ref.parent is not None:
            children[ref.parent].append(index)

    # Nested references always come after their parent.
    shapes = [_Shape(list(s.points), list(s.circles), list(s.curves), s.lines) for s in own]
    members: list[set[int]] = [{index} for index in range(len(refs))]
    for index in range(len(refs) - 1, -1, -1):
        parent = refs[index].parent
        if parent is not None:
            shapes[parent].add(shapes[index])
            members[parent] |= members[index]

    hinges = {door.hinge for door in find_doors(entities, scale)}
    doors = {arc.block for arc in entities.arcs if arc.center in hinges}

    def visit(indices: Iterable[int]) -> list[Furniture]:
        found: list[Furniture] = []
        for index in indices:
            if not shapes[index].points:
                continue
            corners = _rectangle(shapes[index].points, refs[index].rotation)
            sides = (math.dist(corners[0], corners[1]), math.dist(corners[1], corners[2]))
            if max(sides) > MAX_SIZE_M:
                found += visit(children[index])
                continue
            if min(sides) < MIN_SIZE_M or doors & members[index]:
                continue
            kind = _kind(shapes[index], min(sides), max(sides))
            if kind in ("other", "bed"):
                # A set (bathroom, dining room) may be one block made of known pieces.
                nested = visit(children[index])
                if any(item.kind not in ("other", "bed") for item in nested):
                    found += nested
                    continue
            found.append(
                Furniture(kind, refs[index].name, corners, frozenset(members[index]))  # type: ignore[arg-type]
            )
        return found

    return visit(index for index, ref in enumerate(refs) if ref.parent is None)


def without_furniture(entities: DxfEntities, furniture: list[Furniture]) -> DxfEntities:
    """Drop the linework of fixtures and cars, which is never part of a room outline."""
    blocks = {i for item in furniture if item.kind in NOT_OUTLINE for i in item.members}
    if not blocks:
        return entities
    return replace(
        entities,
        lines=[line for line in entities.lines if line.block not in blocks],
        polylines=[poly for poly in entities.polylines if poly.block not in blocks],
        arcs=[arc for arc in entities.arcs if arc.block not in blocks],
    )


def merge_counters(polygons: list[Any], furniture: list[Furniture]) -> list[Any]:
    """Join a kitchen counter (narrow strip with a sink) to the room it opens to."""
    sinks = [Point(item.center) for item in furniture if item.kind == "sink"]
    rooms = list(polygons)
    for counter in polygons:
        if not any(counter.contains(sink) for sink in sinks):
            continue
        if not counter.buffer(-MAX_COUNTER_WIDTH_M / 2).is_empty:
            continue
        others = [room for room in rooms if room is not counter]
        if not others:
            continue
        room = max(others, key=lambda other: counter.intersection(other).length)
        joined = room.union(counter)
        if counter.intersection(room).length > 0 and isinstance(joined, Polygon):
            rooms = [joined if other is room else other for other in others]
    return rooms


def confirm_beds(
    furniture: list[Furniture],
    polygons: list[Any],
    texts: list[TextEntity],
) -> list[Furniture]:
    """Keep as beds only the blocks that this plan also draws in a labelled bedroom.

    A bed has the size of a dining set or a corner sofa. The labels of the plan tell which
    block is which; without that proof the piece is "other".
    """
    seen: dict[str, set[str]] = {}
    for polygon in polygons:
        labels = [
            label[1]
            for text in texts
            if (label := room_label_of(text.content)) and polygon.contains(Point(text.position))
        ]
        if not labels:
            continue
        for item in furniture:
            if item.kind == "bed" and polygon.contains(Point(item.center)):
                seen.setdefault(item.block, set()).update(labels)
    return [
        replace(item, kind="other")
        if item.kind == "bed" and seen.get(item.block) != {"dormitorio"}
        else item
        for item in furniture
    ]


def confirmed_by_furniture(space_type: str, polygon: Any, furniture: list[Furniture]) -> bool:
    """True when a room holds a piece that only belongs in that type of room."""
    return any(
        _ROOM_TYPE.get(item.kind) == space_type and polygon.contains(Point(item.center))
        for item in furniture
    )


def name_by_furniture(
    classification: dict[str, object],
    polygon: Any,
    furniture: list[Furniture],
) -> dict[str, object]:
    """Classify a room without label from what it contains; labels always win.

    When the furniture points to more than one type of room, it decides nothing.
    """
    method = str(classification["method"])
    if not method.startswith(("heuristic", "fallback")):
        return classification
    types = {
        _ROOM_TYPE[item.kind]
        for item in furniture
        if item.kind in _ROOM_TYPE and polygon.contains(Point(item.center))
    }
    if len(types) != 1:
        return classification
    [space_type] = types
    return {
        "space_type": space_type,
        "confidence": 0.9 if space_type == "escalera" else 0.7,
        "method": "furniture",
        "suggested_name": TYPE_DISPLAY[space_type],
    }
