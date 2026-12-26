"""Tests for the written dimensions of plan photos and the model built from them."""

from __future__ import annotations

import json
from collections.abc import Iterator
from unittest.mock import MagicMock, patch

import cv2
import httpx
import numpy as np
import pytest

from app.services.ai import vision_client
from app.services.ai.vision_client import VisionClient, VisionUnavailableError
from app.services.photo import dimension_reading
from app.services.photo.dimension_reading import read_numbers
from app.services.photo.dimensions import (
    MarkFinder,
    Scale,
    WrittenNumber,
    check_dimensions,
    find_numbers,
    find_scale,
    fit_ruler,
)
from app.services.photo.model_3d import build_photo_model, read_building
from app.services.photo.reading import DimensionSheet, read_photo
from app.services.photo.rooms import WallBar
from tests.conftest import make_plan, make_space, scalar_result
from tests.test_photo import SCALE, _photo, _px, _settings, _sheet, silent_ocr  # noqa: F401

LEFT, TOP = 300, 200
EVEN = Scale(SCALE, SCALE)


def _dimension(
    sheet: np.ndarray, axis: str, start: float, end: float, away: float
) -> WrittenNumber:
    """Draw a dimension line with a tick at both ends and return where its number goes."""
    if axis == "horizontal":
        a, b, y = LEFT + _px(start), LEFT + _px(end), TOP + _px(away)
        cv2.line(sheet, (a, y), (b, y), (60, 60, 60), 1)
        for x in (a, b):
            cv2.line(sheet, (x, y - 6), (x, y + 6), (60, 60, 60), 1)
        return WrittenNumber("horizontal", (a + b) / 2, y, 5.0)
    a, b, x = TOP + _px(start), TOP + _px(end), LEFT + _px(away)
    cv2.line(sheet, (x, a), (x, b), (60, 60, 60), 1)
    for y in (a, b):
        cv2.line(sheet, (x - 6, y), (x + 6, y), (60, 60, 60), 1)
    return WrittenNumber("vertical", x, (a + b) / 2, 5.0)


@pytest.fixture
def drawn() -> tuple[np.ndarray, list[tuple[WrittenNumber, float]]]:
    sheet = _sheet()
    spans = [
        ("horizontal", 0, 5, -1.0),
        ("horizontal", 5.15, 8.15, -1.0),
        ("horizontal", 0, 8.15, -1.6),
        ("horizontal", 0, 5, 5.0),
        ("vertical", 0, 4, -1.0),
        ("vertical", 0, 1.5, 9.0),
        ("vertical", 2.4, 4, 9.0),
        ("vertical", 0, 4, 9.8),
    ]
    return sheet, [(_dimension(sheet, *span), round(span[2] - span[1], 2)) for span in spans]


def test_scale_comes_from_the_dimensions_even_with_wrong_readings(drawn):
    sheet, readings = drawn
    finder = MarkFinder(sheet)
    scale = find_scale(readings, finder)
    assert scale and scale.usual == pytest.approx(SCALE, rel=0.01)

    # A 5 read as a 6, and a 4 as a 9
    wrong = [(n, {5.0: 6.0}.get(v, v) if i == 0 else v) for i, (n, v) in enumerate(readings)]
    wrong[4] = (wrong[4][0], 9.0)
    scale = find_scale(wrong, finder)
    assert scale and scale.usual == pytest.approx(SCALE, rel=0.01)

    checked = check_dimensions(wrong, EVEN, finder)
    assert [c.ends is not None for c in checked] == [
        False,
        True,
        True,
        True,
        False,
        True,
        True,
        True,
    ]


def test_too_few_dimensions_give_no_scale(drawn):
    sheet, readings = drawn
    assert find_scale(readings[:3], MarkFinder(sheet)) is None


def test_ruler_follows_the_dimensions_and_not_the_picture(drawn):
    """The paper was stretched: the picture says 5 m where the plan says 5.10."""
    sheet, readings = drawn
    stretched = [(n, round(v * 1.02, 2)) for n, v in readings]
    checked = check_dimensions(stretched, Scale(SCALE * 1.02, SCALE * 1.02), MarkFinder(sheet))
    ruler, kept = fit_ruler(checked, "horizontal", SCALE)
    assert ruler.measure(LEFT + _px(5)) - ruler.measure(LEFT) == pytest.approx(5.1, abs=0.01)
    assert all(c.ends for c in kept if c.number.axis == "horizontal")


