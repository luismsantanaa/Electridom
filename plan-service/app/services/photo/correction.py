"""Correction of a photographed plan: light, perspective and quarter turns.

A photo of a printed sheet has gray paper, shadows and converging borders. The sheet
frame gives the perspective, and the paper itself gives the light.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any, cast

import cv2
import numpy as np

logger = logging.getLogger(__name__)

Image = np.ndarray[Any, Any]

# Longest side after the correction; larger photos only make the work slower.
MAX_SIDE_PX = 3600
# Paper darker than this is a photo. Exported drawings and good scans are whiter.
_WHITE_PAPER = 225
# The sheet frame takes most of the photo, but it is not the photo border.
_FRAME_MIN_FRACTION = 0.35
_FRAME_MAX_FRACTION = 0.985
# A frame seen from the front keeps its opposite sides alike.
_MAX_SIDE_RATIO = 1.35
_INK_LEVEL = 215
# Darker than the paper next to it by this much: a pale line, not a stain.
_FAINT_CONTRAST = 16


@dataclass(frozen=True)
class CorrectedPhoto:
    image: Image  # BGR
    is_photo: bool
    quarter_turns: int


def decode(data: bytes) -> Image:
    """Decode an image file, applying the rotation stored by the camera."""
    image = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise ValueError("Could not decode the image")
    return cast("Image", image)


def _limit_size(image: Image) -> Image:
    longest = max(image.shape[:2])
    if longest <= MAX_SIDE_PX:
        return image
    factor = MAX_SIDE_PX / longest
    return cast(
        "Image", cv2.resize(image, None, fx=factor, fy=factor, interpolation=cv2.INTER_AREA)
    )


def is_photo(image: Image) -> bool:
    """True when the paper is not white: the picture was taken with a camera."""
    return bool(np.median(image.min(axis=2)) < _WHITE_PAPER)


def flatten_light(image: Image) -> Image:
    """Divide the picture by the light of its paper, so the paper turns white."""
    height, width = image.shape[:2]
    # The light changes slowly: a small copy is enough to estimate it, and much faster
    factor = min(1.0, 900 / max(height, width))
    small = cv2.resize(image, None, fx=factor, fy=factor, interpolation=cv2.INTER_AREA)
    light = cv2.medianBlur(cv2.dilate(small, np.ones((7, 7), np.uint8)), 41)
    light = cv2.resize(light, (width, height), interpolation=cv2.INTER_LINEAR)
    return cast("Image", cv2.divide(image, light, scale=255))


def ink_mask(image: Image) -> Image:
    """Drawn lines of a picture with white paper, whatever their color."""
    return cast("Image", (image.min(axis=2) < _INK_LEVEL).astype(np.uint8) * 255)


def faint_ink_mask(image: Image) -> Image:
    """Drawn lines, also the pale ones of a photo out of focus."""
    darkness = image.min(axis=2)
    around = cv2.morphologyEx(darkness, cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8))
    faint = (around.astype(np.int16) - darkness > _FAINT_CONTRAST).astype(np.uint8) * 255
    return cast("Image", cv2.bitwise_or(ink_mask(image), faint))


def _ordered(corners: Image) -> Image:
    """Corners as top-left, top-right, bottom-right, bottom-left."""
    total, difference = corners.sum(axis=1), corners[:, 0] - corners[:, 1]
    return np.array(
        [
            corners[total.argmin()],
            corners[difference.argmax()],
            corners[total.argmax()],
            corners[difference.argmin()],
        ],
        dtype=np.float32,
    )


def _sides(corners: Image) -> list[float]:
    """Lengths of the top, right, bottom and left sides."""
    return [float(np.linalg.norm(corners[(i + 1) % 4] - corners[i])) for i in range(4)]


def find_frame(image: Image) -> Image | None:
    """Corners of the frame printed around the sheet, or None."""
    height, width = image.shape[:2]
    ink = cv2.dilate(ink_mask(image), np.ones((3, 3), np.uint8))
    contours, _ = cv2.findContours(ink, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    best: tuple[float, Image] | None = None
    for contour in contours:
        hull = cv2.convexHull(contour)
        area = cv2.contourArea(hull)
        fraction = area / (height * width)
        if not _FRAME_MIN_FRACTION < fraction < _FRAME_MAX_FRACTION:
            continue
        polygon = cv2.approxPolyDP(hull, 0.02 * cv2.arcLength(hull, True), True)
        if len(polygon) != 4 or cv2.contourArea(polygon) < 0.95 * area:
            continue
        corners = _ordered(polygon.reshape(4, 2).astype(np.float32))
        top, right, bottom, left = _sides(corners)
        if max(top, bottom) > _MAX_SIDE_RATIO * min(top, bottom) or (
            max(left, right) > _MAX_SIDE_RATIO * min(left, right)
        ):
            continue
        if best is None or area > best[0]:
            best = (area, corners)
    return best[1] if best else None


def straighten(image: Image) -> Image:
    """Remove tilt and perspective using the sheet frame; without a frame, do nothing."""
    corners = find_frame(image)
    if corners is None:
        logger.info("No sheet frame found: perspective is not corrected")
        return image
    top, right, bottom, left = _sides(corners)
    width, height = round((top + bottom) / 2), round((left + right) / 2)
    target = np.array([[0, 0], [width, 0], [width, height], [0, height]], dtype=np.float32)
    matrix = cv2.getPerspectiveTransform(corners, target)
    return cast(
        "Image",
        cv2.warpPerspective(
            image, matrix, (width, height), flags=cv2.INTER_CUBIC, borderValue=(255, 255, 255)
        ),
    )


def straighten_by_corners(data: bytes, corners: list[tuple[float, float]]) -> bytes:
    """Picture in which a rectangle marked by the user looks straight, as a JPEG file.

    ``corners`` are fractions of the picture, in any order. What surrounds the rectangle is
    kept, because the marked one may be a room and not the whole sheet.
    """
    image = _limit_size(decode(data))
    height, width = image.shape[:2]
    marked = _ordered(np.array([[x * width, y * height] for x, y in corners], dtype=np.float32))
    if len({tuple(corner) for corner in marked.tolist()}) < 4 or not cv2.isContourConvex(marked):
        raise ValueError("The four corners must form a rectangle seen at an angle")
    top, right, bottom, left = _sides(marked)
    if min(top, right, bottom, left) < 0.05 * max(height, width):
        raise ValueError("The rectangle is too small")
    wide, tall = max(top, bottom), max(left, right)
    target = np.array([[0, 0], [wide, 0], [wide, tall], [0, tall]], dtype=np.float32)
    matrix = cv2.getPerspectiveTransform(marked, target)

    # Room for the rest of the picture, but not for what perspective stretches away
    border = np.array([[[0, 0], [width, 0], [width, height], [0, height]]], dtype=np.float32)
    around = cv2.perspectiveTransform(border, matrix)[0]
    low = np.maximum(around.min(axis=0), [-1.5 * wide, -1.5 * tall])
    high = np.minimum(around.max(axis=0), [2.5 * wide, 2.5 * tall])
    size = np.maximum(high - low, 1.0)
    factor = min(1.0, MAX_SIDE_PX / float(size.max()))
    move = np.array(
        [[factor, 0, -low[0] * factor], [0, factor, -low[1] * factor], [0, 0, 1]], dtype=np.float64
    )
    paper = [int(v) for v in np.median(image.reshape(-1, 3), axis=0)]
    straight = cv2.warpPerspective(
        image,
        move @ matrix,
        (round(float(size[0]) * factor), round(float(size[1]) * factor)),
        flags=cv2.INTER_CUBIC,
        borderValue=paper,
    )
    done, encoded = cv2.imencode(".jpg", straight, [cv2.IMWRITE_JPEG_QUALITY, 94])
    if not done:
        raise ValueError("Could not encode the picture")
    return bytes(encoded.tobytes())


def turn(image: Image, quarter_turns: int) -> Image:
    """Turn the picture clockwise by quarters."""
    return np.ascontiguousarray(np.rot90(image, -(quarter_turns % 4)))


def usual_turn(image: Image) -> int:
    """Quarter turns a new photo most likely needs.

    Plan sheets are wide, and a tall photo of one has it lying on its right side. The
    user can turn it if this guess is wrong.
    """
    return 3 if image.shape[0] > image.shape[1] else 0


def correct(data: bytes, quarter_turns: int | None = None) -> CorrectedPhoto:
    """Return the picture ready to be read. An exported drawing is only turned.

    Without ``quarter_turns``, a photo gets the turn it most likely needs.
    """
    image = decode(data)
    photo = is_photo(image)
    if photo:
        image = straighten(flatten_light(_limit_size(image)))
    if quarter_turns is None:
        quarter_turns = usual_turn(image) if photo else 0
    return CorrectedPhoto(turn(image, quarter_turns), photo, quarter_turns)
