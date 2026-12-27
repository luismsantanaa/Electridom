"""Steps of a staircase, from the outline of its space."""

from __future__ import annotations

import math
from collections.abc import Sequence
from typing import Any

from shapely.geometry import Polygon

RISER_M = 0.178  # usual height of a step
_RISERS_M = (0.14, 0.21)  # what people can climb comfortably
MIN_GOING_M = 0.22
_LANDING_SHARE = 0.25

Point = tuple[float, float]


def _rectangle(points: Sequence[Sequence[float]]) -> tuple[Point, Point, Point, float, float]:
    """Corner, long direction, short direction, length and width of the outline."""
    corners = list(Polygon(points).minimum_rotated_rectangle.exterior.coords)[:4]
    a, b, d = corners[0], corners[1], corners[3]
    along, across = math.dist(a, b), math.dist(a, d)
    if along < across:
        b, d, along, across = d, b, across, along
    if across < 1e-6:
        raise ValueError("The stairs have no width")
    return (
        (a[0], a[1]),
        ((b[0] - a[0]) / along, (b[1] - a[1]) / along),
        ((d[0] - a[0]) / across, (d[1] - a[1]) / across),
        along,
        across,
    )


def build_steps(
    points: Sequence[Sequence[float]],
    rise: float,
    treads: int | None = None,
) -> list[dict[str, Any]]:
    """Steps from the floor to the next one. ``treads`` when the plan shows how many.

    One straight flight when it fits; if not, two flights with a landing at the far end.
    The side it starts from is a guess: the plan rarely says it.
    """
    corner, u, v, length, width = _rectangle(points)
    # A plan often cuts the stairs and shows only some of the steps
    drawn = treads and _RISERS_M[0] <= rise / treads <= _RISERS_M[1]
    count = treads if treads and drawn else round(rise / RISER_M)
    if count < 2:
        return []

    def step(a0: float, a1: float, c0: float, c1: float, top: float) -> dict[str, Any]:
        corners = [(a0, c0), (a1, c0), (a1, c1), (a0, c1)]
        return {
            "corners": [
                [
                    round(corner[0] + u[0] * a + v[0] * c, 3),
                    round(corner[1] + u[1] * a + v[1] * c, 3),
                ]
                for a, c in corners
            ],
            "top": round(top, 3),
        }

    if length / count >= MIN_GOING_M:
        going = length / count
        return [
            step(i * going, (i + 1) * going, 0.0, width, rise * (i + 1) / count)
            for i in range(count)
        ]

    landing = max(length * _LANDING_SHARE, min(width / 2, length / 2))
    run = length - landing
    first = count // 2
    second = count - first
    steps = [
        step(i * run / first, (i + 1) * run / first, 0.0, width / 2, rise * (i + 1) / (count + 1))
        for i in range(first)
    ]
    level = rise * (first + 1) / (count + 1)
    steps.append(step(run, length, 0.0, width, level))
    steps += [
        step(
            run - (i + 1) * run / second,
            run - i * run / second,
            width / 2,
            width,
            level + rise * (i + 1) / (count + 1),
        )
        for i in range(second)
    ]
    return steps
