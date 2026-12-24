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
from app.services.photo.labels import RoomLabel, read_labels
from app.services.photo.rooms import find_rooms, meters_per_pixel

# The walls are read from the picture and not from a dimension: a few centimeters off.
# Better when another sheet shows the same walls.
_MEASURE_CONFIDENCE = {False: 0.7, True: 0.8}
_NAME_CONFIDENCE = {"text_match": 0.95, "text_match_fuzzy": 0.75, "fallback": 0.3}
# Labels may touch the wall next to them.
_LABEL_REACH_M = 0.3
_CHORDS = 15
_SAME_ROOM = 0.8


def _pair(point: Point) -> tuple[float, float]:
    return point.x, point.y


def _clear_sides(polygon: Polygon) -> tuple[float, float]:
    """Usual width and height, so the gap of a door does not count."""
    min_x, min_y, max_x, max_y = polygon.bounds
    sides: list[float] = []
    for across in (True, False):
        chords = []
        for step in range(1, _CHORDS + 1):
            part = step / (_CHORDS + 1)
            if across:
                y = min_y + part * (max_y - min_y)
                line = LineString([(min_x - 1, y), (max_x + 1, y)])
            else:
                x = min_x + part * (max_x - min_x)
                line = LineString([(x, min_y - 1), (x, max_y + 1)])
            chords.append(polygon.intersection(line).length)
        sides.append(statistics.median(chords))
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


def read_photo(
    photo: CorrectedPhoto,
    settings: PhotoSettings,
    ocr: OcrEngine,
    other: Image | None = None,
) -> dict[str, Any]:
    """Return the spaces in meters, from the top-left corner of the picture.

    ``other`` is another sheet of the same floors, used to confirm the walls.
    """
    if settings.reference is None:
        raise ValueError("The scale of the picture is not known")
    reference = settings.reference
    scale = meters_per_pixel(_pair(reference.start), _pair(reference.end), reference.meters)
    dividers = [(_pair(line.start), _pair(line.end)) for line in settings.dividers]
    if other is not None:
        height, width = photo.image.shape[:2]
        other = cv2.resize(other, (width, height), interpolation=cv2.INTER_CUBIC)

    spaces: list[dict[str, Any]] = []
    unnamed = 0
    confirmed: list[bool] = []
    for level, marked in enumerate(settings.areas, start=1):
        area = (marked.left, marked.top, marked.right, marked.bottom)
        found = find_rooms(photo.image, scale, area, dividers, other)
        confirmed.append(found.confirmed)
        left, top = max(0, round(marked.left)), max(0, round(marked.top))
        crop = photo.image[top : round(marked.bottom), left : round(marked.right)]
        labels = [
            replace(label, x=label.x + left, y=label.y + top)
            for label in read_labels(crop, scale, ocr)
        ]
        names = _name_rooms(found.polygons, labels, _LABEL_REACH_M / scale)
        for room, own in zip(found.polygons, names, strict=True):
            # The size of a room does not tell its use: without a label it has no name
            if own:
                name, space_type = " / ".join(x.name for x in own[:3]), own[0].space_type
                method = "text_match" if own[0].exact else "text_match_fuzzy"
            else:
                unnamed += 1
                name, space_type, method = f"Espacio {unnamed}", "otro", "fallback"
            wide, long = _clear_sides(room)
            spaces.append(
                {
                    "name": name,
                    "space_type": space_type,
                    "area_m2": round(room.area * scale**2, 4),
                    "perimeter_m": round(room.length * scale, 4),
                    "vertices": [
                        {"x": round(x * scale, 6), "y": round(y * scale, 6)}
                        for x, y in list(room.exterior.coords)[:-1]
                    ],
                    "confidence": _NAME_CONFIDENCE[method],
                    "classification_method": method,
                    "measurements": {
                        "width_m": round(wide * scale, 4),
                        "length_m": round(long * scale, 4),
                        "width_source": "geometry",
                        "length_source": "geometry",
                        "confidence": _MEASURE_CONFIDENCE[found.confirmed],
                    },
                    "location": {
                        "level": level,
                        "origin_x": round(marked.left * scale, 6),
                        "origin_y": round(marked.top * scale, 6),
                    },
                },
            )
    _number_repeated(spaces)
    return {"spaces": spaces, "scale": scale, "confirmed": bool(confirmed) and all(confirmed)}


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
