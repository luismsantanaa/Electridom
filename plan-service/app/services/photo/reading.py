"""Spaces of a plan picture, from what the user marked on it."""

from __future__ import annotations

import re
import statistics
from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass, replace
from typing import Any

import cv2
from shapely import LineString, Polygon
from shapely import Point as ShapelyPoint

from app.schemas.photo import PhotoSettings
from app.schemas.space import Point
from app.services.pdf.ocr_engine import OcrEngine
from app.services.photo.correction import CorrectedPhoto, Image
from app.services.photo.dimension_reading import MIN_DIGIT_PX, read_numbers
from app.services.photo.dimensions import (
    CheckedDimension,
    MarkFinder,
    Ruler,
    Scale,
    WrittenNumber,
    check_dimensions,
    digit_height,
    find_numbers,
    find_scale,
    fit_ruler,
)
from app.services.photo.labels import RoomLabel, read_labels
from app.services.photo.model_3d import read_building
from app.services.photo.rooms import Area, Placement, WallBar, find_rooms, meters_per_pixel

# The walls are read from the picture and not from a dimension: a few centimeters off.
# Better when another sheet shows the same walls.
_MEASURE_CONFIDENCE = {False: 0.7, True: 0.8}
_WRITTEN_CONFIDENCE = 0.97
# A side is the one a dimension measures when both ends are this close.
_SAME_WALL_M = 0.09
# Dimensions are written up to this far from their floor, as a part of the sheet width.
_AROUND = 0.062
_SAME_NUMBER = 0.007
_MAX_SCALE_GAP = 0.08
_NAME_CONFIDENCE = {"text_match": 0.95, "text_match_fuzzy": 0.75, "fallback": 0.3}
# Labels may touch the wall next to them.
_LABEL_REACH_M = 0.3
_CHORDS = 15
_SAME_ROOM = 0.8


def _pair(point: Point) -> tuple[float, float]:
    return point.x, point.y


