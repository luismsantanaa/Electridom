"""Furniture blocks: recognised by shape, used to name rooms and to draw the 3D model."""

from __future__ import annotations

import math
from pathlib import Path
from typing import Any

import ezdxf
import pytest

from app.services.dxf.furniture import find_furniture
from app.services.dxf.model_3d import build_model
from app.services.dxf.parser import DxfEntities, DxfParser
from app.services.dxf.space_detection import collect_dxf_space_input
from app.services.processing.orchestrator import ProcessingOrchestrator

# Block names are deliberately meaningless, as in real plans.
STOVE, TOILET, TUB, SINK, CAR, BED, SOFA, CHAIR = "aa", "bb", "cc", "dd", "ee", "ff", "gg", "hh"


def _rect(block: Any, x0: float, y0: float, x1: float, y1: float) -> None:
    corners = [(x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0)]
    for a, b in zip(corners, corners[1:]):
        block.add_line(a, b)


def _new_plan() -> Any:
    doc = ezdxf.new(units=6)
    stove = doc.blocks.new(STOVE)
    _rect(stove, 0, 0, 0.7, 0.65)
    for x in (0.2, 0.5):
        for y in (0.17, 0.48):
            stove.add_circle((x, y), 0.09)
            stove.add_circle((x, y), 0.07)
    toilet = doc.blocks.new(TOILET)
    _rect(toilet, 0, 0, 0.5, 0.2)
    toilet.add_arc((0.25, 0.48), radius=0.19, start_angle=0, end_angle=180)
    toilet.add_arc((0.25, 0.39), radius=0.19, start_angle=180, end_angle=360)
    tub = doc.blocks.new(TUB)
    _rect(tub, 0, 0, 1.6, 0.7)
    tub.add_circle((0.2, 0.35), 0.025)
    sink = doc.blocks.new(SINK)
    _rect(sink, 0, 0, 0.8, 0.5)
    sink.add_circle((0.3, 0.25), 0.03)
    car = doc.blocks.new(CAR)
    for inset in (0, 0.1, 0.2, 0.3, 0.4):
        _rect(car, inset, inset, 1.9 - inset, 4.2 - inset)
    _rect(doc.blocks.new(BED), 0, 0, 1.6, 2.0)
    _rect(doc.blocks.new(SOFA), 0, 0, 0.8, 1.8)
    chair = doc.blocks.new(CHAIR)  # rounded cushion: curved corners, but not a toilet
    _rect(chair, 0, 0, 0.6, 0.8)
    for x, y, start in ((0.05, 0.05, 180), (0.55, 0.05, 270), (0.55, 0.75, 0), (0.05, 0.75, 90)):
        chair.add_arc((x, y), radius=0.05, start_angle=start, end_angle=start + 90)
    return doc


def _as_sheet(msp: Any, width: float, depth: float) -> None:
    """Level title and open lines around the plan, so its blocks are expanded."""
    msp.add_text("PL. ARQUITECTONICA NIVEL 1", height=0.2).set_placement((1, -0.5))
    msp.add_lwpolyline([(-0.6, depth + 0.6), (-0.6, -0.6), (width + 0.6, -0.6)])
    msp.add_line((width + 0.6, -0.6), (width + 0.6, depth + 0.6))


def _parse(doc: Any, tmp_path: Path) -> DxfEntities:
    path = tmp_path / "plan.dxf"
    doc.saveas(path)
    return DxfParser().parse(str(path), expand_blocks=True)


@pytest.mark.parametrize(
    ("block", "kind"),
    [
        (STOVE, "stove"),
        (TOILET, "toilet"),
        (TUB, "tub"),
        (SINK, "sink"),
        (CAR, "car"),
        (BED, "bed"),
        (SOFA, "other"),
        (CHAIR, "other"),
    ],
)
@pytest.mark.parametrize("placement", [{}, {"rotation": 30}, {"xscale": -1}])
def test_furniture_is_recognised_by_shape(tmp_path, block, kind, placement) -> None:
    doc = _new_plan()
    doc.modelspace().add_blockref(block, (10, 10), dxfattribs=placement)

    [item] = find_furniture(_parse(doc, tmp_path))

    assert (item.kind, item.block) == (kind, block)


def test_rotated_furniture_keeps_its_own_size_and_angle(tmp_path) -> None:
    doc = _new_plan()
    doc.modelspace().add_blockref(TUB, (10, 10), dxfattribs={"rotation": 30})

    [tub] = find_furniture(_parse(doc, tmp_path))

    a, b, c, _ = tub.corners
    assert sorted((math.dist(a, b), math.dist(b, c))) == pytest.approx([0.7, 1.6], abs=0.01)
    angle = math.degrees(math.atan2(b[1] - a[1], b[0] - a[0])) % 90
    assert angle == pytest.approx(30, abs=0.1)


def test_furniture_inside_a_sheet_block_is_found(tmp_path) -> None:
    """Whole floors are often one block: its furniture is nested."""
    doc = _new_plan()
    floor = doc.blocks.new("floor")
    _rect(floor, 0, 0, 12, 9)
    floor.add_blockref(STOVE, (1, 1))
    floor.add_blockref(TOILET, (8, 1))
    doc.modelspace().add_blockref("floor", (100, 50))

    kinds = sorted(item.kind for item in find_furniture(_parse(doc, tmp_path)))

    assert kinds == ["stove", "toilet"]


