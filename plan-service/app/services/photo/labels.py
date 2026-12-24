"""Texts of a plan picture: the names of its rooms and the kind of sheet it is.

Letters are a few pixels tall in a photo, so words are compared with the ones expected.
"""

from __future__ import annotations

import re
import unicodedata
from bisect import bisect_left
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from difflib import SequenceMatcher
from typing import Literal

import cv2
import numpy as np

from app.services.pdf.ocr_engine import OcrEngine
from app.services.photo.correction import Image

SheetKind = Literal["spaces", "dimensions", "other"]

_ROOMS: dict[str, tuple[str, str]] = {
    "SALA": ("Sala", "sala"),
    "ESTAR": ("Estar", "sala"),
    "COMEDOR": ("Comedor", "comedor"),
    "COCINA": ("Cocina", "cocina"),
    "BANO": ("Baño", "bano"),
    "DORMITORIO": ("Dormitorio", "dormitorio"),
    "HABITACION": ("Habitación", "dormitorio"),
    "PASILLO": ("Pasillo", "pasillo"),
    "LAVADO": ("Lavado", "lavanderia"),
    "LAVANDERIA": ("Lavandería", "lavanderia"),
    "OFICINA": ("Oficina", "oficina"),
    "ESTUDIO": ("Estudio", "oficina"),
    "GARAJE": ("Garaje", "garage"),
    "MARQUESINA": ("Marquesina", "garage"),
    "BALCON": ("Balcón", "balcon"),
    "TERRAZA": ("Terraza", "balcon"),
    "GALERIA": ("Galería", "balcon"),
}
_TITLES: dict[str, SheetKind] = {
    "DIMENSIONADA": "dimensions",
    "DIMENSIONES": "dimensions",
    "ACOTADA": "dimensions",
    "ARQUITECTONICA": "spaces",
    "AMUEBLADA": "spaces",
    "CONJUNTO": "spaces",
    "ELECTRICA": "other",
    "ELECTRICAS": "other",
    "SANITARIA": "other",
    "SANITARIAS": "other",
    "ESTRUCTURAL": "other",
    "ESTRUCTURALES": "other",
    "TECHO": "other",
}
_LIKENESS = 0.75
_MIN_FUZZY_LETTERS = 5
_MIN_CONFIDENCE = 30.0
# Small letters are read better when enlarged to about this resolution.
_ROOM_M_PER_PX = 0.01
_TEXT_LEVEL = 170
_LETTER_GAP_PX = 17
_WORD_WIDTH_PX = (45, 280)
_WORD_HEIGHT_PX = (12, 36)
_MONTAGE_FACTOR = 1.6
_SAME_LABEL_M = 1.0
# The sheet is brought to this width, where the numbers of its dimensions are 15 px tall.
_SHEET_WIDTH_PX = 3600
_DIGIT_GAP_PX = 13
_NUMBER_WIDTH_PX = (34, 90)
_NUMBER_HEIGHT_PX = (11, 28)
# Sheets without dimensions have some loose symbols that look like numbers.
_MIN_DIMENSIONS = 80


@dataclass(frozen=True)
class RoomLabel:
    name: str
    space_type: str
    exact: bool
    x: float
    y: float


def _plain(text: str) -> str:
    letters = unicodedata.normalize("NFD", text.upper())
    return re.sub(r"[^A-Z]", "", letters)


def closest(text: str, words: list[str]) -> tuple[str, bool] | None:
    """The expected word that was read, and whether every letter is right."""
    plain = _plain(text)
    if plain in words:
        return plain, True
    if len(plain) < _MIN_FUZZY_LETTERS:
        return None
    likeness, word = max((SequenceMatcher(None, plain, w).ratio(), w) for w in words)
    return (word, False) if likeness >= _LIKENESS else None


def _loose_texts(ink: Image, gap: int) -> list[tuple[int, int, int, int]]:
    """Boxes (x, y, width, height) of the drawn groups that are not long lines."""
    lines = cv2.bitwise_or(
        cv2.morphologyEx(ink, cv2.MORPH_OPEN, np.ones((1, 40), np.uint8)),
        cv2.morphologyEx(ink, cv2.MORPH_OPEN, np.ones((22, 1), np.uint8)),
    )
    texts = cv2.subtract(ink, cv2.dilate(lines, np.ones((3, 3), np.uint8)))
    texts = cv2.morphologyEx(texts, cv2.MORPH_CLOSE, np.ones((3, gap), np.uint8))
    count, _, stats, _ = cv2.connectedComponentsWithStats(texts)
    return [
        (int(x), int(y), int(w), int(h))
        for x, y, w, h, area in stats[1:count]
        if area > 0.3 * w * h
    ]