def test_dimension_that_breaks_its_chain_is_not_used(drawn):
    sheet, readings = drawn
    checked = check_dimensions(readings, EVEN, MarkFinder(sheet))
    # It ends on two marks, but 5.00 + 0.15 + 3.00 cannot be 8.30
    index = 2
    bad = type(checked[index])(checked[index].number, 8.3, checked[index].ends)
    checked[index] = bad
    ruler, kept = fit_ruler(checked, "horizontal", SCALE)
    assert kept[index].ends is None
    assert ruler.measure(LEFT + _px(5)) - ruler.measure(LEFT) == pytest.approx(5, abs=0.02)


def test_ruler_without_dimensions_measures_the_picture():
    ruler, _ = fit_ruler([], "vertical", 0.05)
    assert ruler.measure(100) == pytest.approx(5)
    assert not ruler.knows(100)


def test_find_numbers_in_both_directions():
    sheet = np.full((900, 1200, 3), 255, np.uint8)
    cv2.putText(sheet, "3.41", (400, 300), cv2.FONT_HERSHEY_SIMPLEX, 0.3, (30, 30, 30), 1)
    word = np.full((30, 60, 3), 255, np.uint8)
    cv2.putText(word, "2.05", (15, 20), cv2.FONT_HERSHEY_SIMPLEX, 0.3, (30, 30, 30), 1)
    sheet[500:560, 700:730] = np.rot90(word)
    cv2.putText(sheet, "9.99", (1100, 850), cv2.FONT_HERSHEY_SIMPLEX, 0.3, (30, 30, 30), 1)

    numbers = find_numbers(sheet, [(300, 200, 800, 600)], reach=20)

    assert {n.axis for n in numbers if abs(n.x - 411) < 6 and abs(n.y - 297) < 6} >= {"horizontal"}
    assert {n.axis for n in numbers if abs(n.x - 716) < 6 and abs(n.y - 531) < 8} >= {"vertical"}
    assert not any(n.x > 900 for n in numbers)


# --- vision model ---------------------------------------------------------------------------


class FakeRedis:
    def __init__(self) -> None:
        self.data: dict[str, object] = {}

    def get(self, key: str) -> object:
        return self.data.get(key)

    def set(self, key: str, value: object, ex: int = 0) -> None:
        self.data[key] = value

    def incrbyfloat(self, key: str, value: float) -> None:
        self.data[key] = float(self.data.get(key, 0)) + value  # type: ignore[arg-type]

    def expire(self, key: str, seconds: int) -> None:
        pass


@pytest.fixture
def model(monkeypatch) -> Iterator[MagicMock]:
    """The service answers what the test says; nothing leaves the machine."""
    monkeypatch.setattr(vision_client.settings, "openai_api_key", "test-key")
    monkeypatch.setattr(vision_client.settings, "vision_enabled", True)
    monkeypatch.setattr(vision_client.settings, "vision_model", "gpt-6-luna")
    store = FakeRedis()
    with (
        patch.object(vision_client.redis.Redis, "from_url", return_value=store),
        patch.object(vision_client.httpx, "post") as post,
    ):
        post.store = store
        yield post


def _answer(content: object, status: str = "completed", code: int = 200) -> httpx.Response:
    text = content if isinstance(content, str) else json.dumps(content)
    return httpx.Response(
        code,
        request=httpx.Request("POST", "https://example.test"),
        json={
            "status": status,
            "output": [{"type": "message", "content": [{"type": "output_text", "text": text}]}],
            "usage": {"input_tokens": 1_000_000, "output_tokens": 100_000},
        },
    )


def test_vision_answer_is_charged_and_cached(model):
    model.return_value = _answer({"cells": []})
    client = VisionClient()
    assert client.read(b"png", "read", {}, "1") == {"cells": []}
    assert client.usage.cost_usd == pytest.approx(0.15)

    assert client.read(b"png", "read", {}, "1") == {"cells": []}
    assert model.call_count == 1
    assert client.usage.cached == 1
    # Another version of the instructions is another question
    client.read(b"png", "read", {}, "2")
    assert model.call_count == 2


