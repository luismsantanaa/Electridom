"""Carports: open to the street, so the cars are what tells where they are."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import ezdxf
import pytest

from app.services.dxf.model_3d import build_model
from app.services.dxf.parser import DxfParser
from app.services.dxf.space_detection import collect_dxf_space_input
from app.services.dxf.space_interpretation import interpret_spaces, room_label_of


def _lines(target: Any, *segments: tuple[float, float, float, float]) -> None:
    for x1, y1, x2, y2 in segments:
        target.add_line((x1, y1), (x2, y2))


def _plan(tmp_path: Path, *, cars: int = 2, gap: float = 1.2, titled: bool = True) -> Path:
    """A 6 x 5 m carport with double walls, a side gap and a single line at the front."""
    doc = ezdxf.new(units=6)
    msp = doc.modelspace()
    top = 1 + gap
    _lines(
        msp,
        # Left wall: two faces, interrupted by the gap.
        (0, 0, 0, 1), (-0.15, 0, -0.15, 1), (-0.15, 1, 0, 1), (-0.15, 0, 0, 0),
        (0, top, 0, 5), (-0.15, top, -0.15, 5.15), (-0.15, top, 0, top),
        # Back and right walls.
        (0, 5, 6, 5), (-0.15, 5.15, 6.15, 5.15),
        (6, 0, 6, 5), (6.15, 0, 6.15, 5.15), (6, 0, 6.15, 0),
        # Front: one line, no wall.
        (0, 0, 6, 0),
    )  # fmt: skip
    car = doc.blocks.new("DDDDD")
    for i in range(5):
        k = i / 10
        _lines(
            car,
            (k, k, 1.9 - k, k),
            (1.9 - k, k, 1.9 - k, 4.2 - k),
            (1.9 - k, 4.2 - k, k, 4.2 - k),
            (k, 4.2 - k, k, k),
        )
    for i in range(cars):
        msp.add_blockref("DDDDD", (0.6 + 2.8 * i, 0.4))
    if titled:
        msp.add_text("PL. ARQUITECTONICA NIVEL 1", height=0.2).set_placement((1, -0.7))
        # The sheet is wider than the plan: its title block takes the right-most strip.
        _lines(msp, (-0.8, -0.8, 11, -0.8), (-0.8, -0.8, -0.8, 5.8), (11, -0.8, 11, 5.8))
    path = tmp_path / "carport.dxf"
    doc.saveas(path)
    return path


@pytest.mark.parametrize("titled", [True, False])
@pytest.mark.parametrize("cars", [1, 2])
def test_cars_reveal_an_open_carport(tmp_path, cars, titled) -> None:
    result = collect_dxf_space_input(str(_plan(tmp_path, cars=cars, titled=titled)))

    assert [round(p.area, 1) for p in result.polygons] == [30.0]


def test_open_area_without_cars_is_not_a_space(tmp_path) -> None:
    assert collect_dxf_space_input(str(_plan(tmp_path, cars=0))).polygons == []


def test_closed_garage_is_detected_once(tmp_path) -> None:
    result = collect_dxf_space_input(str(_plan(tmp_path, gap=0)))

    assert [round(p.area, 1) for p in result.polygons] == [30.0]


def test_carport_label_names_the_space(tmp_path) -> None:
    path = _plan(tmp_path)
    doc = ezdxf.readfile(path)
    doc.modelspace().add_text("MARQUESINA", height=0.2).set_placement((2, 0.1))
    doc.saveas(path)
    result = collect_dxf_space_input(str(path))

    [space] = interpret_spaces(result.polygons, result.texts, ["otro"])

    assert (space.name, space.space_type) == ("Marquesina", "garaje")
    assert room_label_of("MARQUESINA") == ("Marquesina", "garaje")


def _walls(path: Path, space_type: str) -> set[tuple[float, ...]]:
    entities = DxfParser().parse(str(path), expand_blocks=True)
    vertices = [{"x": x, "y": y} for x, y in [(0, 0), (6, 0), (6, 5), (0, 5)]]
    space = {"name": "A", "space_type": space_type, "vertices": vertices}
    [level] = build_model(entities, [space])["levels"]
    # Back to plan coordinates: the sheet origin is (-0.8, -0.8).
    return {
        tuple(round(w[k] - 0.8, 2) + 0.0 for k in ("x1", "y1", "x2", "y2"))
        for w in level["walls"]
    }


def test_carport_front_stays_open_in_the_model(tmp_path) -> None:
    walls = _walls(_plan(tmp_path), "garaje")

    def along(axis: int, place: float) -> float:
        """Meters of wall on a line; a wall drawn with two faces runs between them."""
        return sum(
            abs(w[1 - axis] - w[3 - axis])
            for w in walls
            if w[axis] == w[axis + 2] and abs(w[axis] - place) <= 0.1
        )

    assert along(1, 0) < 1  # the entrance
    assert along(1, 5) >= 5.9 and along(0, 6) >= 4.9


def test_other_rooms_keep_their_single_line_walls(tmp_path) -> None:
    assert (0, 0, 6, 0) in _walls(_plan(tmp_path), "sala")


def test_garage_drawn_with_single_lines_keeps_its_walls(tmp_path) -> None:
    """Without double walls there is no way to tell the open side."""
    doc = ezdxf.new(units=6)
    msp = doc.modelspace()
    _lines(msp, (0, 0, 6, 0), (6, 0, 6, 5), (6, 5, 0, 5), (0, 5, 0, 0))
    msp.add_text("PL. ARQUITECTONICA NIVEL 1", height=0.2).set_placement((1, -0.7))
    _lines(msp, (-0.8, -0.8, 11, -0.8))
    path = tmp_path / "single.dxf"
    doc.saveas(path)

    assert len(_walls(path, "garaje")) == 4
