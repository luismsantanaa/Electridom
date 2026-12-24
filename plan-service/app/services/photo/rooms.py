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
_MIN_ROOM_M2 = 1.2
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
    return np.where(keep[labels], lines, 0).astype(np.uint8)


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


def find_rooms(
    image: Image,
    scale: float,
    area: Area,
    dividers: Sequence[Segment] = (),
) -> list[Polygon]:
    """Return the rooms drawn inside ``area``, as polygons in pixels of ``image``.

    ``scale`` is meters per pixel. ``dividers`` are lines drawn by the user to separate
    rooms without a wall between them.
    """
    left, top = max(0, round(area[0])), max(0, round(area[1]))
    ink = faint_ink_mask(image[top : round(area[3]), left : round(area[2])])
    factor = min(scale / _WORK_M_PER_PX, _MAX_WORK_SIDE_PX / max(ink.shape))
    unit = scale / factor  # meters per working pixel

    def px(meters: float) -> int:
        return int(max(1, round(meters / unit)))

    margin = px(_MARGIN_M)
    interpolation = cv2.INTER_AREA if factor < 1 else cv2.INTER_CUBIC
    # The ink is found in the picture itself: enlarging it first blurs the pale lines
    ink = cv2.resize(ink, None, fx=factor, fy=factor, interpolation=interpolation)
    ink = np.where(ink > 127, 255, 0).astype(np.uint8)
    ink = cv2.copyMakeBorder(ink, margin, margin, margin, margin, cv2.BORDER_CONSTANT, value=0)

    lines = _drop_small_groups(
        _straight_lines(ink, px(_MIN_LINE_M), px(_LINE_GAP_M)), _MIN_WALL_EXTENT_M / unit
    )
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
    return rooms
