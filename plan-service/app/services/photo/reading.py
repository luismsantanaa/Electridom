"""Spaces of a plan picture, from what the user marked on it."""

from __future__ import annotations

import re
import statistics
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

import cv2
from shapely import LineString, Polygon

from app.schemas.photo import PhotoSettings
from app.schemas.space import Point
from app.services.dxf.classifier import SpaceClassifier
from app.services.dxf.parser import TextEntity
from app.services.pdf.ocr_engine import OcrEngine
from app.services.photo.correction import CorrectedPhoto, Image
from app.services.photo.rooms import Area, find_rooms, meters_per_pixel

# The walls are read from the picture and not from a dimension: a few centimeters off.
_MEASURE_CONFIDENCE = 0.7
_UNNAMED_CONFIDENCE = 0.3
_TEXT_METHODS = {"text_match", "text_match_fuzzy"}
_CHORDS = 15
# Small letters are read better when enlarged to about this resolution.
_OCR_M_PER_PX = 0.01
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


def _labels(image: Image, area: Area, scale: float, ocr: OcrEngine) -> list[TextEntity]:
    """Texts written inside the area, at their position in the picture."""
    left, top, right, bottom = (max(0, round(value)) for value in area)
    crop = image[top:bottom, left:right]
    if not ocr.is_available or crop.size == 0:
        return []
    enlarge = min(4.0, max(1.0, scale / _OCR_M_PER_PX))
    return [
        TextEntity(content=word.text, position=(word.cx + left, word.cy + top), text_type="OCR")
        for word in ocr.extract_words(crop, scale_factor=enlarge)
    ]


def read_photo(photo: CorrectedPhoto, settings: PhotoSettings, ocr: OcrEngine) -> dict[str, Any]:
    """Return the spaces in meters, from the top-left corner of the picture."""
    if settings.reference is None:
        raise ValueError("The scale of the picture is not known")
    reference = settings.reference
    scale = meters_per_pixel(_pair(reference.start), _pair(reference.end), reference.meters)
    dividers = [(_pair(line.start), _pair(line.end)) for line in settings.dividers]
    classifier = SpaceClassifier()

    spaces: list[dict[str, Any]] = []
    unnamed = 0
    for level, marked in enumerate(settings.areas, start=1):
        area = (marked.left, marked.top, marked.right, marked.bottom)
        texts = _labels(photo.image, area, scale, ocr)
        for room in find_rooms(photo.image, scale, area, dividers):
            found = classifier.classify(room, texts, scale=1.0)
            # The size of a room does not tell its use: without a label it has no name
            named = found["method"] in _TEXT_METHODS and found["space_type"] != "descartado"
            if not named:
                unnamed += 1
            width, length = _clear_sides(room)
            spaces.append(
                {
                    "name": str(found["suggested_name"]) if named else f"Espacio {unnamed}",
                    "space_type": str(found["space_type"]) if named else "otro",
                    "area_m2": round(room.area * scale**2, 4),
                    "perimeter_m": round(room.length * scale, 4),
                    "vertices": [
                        {"x": round(x * scale, 6), "y": round(y * scale, 6)}
                        for x, y in list(room.exterior.coords)[:-1]
                    ],
                    "confidence": found["confidence"] if named else _UNNAMED_CONFIDENCE,
                    "classification_method": str(found["method"]) if named else "fallback",
                    "measurements": {
                        "width_m": round(width * scale, 4),
                        "length_m": round(length * scale, 4),
                        "width_source": "geometry",
                        "length_source": "geometry",
                        "confidence": _MEASURE_CONFIDENCE,
                    },
                    "location": {
                        "level": level,
                        "origin_x": round(marked.left * scale, 6),
                        "origin_y": round(marked.top * scale, 6),
                    },
                },
            )
    return {"spaces": spaces, "scale": scale}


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


def encode(photo: CorrectedPhoto) -> tuple[bytes, str]:
    """Picture for the browser, with its media type."""
    extension, media_type = (".jpg", "image/jpeg") if photo.is_photo else (".png", "image/png")
    ok, data = cv2.imencode(extension, photo.image)
    if not ok:
        raise ValueError("Could not encode the image")
    return data.tobytes(), media_type
