"""Find stairs and shelves in a plan: runs of equal, parallel and evenly spaced lines."""

from __future__ import annotations

import math
from collections import defaultdict
from dataclasses import dataclass

import shapely
from shapely import affinity
from shapely.geometry import LineString, Polygon, box
from shapely.ops import polygonize

from app.services.dxf.parser import DxfEntities

Point2D = tuple[float, float]

MIN_TREADS = 4
TREAD_LENGTH_M = (0.7, 2.5)
GOING_M = (0.22, 0.36)  # depth of a step
# Rods or folded clothes on a shelf, drawn every few centimeters.
MIN_SHELF_LINES = 8
SHELF_DEPTH_M = (0.3, 0.9)
SHELF_SPACING_M = (0.02, 0.1)
_SAME_LINE_M = 0.01  # the same line drawn twice
_SPACING_TOLERANCE_M = 0.02
# Landings and winders are small closed shapes next to the treads.
_MAX_LANDING_M2 = 3.0
_MAX_STAIRS_M2 = 20.0
_MIN_STAIRS_SHARE = 0.4  # of the room, taken by the treads
_WALL_THICKNESS_M = 0.2


@dataclass(frozen=True)
class _Tread:
    offset: float  # distance along the run
    start: float
    end: float


def _segments(entities: DxfEntities) -> list[tuple[Point2D, Point2D]]:
    pairs = [(line.start, line.end) for line in entities.lines]
    for poly in entities.polylines:
        points = poly.points + (poly.points[:1] if poly.is_closed else [])
        pairs.extend(zip(points, points[1:]))
    return pairs


def _runs(
    segments: list[tuple[Point2D, Point2D]],
    length: tuple[float, float],
    spacing: tuple[float, float],
    count: int,
) -> list[Polygon]:
    """Rectangle covered by each run of ``count`` or more equal lines."""
    rows: dict[tuple[int, float, float], list[_Tread]] = defaultdict(list)
    for (x1, y1), (x2, y2) in segments:
        if not length[0] <= math.hypot(x2 - x1, y2 - y1) <= length[1]:
            continue
        degrees = round(math.degrees(math.atan2(y2 - y1, x2 - x1))) % 180
        ux, uy = math.cos(math.radians(degrees)), math.sin(math.radians(degrees))
        start, end = sorted((x1 * ux + y1 * uy, x2 * ux + y2 * uy))
        key = (degrees, round(start, 1), round(end, 1))
        rows[key].append(_Tread(y1 * ux - x1 * uy, start, end))

    found: list[Polygon] = []
    for (degrees, _, _), group in rows.items():
        group.sort(key=lambda t: t.offset)
        run = [group[0]]
        for tread in [*group[1:], None]:
            if tread is not None:
                step = tread.offset - run[-1].offset
                if step < _SAME_LINE_M:
                    continue
                steady = len(run) < 2 or (
                    abs(step - (run[-1].offset - run[-2].offset)) <= _SPACING_TOLERANCE_M
                )
                if spacing[0] <= step <= spacing[1] and steady:
                    run.append(tread)
                    continue
            if len(run) >= count:
                flat = box(run[0].start, run[0].offset, run[0].end, run[-1].offset)
                found.append(affinity.rotate(flat, degrees, origin=(0, 0)))
            if tread is not None:
                run = [tread]
    return found


def count_treads(entities: DxfEntities, stairs: Polygon) -> int | None:
    """Steps drawn inside a staircase, adding up its flights."""
    near = stairs.buffer(0.5)
    segments = [s for s in _segments(entities) if LineString(s).within(near)]
    total = 0
    counted: list[Polygon] = []
    for run in _runs(segments, TREAD_LENGTH_M, GOING_M, MIN_TREADS):
        if _share(run, stairs) < 0.5 or any(_share(run, other) > 0.5 for other in counted):
            continue
        counted.append(run)
        sides = list(run.exterior.coords)
        depths = sorted(math.dist(sides[i], sides[i + 1]) for i in range(2))
        lines = [s for s in segments if LineString(s).within(run.buffer(0.05))]
        treads = [s for s in lines if TREAD_LENGTH_M[0] <= math.dist(*s) <= TREAD_LENGTH_M[1]]
        # The run spans from the first line to the last one
        spacing = min(depths[0], depths[1])
        total += max(len({round(_offset(s, run), 1) for s in treads}) - 1, 1) if spacing else 0
    return total or None


