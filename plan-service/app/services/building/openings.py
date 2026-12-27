"""Doors and windows the user adds or removes on the 3D model."""

from __future__ import annotations

import copy
import math
from typing import Any

from app.services.building.walls import Wall, cut

_CEILING_GAP_M = 0.01


def opening_id(kind: str, level: int, start: list[float], end: list[float]) -> str:
    """The same opening gets the same name each time the model is built."""
    x, y = (start[0] + end[0]) / 2, (start[1] + end[1]) / 2
    return f"{kind}-{level}-{x:.2f}-{y:.2f}"


def _thickness_near(walls: list[Wall], point: list[float], standard: float) -> float:
    def distance(wall: Wall) -> float:
        x1, y1, x2, y2 = (float(wall[k]) for k in ("x1", "y1", "x2", "y2"))
        length = math.hypot(x2 - x1, y2 - y1) or 1.0
        t = ((point[0] - x1) * (x2 - x1) + (point[1] - y1) * (y2 - y1)) / length**2
        t = min(max(t, 0.0), 1.0)
        return math.dist(point, (x1 + t * (x2 - x1), y1 + t * (y2 - y1)))

    nearest = min(walls, key=distance, default=None)
    return float((nearest or {}).get("thickness") or standard)


def finish_model(model: dict[str, Any], edits: dict[str, Any] | None = None) -> dict[str, Any]:
    """Name the openings, cut the walls for the windows and apply the edits of the user."""
    model = copy.deepcopy(model)
    edits = edits or {}
    removed = set(edits.get("removed") or [])
    standard = model["standards"]["wall_thickness_m"]

    for level in model["levels"]:
        number = level["level"]
        doors, windows = [], []
        filled: list[Wall] = []
        for door in level["doors"]:
            door["id"] = opening_id("door", number, door["hinge"], door["closed_end"])
            if door["id"] in removed:
                filled.append(_filling(level, door["hinge"], door["closed_end"], standard))
            else:
                doors.append(door)
        for window in level.get("windows", []):
            window["id"] = opening_id("window", number, window["start"], window["end"])
            # A window that is removed was never cut from its wall
            if window["id"] not in removed:
                windows.append(window)

        for added in edits.get("added") or []:
            if added["level"] != number or added["id"] in removed:
                continue
            common = {"id": added["id"], "height": added["height"], "by_user": True}
            start, end = list(added["start"]), list(added["end"])
            if added["kind"] == "door":
                doors.append(common | {"hinge": start, "closed_end": end, "leaf_end": start})
            else:
                windows.append(common | {"start": start, "end": end, "sill": added["sill"]})

        walls = level["walls"] + filled
        for window in windows:
            middle = [(window["start"][i] + window["end"][i]) / 2 for i in (0, 1)]
            window["thickness"] = _thickness_near(walls, middle, standard)
            top = level["ceiling_height"] - _CEILING_GAP_M
            window["sill"] = min(window["sill"], top)
            window["height"] = min(window["height"], top - window["sill"])
        spans = [(w["start"], w["end"]) for w in windows]
        spans += [(d["hinge"], d["closed_end"]) for d in doors if d.get("by_user")]
        for start, end in spans:
            walls = cut(walls, tuple(start), tuple(end))
        level["walls"], level["doors"], level["windows"] = walls, doors, windows
    return model


def _filling(level: dict[str, Any], start: list[float], end: list[float], standard: float) -> Wall:
    """The piece of wall that takes the place of a door."""
    return {
        "x1": start[0],
        "y1": start[1],
        "x2": end[0],
        "y2": end[1],
        "thickness": _thickness_near(level["walls"], start, standard),
    }
