"""Architectural sheet selection: one floor plan per level, without other sheets."""

from __future__ import annotations

from app.services.dxf.architectural_sheets import (
    find_architectural_sheets,
    restrict_to_sheet,
    select_architectural_entities,
    touches_sheet_edge,
)
from app.services.dxf.parser import DxfEntities, LineEntity, TextEntity


def _rectangle(x0: float, y0: float, x1: float, y1: float) -> list[LineEntity]:
    corners = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    return [
        LineEntity(start=corners[i], end=corners[(i + 1) % 4])
        for i in range(4)
    ]


def _title(text: str, x: float, y: float) -> TextEntity:
    return TextEntity(content=text, position=(x, y), text_type="TEXT")


def _two_level_drawing() -> DxfEntities:
    """Two architectural sheets far apart, each with a room and a title."""
    entities = DxfEntities()
    # Level 1 sheet: 10 x 8 frame with a partition, title inside.
    entities.lines += _rectangle(0, 0, 10, 8) + [LineEntity(start=(5, 0), end=(5, 8))]
    entities.texts.append(_title("PL. ARQUITECTONICA NIVEL 1", 2, 7))
    entities.texts.append(_title("DORMITORIO", 2, 3))
    # Level 2 sheet: 10 x 8 frame, 20 m to the right, title inside.
    entities.lines += _rectangle(20, 0, 30, 8)
    entities.texts.append(_title("PL. ARQUITECTONICA NIVEL 2", 22, 7))
    entities.texts.append(_title("COCINA", 22, 3))
    # Non-architectural sheet far below, must never be selected.
    entities.lines += _rectangle(0, -40, 10, -32)
    entities.texts.append(_title("PL. DIMENCIONADO NIVEL 1", 2, -33))
    return entities


def test_finds_one_architectural_sheet_per_level() -> None:
    sheets = find_architectural_sheets(_two_level_drawing())

    assert [sheet.level for sheet in sheets] == [1, 2]
    assert sheets[0].bounds == (0, 0, 10, 8)
    assert sheets[1].bounds == (20, 0, 30, 8)


def test_restricted_entities_exclude_other_sheets() -> None:
    selected = select_architectural_entities(_two_level_drawing())

    assert len(selected) == 2
    level1_sheet, level1 = selected[0]
    assert level1_sheet.level == 1
    assert {text.content for text in level1.texts} == {
        "PL. ARQUITECTONICA NIVEL 1",
        "DORMITORIO",
    }
    assert len(level1.lines) == 5  # frame plus partition, nothing from level 2


def test_duplicate_title_of_same_level_is_ignored() -> None:
    entities = _two_level_drawing()
    entities.texts.append(_title("PL. ARQUITECTONICA NIVEL 1", 22, 2))

    sheets = find_architectural_sheets(entities)

    assert [sheet.level for sheet in sheets] == [1, 2]
    assert sheets[0].bounds == (0, 0, 10, 8)


def test_drawing_without_architectural_title_selects_nothing() -> None:
    entities = DxfEntities()
    entities.lines += _rectangle(0, 0, 10, 8)
    entities.texts.append(_title("PL. DIMENCIONADO NIVEL 1", 2, 7))

    assert select_architectural_entities(entities) == []


def test_restrict_keeps_only_anchor_points_inside_sheet() -> None:
    entities = _two_level_drawing()
    sheet = find_architectural_sheets(entities)[1]

    restricted = restrict_to_sheet(entities, sheet)

    assert len(restricted.lines) == 4  # only the level 2 frame
    assert all(line.start[0] >= 19.9 for line in restricted.lines)
    assert {text.content for text in restricted.texts} == {
        "PL. ARQUITECTONICA NIVEL 2",
        "COCINA",
    }


def test_margin_polygon_touching_sheet_edge_is_rejected() -> None:
    sheet = find_architectural_sheets(_two_level_drawing())[0]

    # A margin strip flush with the sheet's left edge is not a room.
    assert touches_sheet_edge((0.0, 0.0, 2.0, 8.0), sheet)
    # An interior room, clear of the frame, is kept.
    assert not touches_sheet_edge((2.0, 2.0, 4.0, 6.0), sheet)
