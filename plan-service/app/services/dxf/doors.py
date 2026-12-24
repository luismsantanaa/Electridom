"""Find doors in a plan: a straight leaf plus the arc it sweeps when it opens.

The shape is what identifies a door. Colors, layers and block names change from one
draftsman to another ("fggggg" is a door block in a real plan), so they are not used.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, replace

from shapely.geometry import LineString

from app.services.dxf.parser import ArcEntity, DxfEntities, LineEntity, PolylineEntity

Point2D = tuple[float, float]
Segment = tuple[Point2D, Point2D]
Style = tuple[str, int, int | None]

# Door leaf width range in meters: bathroom doors to wide entrance leaves.
MIN_DOOR_WIDTH_M = 0.5
MAX_DOOR_WIDTH_M = 1.3
# Doors are drawn open about 90 degrees; draftsmen often stop the arc at the leaf face.
MIN_SWING_DEGREES = 60.0
MAX_SWING_DEGREES = 100.0
# How far the leaf ends may be from the arc center and from the arc end, as a share of
# the radius. The center is often on the frame, a few centimeters away from the leaf.
_HINGE_TOLERANCE = 0.2
_LEAF_END_TOLERANCE = 0.12
# The closing line goes past the frame so it reaches the wall on both sides (meters).
_CLOSING_OVERLAP_M = 0.1


@dataclass(frozen=True)
class Door:
    """A door in drawing coordinates."""

    hinge: Point2D
    closed_end: Point2D  # where the leaf ends when the door is shut
    leaf_end: Point2D  # where the leaf ends as drawn, open
    leaf: tuple[Segment, ...] = ()  # lines that draw the leaf


def _arc_point(arc: ArcEntity, degrees: float) -> Point2D:
    angle = math.radians(degrees)
    return (
        arc.center[0] + arc.radius * math.cos(angle),
        arc.center[1] + arc.radius * math.sin(angle),
    )


def _style(entity: ArcEntity | LineEntity | PolylineEntity) -> Style:
    return (entity.layer, entity.color, entity.true_color)


def _segments(entities: DxfEntities) -> list[tuple[Segment, Style]]:
    segments = [((line.start, line.end), _style(line)) for line in entities.lines]
    for poly in entities.polylines:
        points = poly.points + (poly.points[:1] if poly.is_closed else [])
        segments.extend((pair, _style(poly)) for pair in zip(points, points[1:]))
    return segments


def _reaches(segment: Segment, hinge: Point2D, tip: Point2D, radius: float) -> bool:
    """True when the segment runs from the hinge to ``tip``, in either direction."""
    start, end = segment
    return any(
        math.dist(a, hinge) <= _HINGE_TOLERANCE * radius
        and math.dist(b, tip) <= _LEAF_END_TOLERANCE * radius
        for a, b in ((start, end), (end, start))
    )


def _door_of(
    arc: ArcEntity,
    segments: list[tuple[Segment, Style]],
    scale: float,
) -> Door | None:
    swing = (arc.end_angle - arc.start_angle) % 360
    if not MIN_DOOR_WIDTH_M <= arc.radius * scale <= MAX_DOOR_WIDTH_M:
        return None
    if not MIN_SWING_DEGREES <= swing <= MAX_SWING_DEGREES:
        return None
    ends = (_arc_point(arc, arc.start_angle), _arc_point(arc, arc.end_angle))
    found = [
        [(s, style) for s, style in segments if _reaches(s, arc.center, tip, arc.radius)]
        for tip in ends
    ]
    # Walls and thresholds run a few centimeters away from the leaf. The leaf is drawn in
    # the same style as its arc, so prefer those lines and fall back to any other.
    same_style = [[s for s, style in side if style == _style(arc)] for side in found]
    leaves = same_style if any(same_style) else [[s for s, _ in side] for side in found]
    with_leaf = [bool(side) for side in leaves]
    # Equal lines at both ends are a quarter circle (table, counter), not a door.
    if with_leaf == [True, False]:
        return Door(arc.center, ends[1], ends[0], tuple(leaves[0]))
    if with_leaf == [False, True]:
        return Door(arc.center, ends[0], ends[1], tuple(leaves[1]))
    return None


def find_doors(entities: DxfEntities, scale: float = 1.0) -> list[Door]:
    """Return the doors of a drawing. ``scale`` converts drawing units to meters."""
    segments = _segments(entities)
    doors = (_door_of(arc, segments, scale) for arc in entities.arcs)
    return [door for door in doors if door is not None]


def without_door_leaves(segments: list[Segment], doors: list[Door]) -> list[Segment]:
    """Drop the segments that draw an open door leaf."""
    leaves = {segment for door in doors for segment in door.leaf}
    return [segment for segment in segments if segment not in leaves]


def close_doorways(entities: DxfEntities, doors: list[Door], scale: float = 1.0) -> DxfEntities:
    """Return the entities with every door shut.

    The swing arc and the open leaf are removed, because they cut a piece out of the room
    floor, and a line across the doorway closes the room.
    """
    if not doors:
        return entities
    swings = {(door.hinge, frozenset((door.closed_end, door.leaf_end))) for door in doors}
    arcs = [
        arc
        for arc in entities.arcs
        if (
            arc.center,
            frozenset((_arc_point(arc, arc.start_angle), _arc_point(arc, arc.end_angle))),
        )
        not in swings
    ]
    leaves = {segment for door in doors for segment in door.leaf}
    lines = [line for line in entities.lines if (line.start, line.end) not in leaves]
    for door in doors:
        overlap = _CLOSING_OVERLAP_M / scale / math.dist(door.hinge, door.closed_end)
        dx = (door.closed_end[0] - door.hinge[0]) * overlap
        dy = (door.closed_end[1] - door.hinge[1]) * overlap
        lines.append(
            LineEntity(
                start=(door.hinge[0] - dx, door.hinge[1] - dy),
                end=(door.closed_end[0] + dx, door.closed_end[1] + dy),
            )
        )
    return replace(entities, arcs=arcs, lines=lines)


def cut_doorway(segment: LineString, door: Door, wall_depth: float) -> list[LineString]:
    """Remove the part of a wall segment that crosses the doorway.

    Only segments that run along the doorway are cut: both wall faces and the threshold,
    up to ``wall_depth`` away from the closed leaf.
    """
    opening = LineString([door.hinge, door.closed_end])
    (x1, y1), (x2, y2) = segment.coords[0], segment.coords[-1]
    ox, oy = door.closed_end[0] - door.hinge[0], door.closed_end[1] - door.hinge[1]
    cross = abs((x2 - x1) * oy - (y2 - y1) * ox)
    if cross > math.sin(math.radians(10)) * segment.length * opening.length:
        return [segment]
    rest = segment.difference(opening.buffer(wall_depth, cap_style="flat"))
    if rest.is_empty:
        return []
    return [part for part in getattr(rest, "geoms", [rest]) if part.length > 0]
