"""Digits of the written dimensions, read by a vision model.

Every number is cut out and placed in a cell of a grid. The model only sees numbers: not the
plan, nor the title block with the names of its owners.
"""

from __future__ import annotations

import logging
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import cv2
import numpy as np

from app.services.ai.vision_client import VisionClient, VisionUnavailableError
from app.services.photo.correction import Image
from app.services.photo.dimensions import WrittenNumber, digit_height

logger = logging.getLogger(__name__)

# With digits of 6.8 px the model read 121 of 125 numbers, and with 5 px, 95 of 124.
MIN_DIGIT_PX = 6.0
_CELL = (306, 144)  # width and height of the picture of a number
_COLUMNS = 3
_CELLS_PER_REQUEST = 12
_REQUESTS_AT_ONCE = 6
_RANGE_M = (0.05, 60.0)
_VERSION = "cells-1"
_INSTRUCTIONS = """Each cell of this grid is an enlarged crop of a printed floor plan, with a red \
id on its left. In the middle of each cell there is usually one number: a dimension in meters \
written as d.dd or dd.dd.
For every id return the digits you see in the middle of the cell. value_m is that number. \
legible is false when there is no number or any digit is in doubt. Read each cell on its own \
and never guess."""
_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "cells": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "id": {"type": "integer"},
                    "text": {"type": "string"},
                    "value_m": {"type": "number"},
                    "legible": {"type": "boolean"},
                },
                "required": ["id", "text", "value_m", "legible"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["cells"],
    "additionalProperties": False,
}


def _cut(padded: Image, number: WrittenNumber, margin: int, height: float) -> Image:
    """Picture of a number, upright and always at the same size."""
    half_long, half_short = round(3.6 * height), round(1.7 * height)
    x, y = round(number.x) + margin, round(number.y) + margin
    if number.axis == "vertical":
        crop = padded[y - half_long : y + half_long, x - half_short : x + half_short]
        crop = np.ascontiguousarray(np.rot90(crop, -1))
    else:
        crop = padded[y - half_short : y + half_short, x - half_long : x + half_long]
    return np.asarray(cv2.resize(crop, _CELL, interpolation=cv2.INTER_LANCZOS4))


def _grid(cells: Sequence[Image]) -> bytes:
    framed: list[Image] = []
    for index, cell in enumerate(cells, start=1):
        frame = np.full((_CELL[1] + 24, _CELL[0] + 110, 3), 255, np.uint8)
        frame[12:-12, 100:-10] = cell
        cv2.putText(frame, str(index), (6, 95), cv2.FONT_HERSHEY_SIMPLEX, 1.3, (0, 0, 255), 3)
        framed.append(frame)
    while len(framed) % _COLUMNS:
        framed.append(np.full_like(framed[0], 255))
    rows = [np.hstack(framed[i : i + _COLUMNS]) for i in range(0, len(framed), _COLUMNS)]
    return bytes(cv2.imencode(".png", np.vstack(rows))[1].tobytes())


def read_numbers(
    sheet: Image, numbers: Sequence[WrittenNumber]
) -> tuple[list[float | None], dict[str, Any]]:
    """Value of every number, None where it is not legible, and how the reading went."""
    nothing: list[float | None] = [None] * len(numbers)
    if not numbers:
        return nothing, {"status": "no_numbers"}
    height = digit_height(numbers)
    if height < MIN_DIGIT_PX:
        return nothing, {"status": "too_small"}
    try:
        client = VisionClient()
    except VisionUnavailableError as exc:
        return nothing, {"status": str(exc)}

    margin = round(5 * height)
    padded = cv2.copyMakeBorder(
        sheet, margin, margin, margin, margin, cv2.BORDER_CONSTANT, value=(255, 255, 255)
    )
    cells = [_cut(padded, number, margin, height) for number in numbers]
    starts = range(0, len(cells), _CELLS_PER_REQUEST)

    def ask(start: int) -> dict[str, Any] | None:
        try:
            return client.read(
                _grid(cells[start : start + _CELLS_PER_REQUEST]), _INSTRUCTIONS, _SCHEMA, _VERSION
            )
        except VisionUnavailableError as exc:
            logger.warning("Reading of dimensions stopped: %s", exc)
            return None

    with ThreadPoolExecutor(_REQUESTS_AT_ONCE) as pool:
        answers = list(pool.map(ask, starts))

    values = nothing
    for start, answer in zip(starts, answers, strict=True):
        for cell in (answer or {}).get("cells", []):
            index = start + int(cell["id"]) - 1
            in_grid = start <= index < min(start + _CELLS_PER_REQUEST, len(values))
            if in_grid and cell["legible"] and _RANGE_M[0] <= cell["value_m"] <= _RANGE_M[1]:
                values[index] = round(float(cell["value_m"]), 2)
    failed = sum(answer is None for answer in answers)
    status = "failed" if failed == len(answers) else "partial" if failed else "done"
    return values, {"status": status, **client.usage.as_dict()}
