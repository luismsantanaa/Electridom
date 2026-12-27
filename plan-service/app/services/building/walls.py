"""Walls of a level as center lines with their thickness, and openings cut in them."""

from __future__ import annotations

import math
from collections.abc import Sequence
from typing import Any

# Distance between the two faces of a wall, in meters.
FACES_M = (0.07, 0.32)
_PARALLEL = 0.02  # sine of the largest angle between the faces of one wall
_MIN_PIECE_M = 0.05

Point = tuple[float, float]
Wall = dict[str, Any]
Span = tuple[float, float]


def ends(wall: Wall) -> tuple[Point, Point]:
    return (wall["x1"], wall["y1"]), (wall["x2"], wall["y2"])


def _wall(start: Point, end: Point, thickness: float | None) -> Wall:
    wall: Wall = {
        "x1": round(start[0], 3),
        "y1": round(start[1], 3),
        "x2": round(end[0], 3),
        "y2": round(end[1], 3),
    }
    if thickness is not None:
        wall["thickness"] = round(thickness, 3)
    return wall


def subtract(span: Span, holes: Sequence[Span]) -> list[Span]:
    """Parts of a span that no hole covers."""
    left = [span]
    for start, end in holes:
        left = [
            part
            for a, b in left
            for part in ((a, min(b, start)), (max(a, end), b))
            if part[1] - part[0] > 1e-6
        ]
    return left


def join_faces(faces: Sequence[Wall]) -> list[Wall]:
    """Turn the two faces a wall is drawn with into one wall with its real thickness.

    A face without a partner stays as it was, with the standard thickness.
    """
    lines = []
    for face in faces:
        (x1, y1), (x2, y2) = ends(face)
        length = math.hypot(x2 - x1, y2 - y1)
        if length >= _MIN_PIECE_M:
            lines.append(((x1, y1), ((x2 - x1) / length, (y2 - y1) / length), length))
    order = sorted(range(len(lines)), key=lambda i: -lines[i][2])
    used: dict[int, list[Span]] = {i: [] for i in order}
    walls: list[Wall] = []

    for i in order:
        (ox, oy), (ux, uy), length = lines[i]
        partners = []
        for j in order:
            if j == i:
                continue
            (px, py), (vx, vy), other_length = lines[j]
            if abs(ux * vy - uy * vx) > _PARALLEL:
                continue
            offset = (px - ox) * -uy + (py - oy) * ux
            if not FACES_M[0] <= abs(offset) <= FACES_M[1]:
                continue
            a = (px - ox) * ux + (py - oy) * uy
            direction = ux * vx + uy * vy
            partners.append((abs(offset), j, offset, a, direction, other_length))
        for _, j, offset, a, direction, other_length in sorted(partners):
            b = a + direction * other_length
            overlap = (max(0.0, min(a, b)), min(length, max(a, b)))
            if overlap[1] - overlap[0] < _MIN_PIECE_M:
                continue
            for start, end in subtract(overlap, used[i]):
                along = sorted(((start - a) * direction, (end - a) * direction))
                # The same stretch of the other face may already belong to another wall
                free = subtract((along[0], along[1]), used[j])
                if len(free) != 1 or free[0][1] - free[0][0] < _MIN_PIECE_M:
                    continue
                first, last = sorted(a + direction * t for t in free[0])
                middle = (ox - uy * offset / 2, oy + ux * offset / 2)
                walls.append(
                    _wall(
                        (middle[0] + ux * first, middle[1] + uy * first),
                        (middle[0] + ux * last, middle[1] + uy * last),
                        abs(offset),
                    )
                )
                used[i].append((first, last))
                used[j].append(free[0])
        for start, end in subtract((0.0, length), used[i]):
            # Short leftovers are the corners, already covered by the walls that meet there
            if end - start > FACES_M[1]:
                walls.append(
                    _wall((ox + ux * start, oy + uy * start), (ox + ux * end, oy + uy * end), None)
                )
                used[i].append((start, end))
    return walls


def cut(walls: Sequence[Wall], start: Point, end: Point, reach: float = 0.25) -> list[Wall]:
    """Walls with a gap between two points, for a door or a window."""
    width = math.dist(start, end)
    if width < _MIN_PIECE_M:
        return list(walls)
    result: list[Wall] = []
    for wall in walls:
        (x1, y1), (x2, y2) = ends(wall)
        length = math.hypot(x2 - x1, y2 - y1)
        if length < _MIN_PIECE_M:
            continue
        ux, uy = (x2 - x1) / length, (y2 - y1) / length
        across = [abs((p[0] - x1) * -uy + (p[1] - y1) * ux) for p in (start, end)]
        along = sorted((p[0] - x1) * ux + (p[1] - y1) * uy for p in (start, end))
        if max(across) > reach or along[1] <= 0 or along[0] >= length:
            result.append(wall)
            continue
        result += [
            _wall((x1 + ux * a, y1 + uy * a), (x1 + ux * b, y1 + uy * b), wall.get("thickness"))
            for a, b in subtract((0.0, length), [(along[0], along[1])])
            if b - a >= _MIN_PIECE_M
        ]
    return result
