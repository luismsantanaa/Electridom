"""Dimensions written on a plan picture: where they are and what they measure.

The position of every number is found here and only its digits come from outside, read by a
model or typed by the user. A dimension is centered on its line, so its value and the scale
tell where its two ends must be. Finding a mark there is what proves the value.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal, cast

import cv2
import numpy as np

from app.services.photo.correction import Image, faint_ink_mask

Axis = Literal["horizontal", "vertical"]

# The sheet is studied at this width, where the digits of its dimensions are 15 px tall.
SHEET_WIDTH_PX = 3600
_LEVELS = (150, 175)
_NUMBER_WIDTH_PX = (26, 95)
_NUMBER_HEIGHT_PX = (10, 30)
_SAME_NUMBER_PX = 21
# Half of the strip across a dimension line where its end marks are looked for.
_MARK_REACH_PX = 15
_MARK_FILL = 0.62
# Scales tried when none is known, in meters per pixel of a sheet of that width.
_SCALES = (0.004, 0.04)
_SCALE_STEP = 1.0015
_END_TOLERANCE_PX = 4.0
_OFF_CENTER_PX = 7.0
_MIN_AGREEING = 5
_MAX_STRETCH = 0.03


@dataclass(frozen=True)
class WrittenNumber:
    """A number drawn on the picture, in its pixels."""

    axis: Axis
    x: float
    y: float
    digit_height: float


@dataclass(frozen=True)
class CheckedDimension:
    number: WrittenNumber
    value: float
    # Ends along the axis, on the marks found; None when the value does not fit them
    ends: tuple[float, float] | None


def _groups(ink: Image) -> list[tuple[int, int, int, int]]:
    lines = cv2.bitwise_or(
        cv2.morphologyEx(ink, cv2.MORPH_OPEN, np.ones((1, 40), np.uint8)),
        cv2.morphologyEx(ink, cv2.MORPH_OPEN, np.ones((26, 1), np.uint8)),
    )
    texts = cv2.subtract(ink, cv2.dilate(lines, np.ones((3, 3), np.uint8)))
    texts = cv2.morphologyEx(texts, cv2.MORPH_CLOSE, np.ones((3, 13), np.uint8))
    count, _, stats, _ = cv2.connectedComponentsWithStats(texts)
    return [
        (int(x), int(y), int(w), int(h))
        for x, y, w, h, area in stats[1:count]
        if _NUMBER_WIDTH_PX[0] <= w <= _NUMBER_WIDTH_PX[1]
        and _NUMBER_HEIGHT_PX[0] <= h <= _NUMBER_HEIGHT_PX[1]
        and area > 0.3 * w * h
    ]


def find_numbers(
    image: Image, areas: Sequence[tuple[float, float, float, float]], reach: float
) -> list[WrittenNumber]:
    """Numbers inside the areas, or up to ``reach`` pixels around them."""
    factor = SHEET_WIDTH_PX / image.shape[1]
    sheet = cv2.resize(image.min(axis=2), None, fx=factor, fy=factor, interpolation=cv2.INTER_CUBIC)
    found: list[WrittenNumber] = []
    for axis in ("horizontal", "vertical"):
        turned = sheet if axis == "horizontal" else np.ascontiguousarray(np.rot90(sheet, -1))
        seen: list[tuple[float, float]] = []
        for level in _LEVELS:
            for left, top, w, h in _groups((turned < level).astype(np.uint8) * 255):
                x, y = left + w / 2, top + h / 2
                if any(math.hypot(x - a, y - b) < _SAME_NUMBER_PX for a, b in seen):
                    continue
                seen.append((x, y))
                if axis == "vertical":
                    x, y = y, turned.shape[1] - x
                x, y = x / factor, y / factor
                if any(
                    a - reach <= x <= c + reach and b - reach <= y <= d + reach
                    for a, b, c, d in areas
                ):
                    found.append(WrittenNumber(axis, x, y, h / factor))
    return found


def digit_height(numbers: Sequence[WrittenNumber]) -> float:
    """Usual height of the digits in pixels: it tells whether they can be read."""
    return float(np.median([n.digit_height for n in numbers])) if numbers else 0.0


def _runs(dark: np.ndarray[tuple[int], np.dtype[np.bool_]]) -> list[tuple[int, int]]:
    """Start and stop of every stretch of dark pixels."""
    steps = np.diff(np.concatenate(([0], dark.astype(np.int8), [0])))
    starts, stops = np.flatnonzero(steps == 1), np.flatnonzero(steps == -1)
    return [(int(a), int(b)) for a, b in zip(starts, stops, strict=True)]


class MarkFinder:
    """Marks across a dimension line: ticks, extension lines and wall faces."""

    def __init__(self, image: Image) -> None:
        self.factor = SHEET_WIDTH_PX / image.shape[1]
        ink = cv2.resize(
            faint_ink_mask(image),
            None,
            fx=self.factor,
            fy=self.factor,
            interpolation=cv2.INTER_CUBIC,
        )
        self._ink = (ink > 127).astype(np.uint8)
        self._turned = np.ascontiguousarray(self._ink.T)

    def along(self, number: WrittenNumber) -> np.ndarray[tuple[int], np.dtype[np.float64]]:
        """Positions of the marks on the line of a number, in pixels of the picture."""
        ink, across = (
            (self._ink, number.y) if number.axis == "horizontal" else (self._turned, number.x)
        )
        middle = round(across * self.factor)
        strip = ink[max(0, middle - _MARK_REACH_PX) : middle + _MARK_REACH_PX + 1]
        if not strip.size:
            return np.empty(0)
        marks = [(start + stop - 1) / 2 for start, stop in _runs(strip.mean(axis=0) >= _MARK_FILL)]
        return cast(
            "np.ndarray[tuple[int], np.dtype[np.float64]]",
            np.asarray(marks, dtype=np.float64) / self.factor,
        )

    def spans(self, number: WrittenNumber) -> np.ndarray[tuple[int, int], np.dtype[np.float64]]:
        """Pairs of marks with the number in the middle: the lengths it may measure."""
        marks = self.along(number)
        starts, ends = np.meshgrid(marks, marks, indexing="ij")
        off_center = np.abs((starts + ends) / 2 - _center(number))
        chosen = (ends > starts) & (off_center <= _OFF_CENTER_PX / self.factor)
        return np.stack([starts[chosen], ends[chosen]], axis=1)


def _center(number: WrittenNumber) -> float:
    return number.x if number.axis == "horizontal" else number.y


@dataclass(frozen=True)
class Scale:
    """Meters per pixel. A photo may be a little wider or taller than the sheet."""

    horizontal: float
    vertical: float

    @property
    def usual(self) -> float:
        return math.sqrt(self.horizontal * self.vertical)

    def along(self, axis: Axis) -> float:
        return self.horizontal if axis == "horizontal" else self.vertical


def find_scale(readings: Sequence[tuple[WrittenNumber, float]], finder: MarkFinder) -> Scale | None:
    """Scale on which most dimensions end on a mark.

    A wrong reading asks for ends where nothing is drawn, so it has no say.
    """
    usable = [(n.axis, v, finder.spans(n)) for n, v in readings if v >= 0.5]
    if len(usable) < _MIN_AGREEING:
        return None
    tolerance = _END_TOLERANCE_PX / finder.factor
    steps = int(math.log(_SCALES[1] / _SCALES[0]) / math.log(_SCALE_STEP))
    scales = _SCALES[0] * finder.factor * _SCALE_STEP ** np.arange(steps)
    agreeing = {"horizontal": np.zeros(steps), "vertical": np.zeros(steps)}
    for axis, value, spans in usable:
        if not len(spans):
            continue
        length = value / scales
        miss = np.abs((spans[:, 1] - spans[:, 0])[:, None] - length).min(axis=0)
        # Short dimensions find two marks anywhere: they say less about the scale
        agreeing[axis] += np.where(length < 10 * tolerance, 0.0, np.exp(-((miss / tolerance) ** 2)))
    across, down = agreeing["horizontal"], agreeing["vertical"]
    reach = round(math.log(1 + _MAX_STRETCH) / math.log(_SCALE_STEP))
    best, chosen = 0.0, (0, 0)
    for index in range(steps):
        first = max(0, index - reach)
        near = first + int(down[first : index + reach + 1].argmax())
        # Without a reason, both directions have the same scale
        near = near if down[near] > down[index] + 0.5 else index
        total = float(across[index] + down[near])
        if total > best:
            best, chosen = total, (index, near)
    if best < _MIN_AGREEING:
        return None
    return Scale(float(scales[chosen[0]]), float(scales[chosen[1]]))


def check_dimensions(
    readings: Sequence[tuple[WrittenNumber, float]], scale: Scale, finder: MarkFinder
) -> list[CheckedDimension]:
    """Find the ends of every dimension; the ones that do not fit are left without them."""
    checked: list[CheckedDimension] = []
    for number, value in readings:
        spans = finder.spans(number)
        length = value / scale.along(number.axis)
        ends = None
        if len(spans):
            miss = np.abs(spans[:, 1] - spans[:, 0] - length)
            closest = int(miss.argmin())
            if miss[closest] <= max(_END_TOLERANCE_PX / finder.factor, 0.012 * length):
                ends = (float(spans[closest][0]), float(spans[closest][1]))
        checked.append(CheckedDimension(number, value, ends))
    return checked


# Ends closer than this are the same wall face.
_SAME_FACE_M = 0.06
# How far a dimension, and a length measured on the picture, may be from the truth.
_WRITTEN_ERROR_M = 0.01
_PICTURE_ERROR_PX = 1.2
_PICTURE_ERROR = 0.01
# Beyond this many times the usual error, something is wrong.
_MAX_ERRORS = 3.0
_SNAP_M = 0.09


@dataclass(frozen=True)
class Ruler:
    """Real position of the wall faces along one axis, from the written dimensions."""

    scale: float
    pixels: tuple[float, ...] = ()
    meters: tuple[float, ...] = ()

    def measure(self, at: float) -> float:
        """Meters from the origin of the picture to a pixel, taken to the closest face."""
        if not self.pixels:
            return at * self.scale
        faces = np.asarray(self.pixels)
        index = int(np.abs(faces - at).argmin())
        if abs(faces[index] - at) * self.scale <= _SNAP_M:
            return self.meters[index]
        if at < faces[0]:
            return self.meters[0] - (self.pixels[0] - at) * self.scale
        if at > faces[-1]:
            return self.meters[-1] + (at - self.pixels[-1]) * self.scale
        return float(np.interp(at, faces, self.meters))

    def knows(self, at: float) -> bool:
        """Whether a written dimension reaches the wall at this pixel."""
        return any(abs(face - at) * self.scale <= _SNAP_M for face in self.pixels)


_Span = tuple[int, int, float]


def _solve(
    faces: np.ndarray[tuple[int], np.dtype[np.float64]], spans: Sequence[_Span], scale: float
) -> tuple[np.ndarray[tuple[int], np.dtype[np.float64]], float, float]:
    """Positions of the faces, the total error and the worst one, in times the usual error.

    They respect the dimensions and, where there are none, the picture.
    """
    links = [(a, b, value, _WRITTEN_ERROR_M) for a, b, value in spans]
    for index in range(len(faces) - 1):
        length = float(faces[index + 1] - faces[index]) * scale
        links.append(
            (index, index + 1, length, _PICTURE_ERROR_PX * scale + _PICTURE_ERROR * length)
        )
    rows = np.zeros((len(links) + 1, len(faces)))
    values = np.zeros(len(links) + 1)
    for row, (first, last, length, error) in enumerate(links):
        rows[row, first] -= 1 / error
        rows[row, last] += 1 / error
        values[row] = length / error
    rows[-1, 0], values[-1] = 1.0, float(faces[0]) * scale
    solution = np.linalg.lstsq(rows, values, rcond=None)[0]
    errors = np.abs(rows @ solution - values)
    return solution, float((errors**2).sum()), float(errors.max())


def fit_ruler(
    checked: Sequence[CheckedDimension], axis: Axis, scale: float
) -> tuple[Ruler, list[CheckedDimension]]:
    """Fit the wall faces of an axis. Dimensions that contradict the others lose their ends."""
    result = list(checked)
    used = [i for i, c in enumerate(result) if c.ends and c.number.axis == axis]
    clusters: list[list[float]] = []
    for end in sorted(end for i in used for end in result[i].ends or ()):
        if clusters and (end - clusters[-1][0]) * scale <= _SAME_FACE_M:
            clusters[-1].append(end)
        else:
            clusters.append([end])
    if not clusters:
        return Ruler(scale), result
    faces = np.array([float(np.mean(c)) for c in clusters])
    spans: list[_Span] = []
    for index in used:
        start, stop = result[index].ends or (0.0, 0.0)
        first, last = (int(np.abs(faces - end).argmin()) for end in (start, stop))
        spans.append((first, last, result[index].value))
    own_scale = float(np.median([v / (faces[b] - faces[a]) for a, b, v in spans if b > a] or scale))

    meters, _, worst = _solve(faces, spans, own_scale)
    while worst > _MAX_ERRORS and spans:
        # The wrong one is the dimension without which the rest agrees best
        totals = [
            _solve(faces, spans[:i] + spans[i + 1 :], own_scale)[1] for i in range(len(spans))
        ]
        wrong = int(np.argmin(totals))
        spans.pop(wrong)
        index = used.pop(wrong)
        result[index] = CheckedDimension(result[index].number, result[index].value, None)
        meters, _, worst = _solve(faces, spans, own_scale)

    # Only the faces that a good dimension reaches are known
    known = sorted({face for a, b, _ in spans for face in (a, b)})
    if not known:
        return Ruler(own_scale), result
    order = np.maximum.accumulate(meters[known])
    return Ruler(own_scale, tuple(map(float, faces[known])), tuple(map(float, order))), result