def _montage(drawing: Image) -> tuple[Image, list[tuple[int, float, float]]]:
    """The words of a drawing one below the other, so each one is read on its own.

    Returns the picture and, for each row, its bottom and the center of the word in the
    drawing.
    """
    ink = (drawing < _TEXT_LEVEL).astype(np.uint8) * 255
    strips: list[Image] = []
    rows: list[tuple[int, float, float]] = []
    bottom = 0
    for x, y, w, h in _loose_texts(ink, _LETTER_GAP_PX):
        if not (_WORD_WIDTH_PX[0] <= w <= _WORD_WIDTH_PX[1] and w > 2 * h):
            continue
        if not _WORD_HEIGHT_PX[0] <= h <= _WORD_HEIGHT_PX[1]:
            continue
        word = drawing[max(0, y - 9) : y + h + 9, max(0, x - 12) : x + w + 12]
        word = cv2.normalize(word, np.zeros_like(word), 0, 255, cv2.NORM_MINMAX)
        strip = np.full((word.shape[0] + 40, _WORD_WIDTH_PX[1] + 100), 255, np.uint8)
        strip[20 : 20 + word.shape[0], 40 : 40 + word.shape[1]] = word
        strips.append(strip)
        bottom += strip.shape[0]
        rows.append((bottom, x + w / 2, y + h / 2))
    if not strips:
        return np.full((1, 1), 255, np.uint8), []
    return np.vstack(strips), rows


def read_labels(crop: Image, scale: float, ocr: OcrEngine) -> list[RoomLabel]:
    """Names of rooms written on a floor plan, also the ones written vertically."""
    if not ocr.is_available or crop.size == 0:
        return []
    enlarge = min(4.0, max(1.0, scale / _ROOM_M_PER_PX))
    height, width = crop.shape[:2]
    drawing = cv2.resize(
        crop.min(axis=2), None, fx=enlarge, fy=enlarge, interpolation=cv2.INTER_CUBIC
    )

    def whole(factor: float) -> list[tuple[str, float, float]]:
        words = ocr.extract_words(crop, scale_factor=factor, min_confidence=_MIN_CONFIDENCE)
        return [(word.text, word.cx, word.cy) for word in words]

    def one_by_one(turns: int) -> list[tuple[str, float, float]]:
        montage, rows = _montage(np.ascontiguousarray(np.rot90(drawing, turns)))
        if not rows:
            return []
        bottoms = [bottom for bottom, _, _ in rows]
        found: list[tuple[str, float, float]] = []
        for word in ocr.extract_words(
            montage, scale_factor=_MONTAGE_FACTOR, min_confidence=_MIN_CONFIDENCE
        ):
            _, x, y = rows[min(bisect_left(bottoms, word.cy), len(rows) - 1)]
            x, y = x / enlarge, y / enlarge
            if turns == 1:
                x, y = width - y, x
            elif turns == 3:
                x, y = y, height - x
            found.append((word.text, x, y))
        return found

    with ThreadPoolExecutor(3) as pool:
        # Each way of reading finds words that the others miss
        readings = [pool.submit(one_by_one, turns) for turns in (0, 1, 3)]
        readings += [pool.submit(whole, enlarge * part) for part in (0.75, 1.0)]
        texts = [text for reading in readings for text in reading.result()]

    labels: list[RoomLabel] = []
    for text, x, y in texts:
        found = closest(text, list(_ROOMS))
        if found is None:
            continue
        name, space_type = _ROOMS[found[0]]
        label = RoomLabel(name, space_type, found[1], x, y)
        near = _SAME_LABEL_M / scale
        same = next(
            (o for o in labels if o.name == name and abs(o.x - x) + abs(o.y - y) < near), None
        )
        if same is None:
            labels.append(label)
        elif label.exact and not same.exact:
            labels[labels.index(same)] = label
    return labels


def _count_numbers(ink: Image) -> int:
    """Loose texts with the size of a dimension."""
    return sum(
        _NUMBER_WIDTH_PX[0] <= w <= _NUMBER_WIDTH_PX[1]
        and _NUMBER_HEIGHT_PX[0] <= h <= _NUMBER_HEIGHT_PX[1]
        for _, _, w, h in _loose_texts(ink, _DIGIT_GAP_PX)
    )


def find_sheet_kind(image: Image, ocr: OcrEngine) -> SheetKind:
    """Tell a sheet of dimensions from one that shows the use of the spaces."""
    factor = _SHEET_WIDTH_PX / image.shape[1]
    sheet = cv2.resize(image, None, fx=factor, fy=factor, interpolation=cv2.INTER_CUBIC)

    if ocr.is_available:
        words = ocr.extract_words(sheet, scale_factor=1.0, min_confidence=_MIN_CONFIDENCE)
        titles = [(w.height, found[0]) for w in words if (found := closest(w.text, list(_TITLES)))]
        if titles:
            # The title of the drawing is larger than the one in the title block, which
            # architects often forget to change
            return _TITLES[max(titles)[1]]

    ink = (sheet.min(axis=2) < 150).astype(np.uint8) * 255
    numbers = _count_numbers(ink) + _count_numbers(np.ascontiguousarray(np.rot90(ink)))
    return "dimensions" if numbers >= _MIN_DIMENSIONS else "other"
