"""Room sizes read from the dimensions of the plan."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import ezdxf
import pytest
from shapely.geometry import Polygon

from app.services.dxf.dimensions import (
    CONFIRMED,
    DrawnDimension,
    dimensions_on_sheets,
    measure_room,
    trim_doorways,
)
from app.services.dxf.doors import Door
from app.services.dxf.parser import DxfEntities, DxfParser, LineEntity, detect_scale
from app.services.dxf.room_reading import read_rooms
from app.services.dxf.space_detection import collect_dxf_space_input

ROOM = Polygon([(0, 0), (4, 0), (4, 3), (0, 3)])


def _dim(x1: float, y1: float, x2: float, y2: float, value: float | None = None) -> DrawnDimension:
    horizontal = abs(x2 - x1) > abs(y2 - y1)
    size = abs(x2 - x1) if horizontal else abs(y2 - y1)
    return DrawnDimension((x1, y1), (x2, y2), (x1, y1), 0 if horizontal else 90, value or size)


def test_dimensions_confirm_both_sides() -> None:
    measure = measure_room(ROOM, [_dim(0, 1, 4, 1), _dim(2, 0, 2, 3)])

    assert measure.as_dict() == {
        "width_m": 4,
        "length_m": 3,
        "width_source": "dimension",
        "length_source": "dimension",
        "confidence": CONFIRMED,
    }


def test_consecutive_dimensions_add_up() -> None:
    measure = measure_room(ROOM, [_dim(0, 1, 1.2, 1), _dim(1.2, 1, 4, 1)])

    assert measure.width.source == "dimension"
    assert measure.width.value == pytest.approx(4)


def test_partial_dimension_does_not_confirm_the_room() -> None:
    """A window in the wall is dimensioned too; it is not the width of the room."""
    measure = measure_room(ROOM, [_dim(1, 1, 2.4, 1)])

    assert (measure.width.value, measure.width.source) == (4, "geometry")
    assert measure.width.confidence < CONFIRMED


def test_wall_thickness_is_not_part_of_the_room() -> None:
    wide = Polygon([(-0.15, 0), (4, 0), (4, 3), (-0.15, 3)])
    measure = measure_room(wide, [_dim(-0.15, 1, 0, 1), _dim(0, 1, 4, 1)])

    assert measure.width.value == pytest.approx(4)


def test_plan_without_units_or_dimensions_is_less_certain() -> None:
    known = measure_room(ROOM, [], known_units=True).confidence
    unknown = measure_room(ROOM, [], known_units=False).confidence

    assert unknown < known < CONFIRMED


@pytest.mark.parametrize("degrees", [0, 30, -20])
def test_rotated_room(degrees: float) -> None:
    from shapely import affinity

    turned = affinity.rotate(ROOM, degrees, origin=(0, 0))
    a, b = (p for p in affinity.rotate(ROOM, degrees, origin=(0, 0)).exterior.coords[:2])
    measure = measure_room(turned, [DrawnDimension(a, b, a, degrees, 4.0)])

    sizes = sorted([measure.width.value, measure.length.value])
    assert sizes == pytest.approx([3, 4], abs=0.01)
    assert "dimension" in (measure.width.source, measure.length.source)


def test_doorway_recess_belongs_to_the_wall() -> None:
    room = Polygon(
        [(0, 0), (1, 0), (1, -0.15), (1.9, -0.15), (1.9, 0), (4, 0), (4, 3), (0, 3)],
    )
    door = Door(hinge=(1, -0.15), closed_end=(1.9, -0.15), leaf_end=(1, -1.05))

    assert trim_doorways(room, [door]).area == pytest.approx(12)
    # Without a door there, the niche is part of the room.
    assert trim_doorways(room, []).area == pytest.approx(room.area)


def _walls(dx: float, dy: float, *, extra: float = 0.0) -> list[LineEntity]:
    lines = []
    for i in range(6):
        x, y = dx + i * 1.7, dy + i * 0.9
        lines.append(LineEntity(start=(x, y), end=(x + 1 + i / 5 + extra, y)))
        lines.append(LineEntity(start=(x, y), end=(x, y + 2 + i / 7 + extra)))
    return lines


@pytest.mark.parametrize(("extra", "expected"), [(0.0, 1), (0.31, 0)])
def test_dimensions_move_from_another_copy_of_the_plan(extra: float, expected: int) -> None:
    """The dimensioned sheet is another copy; a different floor must not be used."""
    from app.services.dxf.parser import DimensionEntity

    corner = DimensionEntity(
        start=(50.0, 20.0),
        end=(60.0, 20.0),
        value=10.0,
        measurement_text="",
        position=(55, 20),
        def_point=(50, 28),
    )
    entities = DxfEntities(
        lines=_walls(0, 0) + _walls(50.03, 20.01, extra=extra), measured=[corner]
    )

    [dims] = dimensions_on_sheets(entities, [(-1, -1, 20, 12)])

    assert len(dims) == expected
    if dims:
        assert dims[0].start == pytest.approx((-0.03, -0.01), abs=0.005)


def _open_plan(tmp_path: Path, units: int = 6, k: float = 1.0) -> Path:
    """Kitchen and dining room divided by a wall stub, with dimensions."""
    doc = ezdxf.new(units=units, setup=True)
    msp = doc.modelspace()
    outline = [
        (0, 0), (4, 0), (4, 7), (0, 7),
        (0, 3.65), (0.6, 3.65), (0.6, 3.5), (0, 3.5),
    ]  # fmt: skip
    msp.add_lwpolyline([(x * k, y * k) for x, y in outline], close=True)
    # A frame and marks, so both copies of the plan are recognised as the same.
    for i in range(12):
        msp.add_line((i * k, 9 * k), (i * k, (10 + i / 9) * k))
    for text, y in (("COMEDOR", 1.5), ("COCINA", 5.5)):
        msp.add_text(text, height=0.2 * k).set_placement((2 * k, y * k))
    for y1, y2 in ((0, 3.5), (3.5, 3.65), (3.65, 7)):
        msp.add_linear_dim(
            base=(3 * k, 0), p1=(4 * k, y1 * k), p2=(4 * k, y2 * k), angle=90
        ).render()
    msp.add_linear_dim(base=(0, 1 * k), p1=(0, 9 * k), p2=(11 * k, 9 * k)).render()
    path = tmp_path / "open.dxf"
    doc.saveas(path)
    return path


def _by_name(path: Path) -> dict[str, Any]:
    return {room.name: room for room in read_rooms(collect_dxf_space_input(str(path)))}


@pytest.mark.parametrize(("units", "k"), [(6, 1.0), (4, 1000.0)])
def test_open_plan_is_split_where_the_dimensions_show_a_wall(tmp_path, units, k) -> None:
    rooms = _by_name(_open_plan(tmp_path, units, k))

    assert set(rooms) == {"Cocina", "Comedor"}
    assert rooms["Cocina"].measure.length.value == pytest.approx(3.35, abs=0.01)
    assert rooms["Comedor"].measure.length.value == pytest.approx(3.5, abs=0.01)
    assert rooms["Comedor"].measure.length.source == "dimension"


def test_open_space_without_a_wall_keeps_every_name(tmp_path) -> None:
    doc = ezdxf.new(units=6)
    msp = doc.modelspace()
    msp.add_lwpolyline([(0, 0), (4, 0), (4, 7), (0, 7)], close=True)
    msp.add_text("SALA", height=0.2).set_placement((2, 5))
    msp.add_text("COMEDOR", height=0.2).set_placement((2, 2))
    path = tmp_path / "one.dxf"
    doc.saveas(path)

    [name] = _by_name(path)
    assert name == "Sala / Comedor"


@pytest.mark.parametrize(("k", "expected"), [(1.0, 1.0), (100.0, 0.01), (1000.0, 0.001)])
def test_scale_from_doors_when_the_file_has_no_units(tmp_path, k, expected) -> None:
    doc = ezdxf.new(units=0)
    for i in range(3):
        doc.modelspace().add_arc((i * 3 * k, 0), 0.9 * k, 0, 90)
    path = tmp_path / "unitless.dxf"
    doc.saveas(path)

    assert detect_scale(DxfParser().parse(str(path))) == expected


def test_rooms_of_a_plan_know_their_floor(tmp_path) -> None:
    """Both floors have the same frame, so their rooms share an origin."""
    doc = ezdxf.new(units=6)
    msp = doc.modelspace()
    for level, x in ((1, 0), (2, 40)):
        msp.add_lwpolyline([(x, 0), (x + 20, 0), (x + 20, 9), (x, 9)], close=True)
        msp.add_lwpolyline([(x + 1, 0.9), (x + 5, 0.9), (x + 5, 5), (x + 1, 5)], close=True)
        msp.add_text(f"PL. ARQUITECTONICA NIVEL {level}", height=0.2).set_placement((x + 1, -0.5))
        msp.add_text("SALA", height=0.2).set_placement((x + 3, 3))
    path = tmp_path / "floors.dxf"
    doc.saveas(path)

    found = {
        room.location.level: round(room.polygon.bounds[0] - room.location.origin_x, 2)
        for room in read_rooms(collect_dxf_space_input(str(path)))
    }

    assert found == {1: 1, 2: 1}
