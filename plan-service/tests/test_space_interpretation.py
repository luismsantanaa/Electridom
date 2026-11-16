"""Room interpretation: unique names, no duplicate or overlapping rooms, labels used once."""

from __future__ import annotations

from shapely.geometry import Polygon

from app.services.dxf.parser import TextEntity
from app.services.dxf.space_interpretation import interpret_spaces, normalize_label, room_label_of


def _box(x0: float, y0: float, x1: float, y1: float) -> Polygon:
    return Polygon([(x0, y0), (x1, y0), (x1, y1), (x0, y1)])


def _text(content: str, x: float, y: float) -> TextEntity:
    return TextEntity(content=content, position=(x, y), text_type="TEXT")


def test_broken_encoding_and_accents_normalize_to_same_label() -> None:
    assert normalize_label("BA\ufffdO") == "BANO"
    assert room_label_of("BA?O") == ("Baño", "bano")
    assert room_label_of("Dormitorio 3") == ("Dormitorio", "dormitorio")
    assert room_label_of("PL. ARQUITECTONICA NIVEL 1") is None


def test_each_label_names_one_room_and_numbers_repeats() -> None:
    polygons = [_box(0, 0, 3, 3), _box(4, 0, 7, 3), _box(8, 0, 11, 3)]
    texts = [_text("DORMITORIO", 1, 1), _text("DORMITORIO", 5, 1)]

    rooms = interpret_spaces(polygons, texts, ["otro", "otro", "otro"])
    names = sorted(room.name for room in rooms)

    assert names == ["Dormitorio 1", "Dormitorio 2", "Espacio"]


def test_overlapping_container_is_dropped_and_small_room_kept() -> None:
    room = _box(0, 0, 3, 3)
    container = _box(-1, -1, 4, 4)  # encloses the room: a container, not a room
    texts = [_text("SALA", 1, 1)]

    rooms = interpret_spaces([room, container], texts, ["sala", "otro"])

    assert [room_name.index for room_name in rooms] == [0]
    assert rooms[0].name == "Sala"


def test_duplicate_polygon_is_removed() -> None:
    first = _box(0, 0, 3, 3)
    duplicate = _box(0.05, 0.05, 3.05, 3.05)

    rooms = interpret_spaces([first, duplicate], [], ["sala", "sala"])

    assert len(rooms) == 1


def test_label_outside_every_room_is_ignored() -> None:
    rooms = interpret_spaces([_box(0, 0, 3, 3)], [_text("COCINA", 50, 50)], ["otro"])

    assert rooms[0].name == "Espacio"
    assert rooms[0].from_label is False


def test_tiny_unlabelled_piece_is_not_a_room() -> None:
    rooms = interpret_spaces([_box(0, 0, 1, 1)], [], ["otro"])

    assert rooms == []


def test_title_block_is_dropped() -> None:
    rooms = interpret_spaces([_box(0, 0, 3, 3)], [], ["descartado"])

    assert rooms == []