@pytest.mark.parametrize(
    "response",
    [
        _answer("{ cut", "completed"),
        _answer({"cells": []}, "incomplete"),
        _answer("I cannot help"),
        _answer({}, code=500),
        httpx.ReadTimeout("slow"),
    ],
)
def test_vision_failures_are_not_errors(model, response):
    model.side_effect = [response]
    client = VisionClient()
    assert client.read(b"png", "read", {}, "1") is None
    assert client.usage.failed == 1


@pytest.mark.parametrize(
    ("name", "value", "reason"),
    [
        ("vision_enabled", False, "disabled"),
        ("openai_api_key", None, "no_key"),
        ("vision_daily_budget_usd", 0.0, "daily_limit"),
    ],
)
def test_vision_is_not_used_when_it_should_not(model, monkeypatch, name, value, reason):
    monkeypatch.setattr(vision_client.settings, name, value)
    with pytest.raises(VisionUnavailableError, match=reason):
        VisionClient()
    model.assert_not_called()


def test_plan_budget_stops_the_reading(model, monkeypatch):
    monkeypatch.setattr(vision_client.settings, "vision_plan_budget_usd", 0.1)
    model.return_value = _answer({"cells": []})
    client = VisionClient()
    client.read(b"first", "read", {}, "1")
    with pytest.raises(VisionUnavailableError, match="plan_limit"):
        client.read(b"second", "read", {}, "1")


def test_read_numbers_keeps_only_legible_values(model):
    numbers = [WrittenNumber("horizontal", 100 + 60 * i, 100, 9.0) for i in range(4)]
    cells = [
        {"id": 1, "text": "3.41", "value_m": 3.41, "legible": True},
        {"id": 2, "text": "8.05", "value_m": 8.05, "legible": False},
        {"id": 3, "text": "341", "value_m": 341, "legible": True},
        {"id": 9, "text": "1.00", "value_m": 1.0, "legible": True},
    ]
    model.return_value = _answer({"cells": cells})
    values, report = read_numbers(np.full((400, 600, 3), 255, np.uint8), numbers)
    assert values == [3.41, None, None, None]
    assert report["status"] == "done"
    assert report["cost_usd"] > 0


def test_small_digits_are_not_sent(model):
    numbers = [WrittenNumber("horizontal", 100, 100, 4.7)]
    values, report = read_numbers(np.full((400, 600, 3), 255, np.uint8), numbers)
    assert values == [None]
    assert report["status"] == "too_small"
    model.assert_not_called()


# --- the whole reading ----------------------------------------------------------------------


def _typed(readings: list[tuple[WrittenNumber, float]], image: np.ndarray) -> list[dict]:
    """The values as the user types them, on the corrected picture."""
    from tests.test_photo import FRAME

    height, width = image.shape[:2]
    to_x, to_y = width / (FRAME[2] - FRAME[0]), height / (FRAME[3] - FRAME[1])
    return [
        {
            "axis": n.axis,
            "x": (n.x - FRAME[0]) * to_x,
            "y": (n.y - FRAME[1]) * to_y,
            "value_m": value,
        }
        for n, value in readings
    ]


def test_photo_is_measured_by_its_dimensions_without_a_mark(drawn, silent_ocr):  # noqa: F811
    from app.services.photo.correction import correct

    sheet, readings = drawn
    photo = correct(_photo(sheet))
    settings = _settings(reference=None, dimensions=_typed(readings, photo.image))

    result = read_photo(
        photo, settings, silent_ocr, dimensions=DimensionSheet(photo.image, is_second=False)
    )

    assert result["scale_source"] == "dimensions"
    large = max(result["spaces"], key=lambda s: s["area_m2"])
    assert large["measurements"]["width_m"] == pytest.approx(5, abs=0.03)
    assert large["measurements"]["width_source"] == "dimension"
    assert large["area_m2"] == pytest.approx(20, rel=0.03)
    checked = [n for n in result["dimensions"]["numbers"] if n["status"] == "checked"]
    assert len(checked) >= 6
    assert {n["source"] for n in checked} == {"user"}