def _offset(segment: tuple[Point2D, Point2D], run: Polygon) -> float:
    """Position of a tread along its flight."""
    corners = list(run.exterior.coords)
    middle = ((segment[0][0] + segment[1][0]) / 2, (segment[0][1] + segment[1][1]) / 2)
    (ax, ay), (bx, by) = segment
    length = math.hypot(bx - ax, by - ay) or 1.0
    away = (middle[0] - corners[0][0]) * -(by - ay) + (middle[1] - corners[0][1]) * (bx - ax)
    return float(away / length)


def find_shelves(entities: DxfEntities) -> list[Polygon]:
    """Strips of close parallel lines, as shelves and hanging rails are drawn."""
    return _runs(_segments(entities), SHELF_DEPTH_M, SHELF_SPACING_M, MIN_SHELF_LINES)


def rooms_with_stairs(entities: DxfEntities, rooms: list[Polygon]) -> list[Polygon]:
    """Rooms that are a staircase: treads fill most of them.

    Floor tiles also are evenly spaced lines, but they run in both directions.
    """
    runs = _runs(_segments(entities), TREAD_LENGTH_M, GOING_M, MIN_TREADS)
    found = []
    for room in rooms:
        inside = [run for run in runs if _share(run, room) >= 0.5]
        if not inside or any(_share(a, b) > 0.5 for i, a in enumerate(inside) for b in inside[:i]):
            continue
        if sum(run.area for run in inside) >= _MIN_STAIRS_SHARE * room.area:
            found.append(room)
    return found


def find_stairs(entities: DxfEntities, rooms: list[Polygon]) -> list[Polygon]:
    """Outline of each staircase outside the detected rooms, landings included.

    The treads usually cut a staircase into pieces too small to be rooms. ``entities`` are
    in meters.
    """
    segments = _segments(entities)
    runs = _runs(segments, TREAD_LENGTH_M, GOING_M, MIN_TREADS)
    flights = [run for run in runs if all(_share(run, room) < 0.5 for room in rooms)]
    if not flights:
        return []

    found: list[Polygon] = []
    pending = flights
    while pending:
        stairs = pending.pop()
        area = stairs.buffer(4.0)
        lines = [LineString(s) for s in segments if LineString(s).intersects(area)]
        faces = [
            face
            for face in polygonize(shapely.unary_union(lines, grid_size=0.01))
            if face.area <= _MAX_LANDING_M2
            and all(_share(face, room) < 0.5 for room in rooms)
            and not face.buffer(-_WALL_THICKNESS_M / 2 - 0.02).is_empty
        ]
        grown = True
        while grown and stairs.area < _MAX_STAIRS_M2:
            grown = False
            for face in list(faces):
                if face.buffer(0.02).intersection(stairs).area >= 0.02 * TREAD_LENGTH_M[0]:
                    stairs = stairs.union(face)
                    faces.remove(face)
                    grown = True
        together = [f for f in pending if f.distance(stairs) <= _WALL_THICKNESS_M]
        pending = [f for f in pending if f not in together]
        stairs = shapely.unary_union([stairs, *together]).buffer(0.1, join_style="mitre")
        stairs = stairs.buffer(-0.1, join_style="mitre")
        if isinstance(stairs, Polygon) and not stairs.is_empty:
            found.append(Polygon(stairs.exterior))
    return found


def _share(piece: Polygon, room: Polygon) -> float:
    return float(piece.intersection(room).area / piece.area) if piece.area else 0.0
