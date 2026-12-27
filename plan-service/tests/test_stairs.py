"""Stairs, walk-in closets and hallways."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import ezdxf
import pytest

from app.services.dxf.model_3d import build_model
from app.services.dxf.parser import DxfEntities, LineEntity, TextEntity
from app.services.dxf.room_reading import read_rooms
from app.services.dxf.space_detection import collect_dxf_space_input


def _rect(msp: Any, x: float, y: float, w: float, h: float) -> None:
    msp.add_lwpolyline([(x, y), (x + w, y), (x + w, y + h), (x, y + h)], close=True)


def _rooms(doc: Any, tmp_path: Path) -> list[Any]:
    path = tmp_path / "plan.dxf"
    doc.saveas(path)
    return read_rooms(collect_dxf_space_input(str(path)))


@pytest.mark.parametrize(("going", "found"), [(0.3, True), (0.15, False), (0.6, False)])
def test_evenly_spaced_treads_are_stairs(tmp_path, going, found) -> None:
    doc = ezdxf.new(units=6)
    msp = doc.modelspace()
    _rect(msp, 0, 0, going * 6 + 1, 1)  # six steps and a landing
    for i in range(1, 7):
        msp.add_line((i * going, 0), (i * going, 1))

    names = [room.name for room in _rooms(doc, tmp_path)]
    assert ("Escalera" in names) is found


def test_stairs_include_their_landing(tmp_path) -> None:
    doc = ezdxf.new(units=6)
    msp = doc.modelspace()
    _rect(msp, 0, 0, 2.8, 1)
    for i in range(1, 7):
        msp.add_line((i * 0.3, 0), (i * 0.3, 1))

    [stairs] = _rooms(doc, tmp_path)
    assert stairs.space_type == "escalera"
    assert stairs.polygon.area == pytest.approx(2.8, abs=0.05)


def test_walk_in_closet_includes_its_shelves(tmp_path) -> None:
    doc = ezdxf.new(units=6)
    msp = doc.modelspace()
    _rect(msp, 0, 0, 2, 2.5)
    _rect(msp, 0.05, 0.05, 0.5, 2.4)  # shelf along the left wall
    for i in range(1, 48):
        msp.add_line((0.05, 0.05 + i * 0.05), (0.55, 0.05 + i * 0.05))
    msp.add_line((0.6, 0), (0.6, 2.5))
    msp.add_text("CLOSET", height=0.1).set_placement((1.2, 1))
    msp.add_text("C.L", height=0.1).set_placement((1.2, 1))

    [closet] = _rooms(doc, tmp_path)
    assert closet.polygon.area == pytest.approx(5, abs=0.1)


@pytest.mark.parametrize(("door", "name"), [(True, "Pasillo"), (False, "Espacio")])
def test_a_hallway_leads_somewhere(tmp_path, door, name) -> None:
    doc = ezdxf.new(units=6)
    msp = doc.modelspace()
    for x1, y1, x2, y2 in ((0, 0, 5, 0), (0, 0, 0, 1.2), (5, 0, 5, 1.2)):
        msp.add_line((x1, y1), (x2, y2))
    if door:
        msp.add_line((0, 1.2), (2, 1.2))
        msp.add_line((2.9, 1.2), (5, 1.2))
        msp.add_arc((2, 1.2), 0.9, 0, 90)
        msp.add_line((2, 1.2), (2, 2.1))
    else:
        msp.add_line((0, 1.2), (5, 1.2))

    assert [room.name for room in _rooms(doc, tmp_path)] == [name]


def test_first_tread_is_not_a_wall_in_the_model() -> None:
    lines = [((0, 0), (0, 4)), ((0, 0), (15, 0)), ((15, 0), (15, 4)), ((0, 4), (15, 4))]
    entities = DxfEntities(
        lines=[LineEntity(start=a, end=b) for a, b in [*lines, ((3, 0.9), (3, 3))]],
        texts=[
            TextEntity(content="PL. ARQUITECTONICA NIVEL 1", position=(1, -0.5), text_type="TEXT")
        ],
    )
    stairs = {
        "name": "Escalera",
        "space_type": "escalera",
        "vertices": [{"x": x, "y": y} for x, y in ((3, 0.9), (5, 0.9), (5, 3), (3, 3))],
    }

    as_room = build_model(entities, [{**stairs, "space_type": "otro"}])
    model = build_model(entities, [stairs])

    assert as_room["levels"][0]["walls"] and not model["levels"][0]["walls"]
    [found] = model["stairs"]
    assert (found["level"], found["name"]) == (1, "Escalera")
    assert found["steps"][-1]["top"] == pytest.approx(2.85, abs=0.2)


def test_floor_tiles_are_not_stairs(tmp_path) -> None:
    doc = ezdxf.new(units=6)
    msp = doc.modelspace()
    _rect(msp, 0, 0, 2.1, 2.1)
    for i in range(1, 7):
        msp.add_line((i * 0.3, 0), (i * 0.3, 2.1))
        msp.add_line((0, i * 0.3), (2.1, i * 0.3))

    assert "Escalera" not in [room.name for room in _rooms(doc, tmp_path)]