def test_nothing_is_sent_without_permission(model, silent_ocr):  # noqa: F811
    from app.services.photo.correction import correct

    photo = correct(_photo(_sheet()))
    with patch.object(dimension_reading, "MIN_DIGIT_PX", 0):
        result = read_photo(
            photo, _settings(), silent_ocr, dimensions=DimensionSheet(photo.image, False)
        )
    model.assert_not_called()
    assert result["dimensions"]["status"] == "not_asked"
    assert result["scale_source"] == "reference"


def test_photo_without_any_scale_waits(silent_ocr):  # noqa: F811
    from app.services.photo.correction import correct

    photo = correct(_photo(_sheet()))
    result = read_photo(
        photo, _settings(reference=None), silent_ocr, dimensions=DimensionSheet(photo.image, False)
    )
    assert result["scale"] is None
    assert result["spaces"] == []
    assert "numbers" in result["dimensions"]


# --- 3D model -------------------------------------------------------------------------------

AREA = (100.0, 100.0, 300.0, 200.0)


def _bars(dx: float = 0, dy: float = 0) -> list[WallBar]:
    """An asymmetric house of 8 x 4 m at 5 cm per pixel, with a door in its top wall."""
    boxes = [
        (120, 110, 180, 113),
        (198, 110, 280, 113),
        (120, 187, 280, 190),
        (120, 110, 123, 190),
        (277, 110, 280, 190),
        (160, 110, 163, 190),
    ]
    return [WallBar(a + dx, b + dy, c + dx, d + dy) for a, b, c, d in boxes]


def test_building_points_up_and_has_a_doorway():
    level = read_building([(AREA, _bars())], 0.05)["levels"][0]
    top = max(level["walls"], key=lambda w: w["y1"] + w["y2"])
    # The top of the picture is the back of the house, 4.4 m from the bottom of the area
    assert top["y1"] == pytest.approx((200 - 111.5) * 0.05, abs=0.01)
    assert top["thickness"] == pytest.approx(0.15)
    door = next(d for d in level["doors"] if d["hinge"][1] == d["closed_end"][1])
    assert door["closed_end"][0] - door["hinge"][0] == pytest.approx(0.9)
    assert door["assumed"] is True


def test_floors_stand_on_the_same_walls():
    """The user enclosed the second floor half a meter further to the left and up."""
    building = read_building([(AREA, _bars()), (AREA, _bars(10, 6))], 0.05)
    assert building["levels"][1]["offset"] == pytest.approx([-0.5, 0.3], abs=0.06)

    space = {
        "name": "Garaje",
        "space_type": "garage",
        "vertices": [{"x": 6.5, "y": 6}, {"x": 8, "y": 6}, {"x": 8, "y": 9}],
        "location": {"level": 2, "origin_x": 5.0, "origin_y": 5.0},
    }
    model = build_photo_model(building, [space])
    first, second = model["levels"]
    for low, high in zip(first["walls"], second["walls"], strict=True):
        assert low["x1"] == pytest.approx(high["x1"], abs=0.06)
        assert low["y1"] == pytest.approx(high["y1"], abs=0.06)
    assert first["spaces"] == []
    # The viewer knows this type by its Spanish name
    assert second["spaces"][0]["space_type"] == "garaje"
    assert second["elevation"] > first["elevation"]


def test_model_endpoint_for_photos(client, override_deps, mock_db):
    plan = make_plan(file_type="jpeg", status="completed")
    address = f"/api/drawings/{plan.id}/model3d"
    mock_db.execute.return_value = scalar_result(plan)
    assert client.get(address).status_code == 400

    plan.processing_result = {"building": read_building([(AREA, _bars())], 0.05)}
    space = make_space(name="Sala")
    space.location = {"level": 1, "origin_x": 0, "origin_y": 0}
    space.vertices = [{"x": 1, "y": 1}, {"x": 2, "y": 1}, {"x": 2, "y": 2}]
    rooms = MagicMock()
    rooms.scalars.return_value.all.return_value = [space]
    mock_db.execute.side_effect = [scalar_result(plan), rooms]
    model = client.get(address).json()
    assert [s["name"] for s in model["levels"][0]["spaces"]] == ["Sala"]
