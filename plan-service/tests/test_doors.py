"""Doors drawn as a leaf plus its swing arc: detection, room closing and 3D openings."""

from __future__ import annotations

from pathlib import Path

import ezdxf
import pytest

from app.services.dxf.doors import close_doorways, find_doors
from app.services.dxf.model_3d import build_model
from app.services.dxf.parser import ArcEntity, DxfEntities, DxfParser, LineEntity
from app.services.dxf.space_detection import collect_dxf_space_input


def _line(start: tuple[float, float], end: tuple[float, float]) -> LineEntity:
    return LineEntity(start=start, end=end)


def _two_rooms_dxf(tmp_path: Path, *, mirrored: bool = False) -> Path:
    """Two rooms (12 m2 and 9 m2) joined by a 0.9 m doorway without a threshold line."""
    doc = ezdxf.new(units=6)
    msp = doc.modelspace()
    points = [(0, 0), (4, 0), (4, 1), None, (4, 1.9), (4, 3), (0, 3), (0, 0)]
    for a, b in zip(points, points[1:]):
        if a and b:
            msp.add_line(a, b)
    for a, b in [((4, 0), (7, 0)), ((7, 0), (7, 3)), ((7, 3), (4, 3))]:
        msp.add_line(a, b)
    door = doc.blocks.new("fggggg")  # real plans use meaningless block names
    door.add_line((0, 0), (0.9, 0))
    door.add_arc((0, 0), radius=0.9, start_angle=0, end_angle=90)
    # Unmirrored it swings into the right room, mirrored into the left one.
    msp.add_blockref("fggggg", (4, 1), dxfattribs={"xscale": -1 if mirrored else 1})
    # Open lines around the plan, so rooms do not touch the sheet edge.
    msp.add_lwpolyline([(-0.6, 3.6), (-0.6, -0.6), (7.6, -0.6)])
    msp.add_line((7.6, -0.6), (7.6, 3.6))
    msp.add_text("PL. ARQUITECTONICA NIVEL 1", height=0.2).set_placement((2, -0.5))
    path = tmp_path / "rooms.dxf"
    doc.saveas(path)
    return path


def test_door_is_a_leaf_with_its_swing_arc() -> None:
    entities = DxfEntities(
        arcs=[ArcEntity(center=(2, 1), radius=0.9, start_angle=0, end_angle=90)],
        lines=[_line((2, 1), (2, 1.9))],
    )

    [door] = find_doors(entities)

    assert door.hinge == pytest.approx((2, 1))
    assert door.closed_end == pytest.approx((2.9, 1))
    assert door.leaf_end == pytest.approx((2, 1.9))


def test_threshold_line_is_not_taken_as_the_leaf() -> None:
    """The leaf shares its style with the arc; the threshold is drawn in another one."""
    entities = DxfEntities(
        arcs=[ArcEntity(center=(2, 1), radius=0.9, start_angle=0, end_angle=90, color=5)],
        lines=[
            LineEntity(start=(2, 1), end=(2.9, 1), color=8),
            LineEntity(start=(2, 1), end=(2, 1.9), color=5),
        ],
    )

    [door] = find_doors(entities)

    assert door.closed_end == pytest.approx((2.9, 1))
    assert door.leaf_end == pytest.approx((2, 1.9))


def test_wall_next_to_the_open_leaf_is_kept() -> None:
    """A door that opens against a wall has the wall line a few centimeters from its leaf."""
    wall = LineEntity(start=(1.95, 1), end=(1.95, 1.95), color=7)
    leaf = LineEntity(start=(2, 1), end=(2, 1.9), color=1)
    entities = DxfEntities(
        arcs=[ArcEntity(center=(2, 1), radius=0.9, start_angle=0, end_angle=90, color=1)],
        lines=[wall, leaf],
    )

    shut = close_doorways(entities, find_doors(entities))

    assert shut.arcs == []
    assert wall in shut.lines
    assert leaf not in shut.lines
    assert len(shut.lines) == 2  # the wall and the line that closes the doorway


@pytest.mark.parametrize(
    ("arc", "lines"),
    [
        # No leaf: a rounded corner.
        ((0.9, 0, 90), []),
        # Equal lines at both ends: a quarter-circle table or counter.
        ((0.9, 0, 90), [((0, 0), (0.9, 0)), ((0, 0), (0, 0.9))]),
        # Too small and too large for a door.
        ((0.3, 0, 90), [((0, 0), (0, 0.3))]),
        ((2.0, 0, 90), [((0, 0), (0, 2.0))]),
        # Half circle.
        ((0.9, 0, 180), [((0, 0), (0.9, 0))]),
    ],
)
def test_other_arcs_are_not_doors(arc, lines) -> None:
    radius, start, end = arc
    entities = DxfEntities(
        arcs=[ArcEntity(center=(0, 0), radius=radius, start_angle=start, end_angle=end)],
        lines=[_line(a, b) for a, b in lines],
    )

    assert find_doors(entities) == []


@pytest.mark.parametrize("mirrored", [False, True])
def test_doorway_separates_rooms_and_swing_does_not_cut_the_floor(tmp_path, mirrored) -> None:
    result = collect_dxf_space_input(str(_two_rooms_dxf(tmp_path, mirrored=mirrored)))

    assert result.architectural_levels == [1]
    assert sorted(round(p.area, 1) for p in result.polygons) == [9.0, 12.0]


def test_model_opens_the_wall_at_the_door(tmp_path) -> None:
    doc_path = _two_rooms_dxf(tmp_path)
    doc = ezdxf.readfile(doc_path)
    doc.modelspace().add_line((4, 1), (4, 1.9), dxfattribs={"color": 8})  # threshold
    doc.saveas(doc_path)
    entities = DxfParser().parse(str(doc_path), expand_blocks=True)
    spaces = [
        {"name": "A", "space_type": "otro", "vertices": [{"x": x, "y": y} for x, y in room]}
        for room in ([(0, 0), (4, 0), (4, 3), (0, 3)], [(4, 0), (7, 0), (7, 3), (4, 3)])
    ]

    [level] = build_model(entities, spaces)["levels"]

    # Sheet origin is (-0.6, -0.6).
    [door] = level["doors"]
    assert door["hinge"] == pytest.approx([4.6, 1.6])
    assert door["closed_end"] == pytest.approx([4.6, 2.5])
    assert door["leaf_end"] == pytest.approx([5.5, 1.6])
    assert door["height"] == 2.1
    middle = [w for w in level["walls"] if w["x1"] == w["x2"] == 4.6]
    spans = sorted(tuple(sorted((w["y1"], w["y2"]))) for w in middle)
    assert spans == [pytest.approx((0.6, 1.6)), pytest.approx((2.5, 3.6))]
    # The open leaf is a door, not a wall.
    assert not [w for w in level["walls"] if w["y1"] == w["y2"] == 1.6]