def _clear_sides(polygon: Polygon) -> tuple[tuple[float, float], tuple[float, float]]:
    """Usual ends of the room across and down, so the gap of a door does not count."""
    min_x, min_y, max_x, max_y = polygon.bounds
    sides: list[tuple[float, float]] = []
    for across in (True, False):
        chords: list[tuple[float, float]] = []
        for step in range(1, _CHORDS + 1):
            part = step / (_CHORDS + 1)
            if across:
                y = min_y + part * (max_y - min_y)
                line = LineString([(min_x - 1, y), (max_x + 1, y)])
            else:
                x = min_x + part * (max_x - min_x)
                line = LineString([(x, min_y - 1), (x, max_y + 1)])
            cut = polygon.intersection(line)
            if not cut.is_empty:
                bounds = cut.bounds
                chords.append((bounds[0], bounds[2]) if across else (bounds[1], bounds[3]))
        chords.sort(key=lambda ends: ends[1] - ends[0])
        sides.append(chords[len(chords) // 2])
    return sides[0], sides[1]


def _name_rooms(
    rooms: list[Polygon], labels: list[RoomLabel], reach: float
) -> list[list[RoomLabel]]:
    """Labels of every room. A label belongs to the closest room, and to only one."""
    named: list[list[RoomLabel]] = [[] for _ in rooms]
    for label in sorted(labels, key=lambda found: (found.y, found.x)):
        point = ShapelyPoint(label.x, label.y)
        distance, index = min(
            ((room.distance(point), i) for i, room in enumerate(rooms)), default=(reach + 1, -1)
        )
        if distance <= reach and label.name not in {other.name for other in named[index]}:
            named[index].append(label)
    return named


def _number_repeated(spaces: list[dict[str, Any]]) -> None:
    """Tell apart the rooms with the same name, as in Dormitorio 1 and Dormitorio 2."""
    times = Counter(space["name"] for space in spaces)
    seen: Counter[str] = Counter()
    for space in spaces:
        name = space["name"]
        if times[name] > 1:
            seen[name] += 1
            space["name"] = f"{name} {seen[name]}"


@dataclass(frozen=True)
class DimensionSheet:
    """Picture with the written dimensions, with all its detail."""

    image: Image
    is_second: bool


def _clip(value: float, size: int) -> int:
    return min(size, max(0, round(value)))


def _read_dimensions(
    sheet: DimensionSheet, areas: Sequence[Area], size: tuple[int, int], settings: PhotoSettings
) -> tuple[list[WrittenNumber], list[float | None], list[bool], dict[str, Any]]:
    """Numbers in pixels of the main picture, their values and which ones the user typed."""
    height, width = size
    to_x, to_y = sheet.image.shape[1] / width, sheet.image.shape[0] / height
    own_areas = [(a * to_x, b * to_y, c * to_x, d * to_y) for a, b, c, d in areas]
    numbers = find_numbers(sheet.image, own_areas, _AROUND * sheet.image.shape[1])
    values: list[float | None] = [None] * len(numbers)
    report: dict[str, Any] = {"status": "not_asked"}
    if settings.read_dimensions:
        values, report = read_numbers(sheet.image, numbers)
    report["digit_height_px"] = round(digit_height(numbers), 1)
    report["readable"] = digit_height(numbers) >= MIN_DIGIT_PX
    placed = [replace(n, x=n.x / to_x, y=n.y / to_y) for n in numbers]
    typed = [False] * len(numbers)
    reach = _SAME_NUMBER * width
    for own in settings.dimensions:
        distance, index = min(
            (
                (abs(n.x - own.x) + abs(n.y - own.y), i)
                for i, n in enumerate(placed)
                if n.axis == own.axis
            ),
            default=(reach + 1, -1),
        )
        if distance > reach:
            # The user knows of a number that was not found
            placed.append(WrittenNumber(own.axis, own.x, own.y, 0.0))
            values.append(None)
            typed.append(False)
            index = len(placed) - 1
        values[index], typed[index] = own.value_m, True
    return placed, values, typed, report


def _closest_area(number: WrittenNumber, areas: Sequence[Area]) -> int:
    def distance(area: Area) -> float:
        dx = max(area[0] - number.x, 0.0, number.x - area[2])
        dy = max(area[1] - number.y, 0.0, number.y - area[3])
        return dx + dy

    return min(range(len(areas)), key=lambda i: distance(areas[i]))


@dataclass(frozen=True)
class _Floor:
    """Dimensions of a floor, already fitted to its walls."""

    across: Ruler
    down: Ruler
    checked: list[CheckedDimension]

    def side(self, start: float, end: float, along_x: bool) -> tuple[float, bool]:
        """Real length between two walls, and whether a dimension measures just that."""
        ruler = self.across if along_x else self.down
        axis = "horizontal" if along_x else "vertical"
        near = _SAME_WALL_M / ruler.scale
        written = any(
            c.ends
            and c.number.axis == axis
            and abs(c.ends[0] - start) <= near
            and abs(c.ends[1] - end) <= near
            for c in self.checked
        )
        return ruler.measure(end) - ruler.measure(start), written


def read_photo(
    photo: CorrectedPhoto,
    settings: PhotoSettings,
    ocr: OcrEngine,
    other: Image | None = None,
    dimensions: DimensionSheet | None = None,
) -> dict[str, Any]:
    """Return the spaces in meters, from the top-left corner of the picture.

    ``other`` is another sheet of the same floors, used to confirm the walls. The scale comes
    from the dimensions when enough of them agree, and from the mark of the user otherwise.
    """
    height, width = photo.image.shape[:2]
    if other is not None:
        other = cv2.resize(other, (width, height), interpolation=cv2.INTER_CUBIC)
    areas: list[Area] = [(a.left, a.top, a.right, a.bottom) for a in settings.areas]

    numbers: list[WrittenNumber] = []
    values: list[float | None] = []
    typed: list[bool] = []
    report: dict[str, Any] | None = None
    finder: MarkFinder | None = None
    if dimensions is not None:
        numbers, values, typed, report = _read_dimensions(
            dimensions, areas, (height, width), settings
        )
        second = dimensions.is_second and other is not None
        finder = MarkFinder(other if second and other is not None else photo.image)
    known = [
        (index, number, value)
        for index, (number, value) in enumerate(zip(numbers, values, strict=True))
        if value is not None
    ]

    marked: float | None = None
    if settings.reference:
        line = settings.reference
        marked = meters_per_pixel(_pair(line.start), _pair(line.end), line.meters)
    found = find_scale([(n, v) for _, n, v in known], finder) if finder and known else None
    both = found or (Scale(marked, marked) if marked else None)
    scale_source = "dimensions" if found else "reference"
    if found and marked and abs(found.usual / marked - 1) > _MAX_SCALE_GAP:
        # They cannot both be right, and the user can see what was marked
        both, scale_source = Scale(marked, marked), "reference"

    listed: list[dict[str, Any]] = [
        {
            "axis": number.axis,
            "x": round(number.x, 1),
            "y": round(number.y, 1),
            "value_m": value,
            "source": ("user" if own else "ai") if value is not None else None,
            "status": "unread" if value is None else "doubtful",
        }
        for number, value, own in zip(numbers, values, typed, strict=True)
    ]
    if report is not None:
        report["numbers"] = listed
    if both is None:
        return {"spaces": [], "scale": None, "confirmed": None, "dimensions": report}

    scale = both.usual
    floors: list[_Floor] = []
    for level in range(len(areas)):
        own_known = [(i, n, v) for i, n, v in known if _closest_area(n, areas) == level]
        checked = (
            check_dimensions([(n, v) for _, n, v in own_known], both, finder) if finder else []
        )
        across, checked = fit_ruler(checked, "horizontal", both.horizontal)
        down, checked = fit_ruler(checked, "vertical", both.vertical)
        floors.append(_Floor(across, down, checked))
        for (index, _, _), result in zip(own_known, checked, strict=True):
            if result.ends:
                listed[index].update(status="checked", start=result.ends[0], end=result.ends[1])

    dividers = [(_pair(d.start), _pair(d.end)) for d in settings.dividers]
    spaces: list[dict[str, Any]] = []
    buildings: list[tuple[Area, list[WallBar]]] = []
    unnamed = 0
    confirmed: list[bool] = []
    for level, area in enumerate(areas, start=1):
        rooms = find_rooms(photo.image, scale, area, dividers, other)
        confirmed.append(rooms.placement is not None)
        buildings.append((area, rooms.walls))
        # The dimensions are measured on their own sheet
        moved = rooms.placement if dimensions is not None and dimensions.is_second else None
        place = moved or Placement()
        left, top = _clip(area[0], width), _clip(area[1], height)
        crop = photo.image[top : _clip(area[3], height), left : _clip(area[2], width)]
        labels = [
            replace(label, x=label.x + left, y=label.y + top)
            for label in read_labels(crop, scale, ocr)
        ]
        names = _name_rooms(rooms.polygons, labels, _LABEL_REACH_M / scale)
        floor = floors[level - 1]
        for room, own in zip(rooms.polygons, names, strict=True):
            # The size of a room does not tell its use: without a label it has no name
            if own:
                name, space_type = " / ".join(x.name for x in own[:3]), own[0].space_type
                method = "text_match" if own[0].exact else "text_match_fuzzy"
            else:
                unnamed += 1
                name, space_type, method = f"Espacio {unnamed}", "otro", "fallback"
            (x1, x2), (y1, y2) = _clear_sides(room)
            wide, wide_written = floor.side(place.x(x1), place.x(x2), along_x=True)
            long, long_written = floor.side(place.y(y1), place.y(y2), along_x=False)
            real = Polygon(
                [
                    (floor.across.measure(place.x(x)), floor.down.measure(place.y(y)))
                    for x, y in room.exterior.coords
                ]
            ).buffer(0)
            from_picture = _MEASURE_CONFIDENCE[rooms.placement is not None]
            sides = (wide_written, long_written)
            spaces.append(
                {
                    "name": name,
                    "space_type": space_type,
                    "area_m2": round(real.area, 4),
                    "perimeter_m": round(real.length, 4),
                    # On the picture: only the sizes above follow the written dimensions
                    "vertices": [
                        {"x": round(x * scale, 6), "y": round(y * scale, 6)}
                        for x, y in list(room.exterior.coords)[:-1]
                    ],
                    "confidence": _NAME_CONFIDENCE[method],
                    "classification_method": method,
                    "measurements": {
                        "width_m": round(wide, 4),
                        "length_m": round(long, 4),
                        "width_source": "dimension" if wide_written else "geometry",
                        "length_source": "dimension" if long_written else "geometry",
                        "confidence": statistics.mean(
                            _WRITTEN_CONFIDENCE if side else from_picture for side in sides
                        ),
                    },
                    "location": {
                        "level": level,
                        "origin_x": round(area[0] * scale, 6),
                        "origin_y": round(area[1] * scale, 6),
                    },
                },
            )
    _number_repeated(spaces)
    return {
        "spaces": spaces,
        "scale": scale,
        "scale_source": scale_source,
        "confirmed": bool(confirmed) and all(confirmed),
        "dimensions": report,
        "building": read_building(buildings, scale),
    }


@dataclass(frozen=True)
class PictureFrame:
    """Scale, turn and size of the picture on which some spaces were read."""

    scale: float
    quarter_turns: int
    width: int
    height: int


def _outline(vertices: Sequence[dict[str, float]], scale: float) -> Polygon | None:
    """Room in pixels, which do not change when the reference is corrected."""
    if len(vertices) < 3 or scale <= 0:
        return None
    polygon = Polygon([(v["x"] / scale, v["y"] / scale) for v in vertices])
    return polygon if polygon.is_valid else None


@dataclass(frozen=True)
class ReviewedSpace:
    """A space the user named or verified."""

    name: str | None
    space_type: str | None
    is_verified: bool
    vertices: Sequence[dict[str, float]]


def was_named(name: str | None, method: str | None) -> bool:
    """True when the name of a photo space was written by the user."""
    return method == "fallback" and not re.fullmatch(r"Espacio \d+", name or "Espacio 0")


def _turned(room: Polygon | None, before: PictureFrame, now: PictureFrame) -> Polygon | None:
    """The room where it is after the picture was turned."""
    if room is None:
        return None
    points, height = list(room.exterior.coords), before.height
    for turn in range((now.quarter_turns - before.quarter_turns) % 4):
        side = height if turn % 2 == 0 else before.width
        points = [(side - y, x) for x, y in points]
    return Polygon(points)


def keep_reviewed(
    spaces: list[dict[str, Any]],
    frame: PictureFrame,
    reviewed: list[ReviewedSpace],
    before: PictureFrame,
) -> None:
    """Give the rooms that did not change what the user reviewed before."""
    known = [
        (space, _turned(_outline(space.vertices, before.scale), before, frame))
        for space in reviewed
    ]
    for space in spaces:
        room = _outline(space["vertices"], frame.scale)
        if room is None:
            continue
        for review, old in known:
            if old is None or not room.intersects(old):
                continue
            shared = room.intersection(old).area / room.union(old).area
            if shared >= _SAME_ROOM:
                space.update(
                    name=review.name,
                    space_type=review.space_type,
                    is_verified=review.is_verified,
                )
                break


def encode(photo: CorrectedPhoto, size: tuple[int, int] | None = None) -> tuple[bytes, str]:
    """Picture for the browser, with its media type. ``size`` is its width and height."""
    image = cv2.resize(photo.image, size, interpolation=cv2.INTER_CUBIC) if size else photo.image
    extension, media_type = (".jpg", "image/jpeg") if photo.is_photo else (".png", "image/png")
    ok, data = cv2.imencode(extension, image)
    if not ok:
        raise ValueError("Could not encode the image")
    return data.tobytes(), media_type
