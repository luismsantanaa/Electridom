"""3D building model of a plan picture, in the format the viewer uses for DXF plans.

The walls are kept when the picture is read. The rooms come from the database, so the model
shows the names the user reviewed. Coordinates are meters with Y pointing up.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

import cv2
import numpy as np

from app.services.building.stairs import build_steps
from app.services.dxf.model_3d import (
    CEILING_HEIGHT_M,
    DOOR_HEIGHT_M,
    FLOOR_TO_FLOOR_M,
    SLAB_THICKNESS_M,
    WALL_THICKNESS_M,
)
from app.services.photo.correction import Image
from app.services.photo.rooms import Area, WallBar

# Openings between two pieces of the same wall that are doorways.
_DOORWAY_M = (0.55, 1.35)
_SAME_WALL_M = 0.12
# Floors are matched on a picture of their walls at this resolution.
_MATCH_M_PER_PX = 0.05
_MATCH_REACH_M = 3.0
_MIN_MATCH = 0.2

Wall = dict[str, float]


def _wall(bar: WallBar, area: Area, scale: float) -> Wall:
    left, bottom = area[0], area[3]
    x1, x2 = (bar.left - left) * scale, (bar.right - left) * scale
    y1, y2 = (bottom - bar.bottom) * scale, (bottom - bar.top) * scale
    wide, tall = x2 - x1, y2 - y1
    if wide >= tall:
        middle = (y1 + y2) / 2
        ends = (x1, middle, x2, middle)
    else:
        middle = (x1 + x2) / 2
        ends = (middle, y1, middle, y2)
    keys = ("x1", "y1", "x2", "y2", "thickness")
    return {k: round(v, 3) for k, v in zip(keys, (*ends, min(wide, tall)), strict=True)}


def _doorways(walls: Sequence[Wall]) -> list[dict[str, Any]]:
    """Gaps between two pieces of a wall, closed above the height of a door."""
    doors: list[dict[str, Any]] = []
    for along, across in (("x", "y"), ("y", "x")):
        pieces = sorted(
            (w for w in walls if w[f"{across}1"] == w[f"{across}2"]), key=lambda w: w[f"{along}1"]
        )
        for piece in pieces:
            line, end = piece[f"{across}1"], piece[f"{along}2"]
            next_start = min(
                (
                    other[f"{along}1"]
                    for other in pieces
                    if abs(other[f"{across}1"] - line) <= _SAME_WALL_M
                    and other[f"{along}2"] > end + 0.01
                ),
                default=None,
            )
            if next_start is None or not _DOORWAY_M[0] <= next_start - end <= _DOORWAY_M[1]:
                continue
            hinge, closed = [end, line], [next_start, line]
            if along == "y":
                hinge, closed = hinge[::-1], closed[::-1]
            # The leaf is not looked for: it stays closed on its hinge and is not drawn
            doors.append(
                {
                    "hinge": hinge,
                    "closed_end": closed,
                    "leaf_end": hinge,
                    "height": DOOR_HEIGHT_M,
                    "assumed": True,
                }
            )
    return doors


def _picture(walls: Sequence[Wall], width: float, depth: float, margin: float) -> Image:
    height_px, width_px = (
        round((meters + 2 * margin) / _MATCH_M_PER_PX) + 1 for meters in (depth, width)
    )
    picture = np.zeros((height_px, width_px), np.uint8)
    for wall in walls:
        start, end = (
            (
                round((wall[f"x{i}"] + margin) / _MATCH_M_PER_PX),
                round((wall[f"y{i}"] + margin) / _MATCH_M_PER_PX),
            )
            for i in (1, 2)
        )
        cv2.line(picture, start, end, 255, 3)
    return cv2.GaussianBlur(picture, (0, 0), 2.0).astype(np.float32)


def _offset(level: dict[str, Any], below: dict[str, Any]) -> tuple[float, float]:
    """How far a floor must move to stand on the walls of the one below."""
    if not level["walls"] or not below["walls"]:
        return 0.0, 0.0
    margin = _MATCH_REACH_M
    wide = max(level["width"], below["width"])
    deep = max(level["depth"], below["depth"])
    base = _picture(below["walls"], wide, deep, 2 * margin)
    moving = _picture(level["walls"], wide, deep, margin)
    likeness = cv2.matchTemplate(base, moving, cv2.TM_CCOEFF_NORMED)
    _, score, _, (x, y) = cv2.minMaxLoc(likeness)
    if score < _MIN_MATCH:
        return 0.0, 0.0
    return (
        round(x * _MATCH_M_PER_PX - margin, 3),
        round(y * _MATCH_M_PER_PX - margin, 3),
    )


def read_building(floors: Sequence[tuple[Area, Sequence[WallBar]]], scale: float) -> dict[str, Any]:
    """Walls and doorways of every floor, each placed over the one below."""
    levels: list[dict[str, Any]] = []
    for area, bars in floors:
        walls = [_wall(bar, area, scale) for bar in bars]
        level = {
            "width": round((area[2] - area[0]) * scale, 3),
            "depth": round((area[3] - area[1]) * scale, 3),
            "walls": walls,
            "doors": _doorways(walls),
            "offset": [0.0, 0.0],
        }
        if levels:
            below = levels[-1]
            x, y = _offset(level, below)
            level["offset"] = [
                round(below["offset"][0] + x, 3),
                round(below["offset"][1] + y, 3),
            ]
        levels.append(level)
    return {"levels": levels}


def build_photo_model(building: dict[str, Any], spaces: list[dict[str, Any]]) -> dict[str, Any]:
    """Model for the viewer. ``spaces`` need name, type, vertices and location."""
    stored = building["levels"]
    # Every floor shares the origin of the lowest corner, so nothing has negative places
    left = min((level["offset"][0] for level in stored), default=0.0)
    down = min((level["offset"][1] for level in stored), default=0.0)
    levels: list[dict[str, Any]] = []
    stairs: list[dict[str, Any]] = []
    for index, level in enumerate(stored):
        dx, dy = level["offset"][0] - left, level["offset"][1] - down

        def move(point: Sequence[float], dx: float = dx, dy: float = dy) -> list[float]:
            return [round(point[0] + dx, 3), round(point[1] + dy, 3)]

        walls = []
        for wall in level["walls"]:
            (x1, y1), (x2, y2) = (
                move((wall["x1"], wall["y1"])),
                move((wall["x2"], wall["y2"])),
            )
            walls.append({"x1": x1, "y1": y1, "x2": x2, "y2": y2, "thickness": wall["thickness"]})
        rooms = []
        for space in spaces:
            place = space.get("location") or {}
            vertices = space.get("vertices") or []
            if place.get("level") != index + 1 or len(vertices) < 3:
                continue
            points = [
                move((v["x"] - place["origin_x"], level["depth"] - (v["y"] - place["origin_y"])))
                for v in vertices
            ]
            kind = str(space.get("space_type") or "otro")
            if kind == "escalera":
                stairs.append(
                    {
                        "level": index + 1,
                        "name": str(space.get("name") or ""),
                        "steps": build_steps(points, FLOOR_TO_FLOOR_M),
                    }
                )
            rooms.append(
                {
                    "name": str(space.get("name") or "Espacio"),
                    "space_type": "garaje" if kind == "garage" else kind,
                    "points": points,
                }
            )
        levels.append(
            {
                "index": index,
                "level": index + 1,
                "title": f"Nivel {index + 1}",
                "elevation": round(index * FLOOR_TO_FLOOR_M, 3),
                "ceiling_height": CEILING_HEIGHT_M,
                "width": round(level["width"] + dx, 3),
                "depth": round(level["depth"] + dy, 3),
                "walls": walls,
                "doors": [
                    {
                        **door,
                        "hinge": move(door["hinge"]),
                        "closed_end": move(door["closed_end"]),
                        "leaf_end": move(door["leaf_end"]),
                    }
                    for door in level["doors"]
                ],
                "furniture": [],
                "spaces": rooms,
            }
        )
    return {
        "units": "m",
        "standards": {
            "ceiling_height_m": CEILING_HEIGHT_M,
            "slab_thickness_m": SLAB_THICKNESS_M,
            "wall_thickness_m": WALL_THICKNESS_M,
            "source": "Republica Dominicana, vivienda residencial estandar",
        },
        "levels": levels,
        "stairs": stairs,
        "limitations": [
            "Modelo leido de una foto: altura y losa son valores estandar.",
            "Puertas: son los huecos entre dos tramos del mismo muro. "
            "Las ventanas se ven como muro hasta que el usuario las agregue.",
            "Escaleras: escalones supuestos en los espacios marcados como escalera.",
            "Los muebles no se identifican en las fotos.",
        ],
    }
