"""Rooms of a corrected plan picture, once its scale is known.

Every threshold is in meters: that is what the reference length given by the user makes
possible, and what tells a wall from a door gap or a socket symbol.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, cast

import cv2
import numpy as np
from shapely import Polygon

from app.services.photo.correction import Image, faint_ink_mask

Point = tuple[float, float]
Segment = tuple[Point, Point]
Area = tuple[float, float, float, float]  # left, top, right, bottom

# The work is done at about this resolution, whatever the size of the photo.
_WORK_M_PER_PX = 0.018
_MAX_WORK_SIDE_PX = 5000
# White paper added around the area, so the outside of a tight drawing is found.
_MARGIN_M = 2.5
# Walls are straight lines at least this long; arcs, symbols and texts are not.
_MIN_LINE_M = 0.6
_LINE_GAP_M = 0.08
# Groups of lines smaller than this are furniture.
_MIN_WALL_EXTENT_M = 2.1
# The two faces of a wall are closer than this.
_WALL_M = 0.24
_DIVIDER_M = 0.04
# Openings up to this width separate two rooms, and rooms from the outside.
_DOOR_M = 1.05
_ENTRANCE_M = 2.2
# Notches up to this size are symbols drawn against a wall.
_NOTCH_M = 0.55
_DOOR_GAP_DEPTH = 0.45  # times the width of a door
_MIN_ROOM_M2 = 1.2
_WALL_LENGTHS_M = (0.4, 1.3, 2.4)
_THICKEST = 1.35  # times the usual wall
_THINNEST = 0.4
_MIN_BESIDE_ROOM = 0.4
# Two photos of the same floor differ by up to this much once their frames are matched.
_ALIGN_M = 0.8
_ALIGN_STRETCH = (0.97, 0.985, 1.0, 1.015, 1.03)
_ALIGN_BLUR_PX = 4
_ALIGN_TOLERANCE_PX = 5
# Sheets of the same floor score 0.37 or more, and unrelated ones 0.16 or less.
_MIN_LIKENESS = 0.25
_MIN_CONFIRMED_FRACTION = 0.3
_MIN_ROOM_SIDE_M = 0.8
# A room opens to the outside through an entrance, not through a whole side.
_MAX_OPEN_FRACTION = 0.25
_SIMPLIFY_M = 0.06


def meters_per_pixel(start: Point, end: Point, meters: float) -> float:
    """Scale of the picture from a segment of known length."""
    return meters / math.hypot(end[0] - start[0], end[1] - start[1])


def _box(size: int) -> Image:
    return np.ones((size, size), np.uint8)


def _straight_lines(ink: Image, length: int, gap: int) -> Image:
    """Horizontal and vertical lines, ignoring the short breaks of a pale line."""
    found = np.zeros_like(ink)
    for shape in ((1, length), (length, 1)):
        bridge = np.ones((min(shape[0], gap), min(shape[1], gap)), np.uint8)
        joined = cv2.morphologyEx(ink, cv2.MORPH_CLOSE, bridge)
        lines = cv2.morphologyEx(joined, cv2.MORPH_OPEN, np.ones(shape, np.uint8))
        found = cv2.bitwise_or(found, lines)
    return found


def _drop_small_groups(lines: Image, min_extent: float) -> Image:
    count, labels, stats, _ = cv2.connectedComponentsWithStats(cv2.dilate(lines, _box(3)))
    extent = np.maximum(stats[:, cv2.CC_STAT_WIDTH], stats[:, cv2.CC_STAT_HEIGHT])
    keep = extent >= min_extent
    keep[0] = False
    kept: Image = keep[np.asarray(labels, dtype=np.intp)]
    return np.where(kept, lines, 0).astype(np.uint8)


@dataclass(frozen=True)
class Placement:
    """Where a point of the picture is on the other sheet."""

    stretch_x: float = 1.0
    stretch_y: float = 1.0
    shift_x: float = 0.0
    shift_y: float = 0.0

    def x(self, at: float) -> float:
        return self.stretch_x * at + self.shift_x

    def y(self, at: float) -> float:
        return self.stretch_y * at + self.shift_y


def _confirmed_lines(lines: Image, other: Image, min_length: int) -> tuple[Image, Placement] | None:
    """Lines drawn on both sheets: the walls, without furniture or dimension lines.

    ``other`` covers more paper around the floor than ``lines``, so it can be looked for.
    Returns None when the sheets do not show the same floor.
    """
    shrink = 1 / 3

    def soft(mask: Image) -> Image:
        blurred = cv2.GaussianBlur((mask > 0).astype(np.float32), (0, 0), _ALIGN_BLUR_PX)
        return cast("Image", cv2.resize(blurred, None, fx=shrink, fy=shrink))

    wide, floor = soft(other), soft(lines)
    best: tuple[float, float, float, float, float] | None = None
    for stretch_x in _ALIGN_STRETCH:
        for stretch_y in _ALIGN_STRETCH:
            template = cv2.resize(floor, None, fx=stretch_x, fy=stretch_y)
            if template.shape[0] > wide.shape[0] or template.shape[1] > wide.shape[1]:
                continue
            likeness = cv2.matchTemplate(wide, template, cv2.TM_CCOEFF_NORMED)
            _, score, _, corner = cv2.minMaxLoc(likeness)
            if best is None or score > best[0]:
                best = (score, stretch_x, stretch_y, corner[0] / shrink, corner[1] / shrink)
    if best is None or best[0] < _MIN_LIKENESS:
        return None
    _, stretch_x, stretch_y, x, y = best
    matrix = np.array([[stretch_x, 0, x], [0, stretch_y, y]], dtype=np.float32)
    confirmed = np.zeros_like(lines)
    # A dimension line that crosses a sofa does not make it a wall: each direction apart
    for shape in ((1, min_length), (min_length, 1)):
        along = np.ones(shape, np.uint8)
        own = cv2.morphologyEx(lines, cv2.MORPH_OPEN, along)
        near = cv2.dilate(cv2.morphologyEx(other, cv2.MORPH_OPEN, along), _box(_ALIGN_TOLERANCE_PX))
        placed = cv2.warpAffine(
            near,
            matrix,
            (lines.shape[1], lines.shape[0]),
            flags=cv2.INTER_NEAREST | cv2.WARP_INVERSE_MAP,
        )
        shared = cv2.morphologyEx(cv2.bitwise_and(own, placed), cv2.MORPH_OPEN, along)
        confirmed = cv2.bitwise_or(confirmed, shared)
    # On blank paper the likeness is not reliable, but nothing is confirmed there
    enough = _MIN_CONFIRMED_FRACTION * cv2.countNonZero(lines)
    if cv2.countNonZero(confirmed) <= enough:
        return None
    return confirmed, Placement(stretch_x, stretch_y, x, y)


def _wall_bars(
    lines: Image, rooms: Image, thickest: int, lengths: Sequence[int], reach: int
) -> list[tuple[int, int, int, int]]:
    """Pieces of wall next to a room: left, top, right and bottom, across and down.

    Something drawn against a wall makes it look too thick. There, only longer pieces are
    kept: the wall goes on where the closet or the shower ends.
    """
    solid = cv2.morphologyEx(lines, cv2.MORPH_CLOSE, _box(thickest))
    near = cv2.dilate(rooms, _box(2 * reach + 1))
    bars: list[tuple[int, int, int, int]] = []
    for across in (True, False):
        pending = [(solid, 0)]
        while pending:
            piece, step = pending.pop()
            if step == len(lengths):
                continue
            shape = (1, lengths[step]) if across else (lengths[step], 1)
            pieces = cv2.morphologyEx(piece, cv2.MORPH_OPEN, np.ones(shape, np.uint8))
            count, labels, stats, _ = cv2.connectedComponentsWithStats(pieces)
            for index in range(1, count):
                x, y, w, h, area = (int(v) for v in stats[index])
                length, span = (w, h) if across else (h, w)
                window = np.s_[y : y + h, x : x + w]
                inside = labels[window] == index
                thickness = area / length
                # A slanted photo makes a thin wall cover a wide box, but not a wide area
                if thickness > _THICKEST * thickest or span > length:
                    own = np.zeros_like(solid)
                    own[window][inside] = 255
                    pending.append((own, step + 1))
                    continue
                if (near[window][inside] > 0).mean() < _MIN_BESIDE_ROOM:
                    continue
                # A single line is a tread, a closet or what is left of a dimension
                if thickness < _THINNEST * thickest:
                    continue
                # Its ends may be thicker where another wall meets it: the middle counts
                half = max(thickness, 1.0) / 2
                if across:
                    middle = float(np.median(np.nonzero(inside)[0])) + y
                    bars.append((x, round(middle - half), x + w, round(middle + half)))
                else:
                    middle = float(np.median(np.nonzero(inside)[1])) + x
                    bars.append((round(middle - half), y, round(middle + half), y + h))
    return bars


def _find_outside(free: Image, distance: Image, radius: float) -> Image:
    """Paper around the drawing."""
    _, labels = cv2.connectedComponents((distance > radius).astype(np.uint8))
    core = (labels == labels[0, 0]).astype(np.uint8)
    # Give back what the radius took away, without going through narrower openings
    reach = cv2.distanceTransform(1 - core, cv2.DIST_L2, 5) <= radius
    return cast("Image", (reach & (free > 0)).astype(np.uint8))


def _grow(seeds: Image, free: Image, steps: int) -> Image:
    """Extend every label over the free area, all at the same pace."""
    labels = seeds.astype(np.uint16)
    cross = cv2.getStructuringElement(cv2.MORPH_CROSS, (3, 3))
    for step in range(steps):
        grown = cv2.dilate(labels, _box(3) if step % 2 else cross)
        np.copyto(labels, grown, where=(labels == 0) & (free > 0))
    return labels


@dataclass(frozen=True)
class _Label:
    index: int
    area: int
    box: tuple[int, int, int, int]  # x, y, width, height


def _measure_labels(labels: Image) -> list[_Label]:
    """Area and box of every label, in a single pass over the picture."""
    rows, columns = np.nonzero(labels)
    values = labels[rows, columns]
    size = int(labels.max()) + 1
    area = np.bincount(values, minlength=size)
    low = np.full((2, size), np.iinfo(np.int64).max)
    high = np.zeros((2, size), dtype=np.int64)
    for axis, positions in enumerate((columns, rows)):
        np.minimum.at(low[axis], values, positions)
        np.maximum.at(high[axis], values, positions)
    return [
        _Label(
            index,
            int(area[index]),
            (
                int(low[0, index]),
                int(low[1, index]),
                int(high[0, index] - low[0, index]) + 1,
                int(high[1, index] - low[1, index]) + 1,
            ),
        )
        for index in range(1, size)
        if area[index]
    ]


def _open_fraction(mask: Image, outside: Image) -> float:
    """Fraction of the outline of a room that faces the outside without a wall."""
    outline = cv2.dilate(mask, _box(3)) - mask
    return float((outline & outside).sum() / max(1, outline.sum()))


def _without_doorways(mask: Image, door: int) -> Image:
    """The room without the half of each door gap it grew into."""
    # Furniture leaves holes that would break the room apart
    outline, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    mask = cv2.drawContours(np.zeros_like(mask), outline, -1, 1, cv2.FILLED)
    trimmed = cv2.morphologyEx(mask, cv2.MORPH_OPEN, _box(door))
    # Only pieces as small as half a door gap are taken away: a larger one is a part of the
    # room behind a sofa, or a corridor as narrow as a door
    count, labels, stats, _ = cv2.connectedComponentsWithStats(cv2.subtract(mask, trimmed))
    largest = _DOOR_GAP_DEPTH * door * door
    for index in range(1, count):
        if stats[index, cv2.CC_STAT_AREA] > largest:
            trimmed[labels == index] = 1
    return cast("Image", trimmed)


def _polygon(mask: Image, tolerance: float, margin: float) -> Polygon | None:
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return None
    contour = max(contours, key=cv2.contourArea)
    points = cv2.approxPolyDP(contour, tolerance, True).reshape(-1, 2)
    if len(points) < 3:
        return None
    polygon: Any = Polygon(points).buffer(0).buffer(margin, join_style="mitre")
    if polygon.geom_type == "MultiPolygon":
        polygon = max(polygon.geoms, key=lambda part: part.area)
    return cast("Polygon", polygon) if polygon.area > 0 else None


@dataclass(frozen=True)
class WallBar:
    """A straight piece of wall with its thickness, in pixels of the picture."""

    left: float
    top: float
    right: float
    bottom: float


@dataclass(frozen=True)
class FoundRooms:
    polygons: list[Polygon]
    walls: list[WallBar]
    # Where they are on the other sheet, when it confirmed the walls
    placement: Placement | None = None


def find_rooms(
    image: Image,
    scale: float,
    area: Area,
    dividers: Sequence[Segment] = (),
    other: Image | None = None,
) -> FoundRooms:
    """Find the rooms drawn inside ``area``, as polygons in pixels of ``image``.

    ``scale`` is meters per pixel. ``dividers`` are lines drawn by the user to separate
    rooms without a wall between them. ``other`` is another sheet of the same floors, with
    the size of ``image``: only the lines drawn on both are walls.
    """
    height, width = image.shape[:2]
    left, top = max(0, round(area[0])), max(0, round(area[1]))
    right, bottom = min(width, round(area[2])), min(height, round(area[3]))
    side = max(1, right - left, bottom - top)
    factor = min(scale / _WORK_M_PER_PX, _MAX_WORK_SIDE_PX / side)
    unit = scale / factor  # meters per working pixel

    def px(meters: float) -> int:
        return int(max(1, round(meters / unit)))

    margin = px(_MARGIN_M)

    def read_lines(picture: Image, extra: int) -> Image:
        """Straight lines of the area and ``extra`` working pixels around it."""
        around = round(extra / factor)
        padded = cv2.copyMakeBorder(
            picture[max(0, top - around) : bottom + around, max(0, left - around) : right + around],
            max(0, around - top),
            max(0, bottom + around - height),
            max(0, around - left),
            max(0, right + around - width),
            cv2.BORDER_CONSTANT,
            value=(255, 255, 255),
        )
        # The ink is found in the picture itself: enlarging it first blurs the pale lines
        interpolation = cv2.INTER_AREA if factor < 1 else cv2.INTER_CUBIC
        ink = cv2.resize(
            faint_ink_mask(padded), None, fx=factor, fy=factor, interpolation=interpolation
        )
        ink = np.where(ink > 127, 255, 0).astype(np.uint8)
        return _straight_lines(ink, px(_MIN_LINE_M), px(_LINE_GAP_M))

    lines = read_lines(image, 0)
    placement = None
    if other is not None:
        extra = px(_ALIGN_M)
        shared = _confirmed_lines(lines, read_lines(other, extra), px(_MIN_LINE_M))
        if shared:
            lines, at = shared
            around = round(extra / factor)
            placement = Placement(
                at.stretch_x,
                at.stretch_y,
                at.shift_x / factor + left - around - at.stretch_x * left,
                at.shift_y / factor + top - around - at.stretch_y * top,
            )
    lines = cv2.copyMakeBorder(lines, margin, margin, margin, margin, cv2.BORDER_CONSTANT, value=0)
    lines = _drop_small_groups(lines, _MIN_WALL_EXTENT_M / unit)
    drawn = lines.copy()
    for ends in dividers:
        start, end = (
            (round((x - left) * factor) + margin, round((y - top) * factor) + margin)
            for x, y in ends
        )
        cv2.line(lines, start, end, 255, px(_DIVIDER_M))
    walls = cv2.morphologyEx(lines, cv2.MORPH_CLOSE, _box(px(_WALL_M)))
    free = cv2.bitwise_not(walls)

    distance = cv2.distanceTransform(free, cv2.DIST_L2, 5)
    outside = _find_outside(free, distance, _ENTRANCE_M / 2 / unit)
    inside = np.where(outside > 0, 0, free).astype(np.uint8)
    radius = _DOOR_M / 2 / unit
    seeds = ((distance > radius) & (inside > 0)).astype(np.uint8)
    count, labels = cv2.connectedComponents(seeds)
    labels = _grow(labels, inside, round(radius * 1.5))
    # Rooms narrower than a door have no seed yet
    unlabeled = ((labels == 0) & (inside > 0)).astype(np.uint8)
    unlabeled = cv2.morphologyEx(unlabeled, cv2.MORPH_OPEN, _box(px(_MIN_ROOM_SIDE_M)))
    _, narrow = cv2.connectedComponents(unlabeled)
    labels = np.where(narrow > 0, narrow + count, labels).astype(np.int32)

    around = px(_NOTCH_M) + 2
    rooms: list[Polygon] = []
    for room in _measure_labels(labels):
        x, y, w, h = room.box
        if min(w, h) * unit < _MIN_ROOM_SIDE_M or room.area * unit**2 < _MIN_ROOM_M2 / 2:
            continue
        window = np.s_[max(0, y - around) : y + h + around, max(0, x - around) : x + w + around]
        own = labels[window]
        mask = (own == room.index).astype(np.uint8)
        if _open_fraction(mask, outside[window]) > _MAX_OPEN_FRACTION:
            continue
        # Fill the notches left by symbols, without crossing a wall or another room
        filled = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, _box(px(_NOTCH_M)))
        others = (own > 0) & (own != room.index)
        filled[(lines[window] > 0) | others | (outside[window] > 0)] = 0
        filled = _without_doorways(filled, px(_DOOR_M))
        # The camera thickens the lines: a wall face is at the middle of its line
        polygon = _polygon(filled, _SIMPLIFY_M / unit, factor)
        if polygon is None or polygon.area * unit**2 < _MIN_ROOM_M2:
            continue
        shift_x, shift_y = window[1].start - margin, window[0].start - margin
        rooms.append(
            Polygon(
                [
                    ((px_x + shift_x) / factor + left, (px_y + shift_y) / factor + top)
                    for px_x, px_y in polygon.exterior.coords
                ]
            )
        )
    bars = _wall_bars(
        drawn,
        (labels > 0).astype(np.uint8),
        px(_WALL_M),
        [px(length) for length in _WALL_LENGTHS_M],
        px(_WALL_M),
    )
    pieces = [
        WallBar(
            (a - margin) / factor + left,
            (b - margin) / factor + top,
            (c - margin) / factor + left,
            (d - margin) / factor + top,
        )
        for a, b, c, d in bars
    ]
    return FoundRooms(rooms, pieces, placement)