def test_doors_are_not_furniture(tmp_path) -> None:
    doc = _new_plan()
    door = doc.blocks.new("door")
    door.add_line((0, 0), (0.9, 0))
    door.add_arc((0, 0), radius=0.9, start_angle=0, end_angle=90)
    doc.modelspace().add_blockref("door", (0, 0))

    assert find_furniture(_parse(doc, tmp_path)) == []


def _process(doc: Any, tmp_path: Path) -> list[tuple[str, str, str]]:
    path = tmp_path / "plan.dxf"
    doc.saveas(path)
    spaces = ProcessingOrchestrator().process_dxf(str(path))["spaces"]
    return sorted((s["space_type"], s["classification_method"], s["name"]) for s in spaces)


@pytest.mark.parametrize(
    ("blocks", "space_type", "name"),
    [
        ([TOILET], "bano", "Baño"),
        ([STOVE], "cocina", "Cocina"),
        ([CAR], "garaje", "Garaje"),
    ],
)
def test_unlabelled_room_is_named_by_its_furniture(tmp_path, blocks, space_type, name) -> None:
    doc = _new_plan()
    _rect(doc.modelspace(), 0, 0, 5, 6)
    for i, block in enumerate(blocks):
        doc.modelspace().add_blockref(block, (1 + i, 1))

    assert _process(doc, tmp_path) == [(space_type, "furniture", name)]


def test_label_wins_over_furniture(tmp_path) -> None:
    doc = _new_plan()
    _rect(doc.modelspace(), 0, 0, 5, 6)
    doc.modelspace().add_blockref(STOVE, (1, 1))
    doc.modelspace().add_text("SALA", height=0.2).set_placement((3, 3))

    assert _process(doc, tmp_path) == [("sala", "text_match", "SALA")]


def test_contradictory_furniture_does_not_name_the_room(tmp_path) -> None:
    doc = _new_plan()
    _rect(doc.modelspace(), 0, 0, 5, 6)
    doc.modelspace().add_blockref(STOVE, (1, 1))
    doc.modelspace().add_blockref(TOILET, (3, 3))

    assert _process(doc, tmp_path) == [("otro", "fallback", "Espacio")]


@pytest.mark.parametrize("label", ["DORMITORIO", "COMEDOR"])
def test_bed_counts_only_when_a_labelled_bedroom_has_the_same_block(tmp_path, label) -> None:
    """A bed has the size of a dining set, so size alone never names a bedroom."""
    doc = _new_plan()
    msp = doc.modelspace()
    _rect(msp, 0, 0, 5, 6)
    _rect(msp, 6, 0, 11, 6)
    msp.add_blockref(BED, (1, 1))
    msp.add_blockref(BED, (7, 1))
    msp.add_text(label, height=0.2).set_placement((3.5, 4))

    types = [space_type for space_type, _, _ in _process(doc, tmp_path)]

    expected = ["dormitorio", "dormitorio"] if label == "DORMITORIO" else ["comedor", "otro"]
    assert types == expected


def test_tub_against_the_wall_belongs_to_the_bathroom(tmp_path) -> None:
    doc = _new_plan()
    _rect(doc.modelspace(), 0, 0, 1.6, 3)
    doc.modelspace().add_blockref(TUB, (0, 0))
    _as_sheet(doc.modelspace(), 1.6, 3)
    path = tmp_path / "plan.dxf"
    doc.saveas(path)

    assert [round(p.area, 2) for p in collect_dxf_space_input(str(path)).polygons] == [4.8]


def test_counter_with_sink_is_part_of_the_kitchen(tmp_path) -> None:
    doc = _new_plan()
    msp = doc.modelspace()
    _rect(msp, 0, 0, 4, 5)
    msp.add_line((0, 0.6), (4, 0.6))  # counter edge
    msp.add_blockref(SINK, (1, 0.05))
    _rect(msp, 4, 0, 8, 5)  # next room, shares a wall
    _as_sheet(msp, 8, 5)
    path = tmp_path / "plan.dxf"
    doc.saveas(path)

    areas = sorted(round(p.area, 2) for p in collect_dxf_space_input(str(path)).polygons)

    assert areas == [20.0, 20.0]


def test_model_has_the_furniture_of_each_room(tmp_path) -> None:
    doc = _new_plan()
    msp = doc.modelspace()
    _rect(msp, 0, 0, 5, 6)
    msp.add_blockref(STOVE, (1, 1))
    msp.add_blockref(SOFA, (3, 1))
    msp.add_blockref(SOFA, (4.6, 3))  # crosses the wall: a window or a symbol, not furniture
    msp.add_text("PL. ARQUITECTONICA NIVEL 1", height=0.2).set_placement((1, -0.3))
    msp.add_line((-0.5, -0.5), (5.5, -0.5))
    entities = _parse(doc, tmp_path)
    room = [{"x": x, "y": y} for x, y in [(0, 0), (5, 0), (5, 6), (0, 6)]]

    [level] = build_model(entities, [{"name": "A", "space_type": "otro", "vertices": room}])[
        "levels"
    ]

    assert sorted((f["kind"], f["height"]) for f in level["furniture"]) == [
        ("other", 0.75),
        ("stove", 0.9),
    ]
    stove = next(f for f in level["furniture"] if f["kind"] == "stove")
    # Sheet origin is (-0.5, -0.5).
    corners = sorted((round(x, 2), round(y, 2)) for x, y in stove["corners"])
    assert corners == [(1.5, 1.5), (1.5, 2.15), (2.2, 1.5), (2.2, 2.15)]
