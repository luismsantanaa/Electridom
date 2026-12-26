"""Tests for the assisted reading of plan photos."""

from __future__ import annotations

import uuid
from unittest.mock import MagicMock, patch

import cv2
import numpy as np
import pytest

from app.schemas.photo import PhotoSettings
from app.services.pdf.ocr_engine import OcrEngine, OcrWord
from app.services.photo.correction import correct, decode, is_photo
from app.services.photo.labels import closest, find_sheet_kind
from app.services.photo.reading import PictureFrame, ReviewedSpace, keep_reviewed, read_photo
from app.tasks.process_pdf import process_pdf_task
from tests.conftest import make_plan, make_space, scalar_result
from tests.test_process_pdf import _mock_session

# The sheet is drawn at 3 cm per pixel, inside a frame, on a larger table.
SCALE = 0.03
FRAME = (60, 50, 1140, 840)


def _px(meters: float) -> int:
    return round(meters / SCALE)


def _sheet() -> np.ndarray:
    """Two rooms of 5 x 4 m and 3 x 4 m joined by a door."""
    sheet = np.full((900, 1200, 3), 255, np.uint8)
    cv2.rectangle(sheet, FRAME[:2], FRAME[2:], (40, 40, 200), 3)
    x, y = 300, 200
    wall = _px(0.15)

    def room(left: float, top: float, width: float, height: float) -> None:
        corner = x + _px(left), y + _px(top)
        opposite = corner[0] + _px(width), corner[1] + _px(height)
        cv2.rectangle(sheet, corner, opposite, (120, 150, 120), 2)

    room(-0.15, -0.15, 8.45, 4.3)
    room(0, 0, 5, 4)
    room(5.15, 0, 3, 4)
    # Door of 0.90 m between both rooms
    door = y + _px(1.5)
    cv2.rectangle(
        sheet, (x + _px(5) - 2, door), (x + _px(5) + wall + 2, door + _px(0.9)), (255,) * 3, -1
    )
    for side in (door, door + _px(0.9)):
        cv2.line(sheet, (x + _px(5), side), (x + _px(5) + wall, side), (120, 150, 120), 2)
    # A stamp away from the plan
    cv2.circle(sheet, (900, 700), 80, (120, 20, 20), 4)
    return sheet


def _furnished() -> np.ndarray:
    """The same floor with furniture whose lines reach the walls."""
    sheet = _sheet()
    x, y = 300, 200
    for left, top, width, height in ((0, 1.2, 1.5, 1.6), (2.0, 0, 1.4, 1.5), (6.2, 2.4, 1.9, 1.6)):
        corner = x + _px(left), y + _px(top)
        cv2.rectangle(
            sheet, corner, (corner[0] + _px(width), corner[1] + _px(height)), (30, 30, 30), 2
        )
        cv2.line(sheet, (corner[0], y), (corner[0], y + _px(4)), (30, 30, 30), 1)
    return sheet


def _dimensioned() -> np.ndarray:
    """The same floor with dimension lines across the rooms and many numbers."""
    sheet = _sheet()
    x, y = 300, 200
    cv2.line(sheet, (x, y + _px(3.4)), (x + _px(8), y + _px(3.4)), (60, 60, 60), 1)
    cv2.line(sheet, (x + _px(4.4), y), (x + _px(4.4), y + _px(4)), (60, 60, 60), 1)
    for row in range(10):
        for column in range(12):
            place = (90 + column * 45, 420 + row * 38)
            cv2.putText(sheet, "3.41", place, cv2.FONT_HERSHEY_SIMPLEX, 0.3, (40, 40, 40), 1)
    return sheet


def _photo(sheet: np.ndarray) -> bytes:
    """The sheet seen from an angle, with less light on one side."""
    height, width = sheet.shape[:2]
    corners = np.array([[0, 0], [width, 0], [width, height], [0, height]], np.float32)
    seen = np.array([[45, 20], [width - 50, 0], [width - 5, height], [0, height - 15]], np.float32)
    matrix = cv2.getPerspectiveTransform(corners, seen)
    image = cv2.warpPerspective(sheet, matrix, (width, height), borderValue=(20, 20, 20))
    light = np.linspace(0.45, 0.75, width)[None, :, None]
    ok, data = cv2.imencode(".jpg", (image * light).astype(np.uint8))
    assert ok
    return data.tobytes()


def _mark(x: float, y: float) -> dict[str, float]:
    """A point of the plan, in meters, as a pixel of the corrected picture."""
    height, width = correct(_photo(_sheet())).image.shape[:2]
    drawn_x, drawn_y = 300 + x / SCALE - FRAME[0], 200 + y / SCALE - FRAME[1]
    return {
        "x": drawn_x * width / (FRAME[2] - FRAME[0]),
        "y": drawn_y * height / (FRAME[3] - FRAME[1]),
    }


def _settings(**extra: object) -> PhotoSettings:
    top_left, bottom_right = _mark(-1, -1), _mark(9, 5)
    area = {
        "left": top_left["x"],
        "top": top_left["y"],
        "right": bottom_right["x"],
        "bottom": bottom_right["y"],
    }
    reference = {"start": _mark(0, 0), "end": _mark(5, 0), "meters": 5}
    return PhotoSettings.model_validate({"reference": reference, "areas": [area], **extra})


@pytest.fixture
def silent_ocr() -> MagicMock:
    ocr = MagicMock(spec=OcrEngine)
    ocr.is_available = True
    ocr.extract_words.return_value = []
    return ocr


def test_correct_photo_whitens_and_squares_the_sheet():
    data = _photo(_sheet())
    assert is_photo(decode(data))

    photo = correct(data)

    assert photo.is_photo
    assert np.median(photo.image) > 245
    height, width = photo.image.shape[:2]
    drawn = (FRAME[2] - FRAME[0]) / (FRAME[3] - FRAME[1])
    assert width / height == pytest.approx(drawn, rel=0.03)


def test_tall_photo_is_turned_and_exported_drawing_is_not():
    tall = np.rot90(_sheet(), -1)
    assert correct(_photo(np.ascontiguousarray(tall))).quarter_turns == 3

    ok, png = cv2.imencode(".png", tall)
    assert ok
    drawing = correct(png.tobytes())
    assert not drawing.is_photo
    assert drawing.quarter_turns == 0
    assert np.array_equal(drawing.image, tall)


def test_read_photo_measures_rooms_from_the_reference(silent_ocr):
    result = read_photo(correct(_photo(_sheet())), _settings(), silent_ocr)

    large, small = sorted(result["spaces"], key=lambda s: -s["area_m2"])
    assert large["area_m2"] == pytest.approx(20, rel=0.06)
    assert small["area_m2"] == pytest.approx(12, rel=0.06)
    assert large["measurements"]["width_m"] == pytest.approx(5, abs=0.15)
    assert large["measurements"]["length_m"] == pytest.approx(4, abs=0.15)
    # Without a label the size does not name the room
    assert {s["name"] for s in result["spaces"]} == {"Espacio 1", "Espacio 2"}
    assert {s["space_type"] for s in result["spaces"]} == {"otro"}
    assert large["location"]["level"] == 1


def test_read_photo_uses_the_labels(silent_ocr):
    settings = _settings()
    # Position inside the marked area
    silent_ocr.extract_words.return_value = [OcrWord("COCINA", 90, _px(3), _px(3), 0, 0, 10, 5)]
    result = read_photo(correct(_photo(_sheet())), settings, silent_ocr)
    kitchen = max(result["spaces"], key=lambda s: s["area_m2"])
    assert (kitchen["name"], kitchen["space_type"]) == ("Cocina", "cocina")


def test_divider_splits_a_room(silent_ocr):
    divider = {"start": _mark(2.5, 0), "end": _mark(2.5, 4)}
    result = read_photo(correct(_photo(_sheet())), _settings(dividers=[divider]), silent_ocr)
    areas = sorted(s["area_m2"] for s in result["spaces"])
    assert areas == pytest.approx([10, 10, 12], rel=0.08)


def test_keep_reviewed_when_the_reference_changes():
    square = [{"x": x, "y": y} for x, y in ((1.0, 1.0), (5.0, 1.0), (5.0, 5.0), (1.0, 5.0))]
    bigger = [{"x": v["x"] * 2, "y": v["y"] * 2} for v in square]
    far = [{"x": v["x"] + 90, "y": v["y"]} for v in bigger]
    spaces = [
        {"name": "Espacio 1", "space_type": "otro", "vertices": bigger},
        {"name": "Espacio 2", "space_type": "otro", "vertices": far},
    ]
    before, now = PictureFrame(0.01, 0, 9999, 999), PictureFrame(0.02, 0, 9999, 999)
    keep_reviewed(spaces, now, [ReviewedSpace("Sala", "otro", True, square)], before)
    assert [s["name"] for s in spaces] == ["Sala", "Espacio 2"]
    assert spaces[0]["is_verified"] is True


@pytest.mark.parametrize("turns", [1, 2, 3])
def test_keep_reviewed_when_the_picture_is_turned(turns):
    # The room, as its corner pixels on a picture of 40 x 20
    picture = np.zeros((20, 40), np.uint8)
    picture[2:8, 5:20] = 1
    rows, columns = np.nonzero(np.rot90(picture, -turns))
    left, top, right, bottom = columns.min(), rows.min(), columns.max() + 1, rows.max() + 1

    def box(x1: float, y1: float, x2: float, y2: float) -> list[dict[str, float]]:
        corners = ((x1, y1), (x2, y1), (x2, y2), (x1, y2))
        return [{"x": float(x), "y": float(y)} for x, y in corners]

    spaces = [
        {"name": "Espacio 1", "space_type": "otro", "vertices": box(left, top, right, bottom)}
    ]
    reviewed = [ReviewedSpace("Sala", "otro", False, box(5, 2, 20, 8))]
    height, width = np.rot90(picture, -turns).shape
    before, now = PictureFrame(1, 3, 40, 20), PictureFrame(1, (3 + turns) % 4, width, height)
    keep_reviewed(spaces, now, reviewed, before)
    assert spaces[0]["name"] == "Sala"


@pytest.mark.parametrize(
    "marks",
    [
        {"reference": {"start": {"x": 1, "y": 1}, "end": {"x": 1, "y": 1}, "meters": 5}},
        {"reference": {"start": {"x": 1, "y": 1}, "end": {"x": 9, "y": 1}, "meters": 0}},
        {"areas": [{"left": 5, "top": 0, "right": 5, "bottom": 9}]},
        {"quarter_turns": 4},
    ],
)
def test_photo_endpoint_rejects_bad_marks(client, override_deps, marks):
    assert client.put(f"/api/plans/{uuid.uuid4()}/photo", json=marks).status_code == 422


def test_photo_endpoint_saves_marks_and_reads_again(
    client, override_deps, mock_db, patch_process_tasks
):
    plan = make_plan(file_type="jpeg", status="completed")
    plan.processing_result = {"metadata": {"meters_per_pixel": 0.02}}
    mock_db.execute.return_value = scalar_result(plan)
    marks = _settings().model_dump()

    response = client.put(f"/api/plans/{plan.id}/photo", json=marks)

    assert response.status_code == 200
    assert plan.processing_status == "pending"
    assert plan.processing_result["photo"] == marks
    # Needed to recognize the rooms already named
    assert plan.processing_result["metadata"]["meters_per_pixel"] == 0.02
    mock_db.commit.assert_awaited_once()
    patch_process_tasks["pdf"].delay.assert_called_once_with(str(plan.id))


@pytest.mark.parametrize(
    ("file_type", "status", "code"), [("dxf", "completed", 400), ("jpeg", "processing", 409)]
)
def test_photo_endpoint_refuses(
    client, override_deps, mock_db, patch_process_tasks, file_type, status, code
):
    plan = make_plan(file_type=file_type, status=status)
    mock_db.execute.return_value = scalar_result(plan)
    response = client.put(f"/api/plans/{plan.id}/photo", json=_settings().model_dump())
    assert response.status_code == code
    patch_process_tasks["pdf"].delay.assert_not_called()


def test_image_endpoint_returns_the_corrected_picture(client, override_deps, mock_db, mock_storage):
    plan = make_plan(file_type="jpeg", status="completed")
    plan.processing_result = {"photo": {"quarter_turns": 1}}
    mock_db.execute.return_value = scalar_result(plan)
    mock_storage.download_file.return_value = _photo(_sheet())

    response = client.get(f"/api/plans/{plan.id}/image")

    assert response.headers["content-type"] == "image/jpeg"
    picture = decode(response.content)
    assert picture.shape[0] > picture.shape[1]


def test_result_leaves_out_deleted_spaces(client, override_deps, mock_db):
    deleted = make_space(name="Patio")
    deleted.vertices = []
    plan = make_plan(status="completed", detected_spaces=[make_space(), deleted])
    mock_db.execute.return_value = scalar_result(plan)
    data = client.get(f"/api/plans/{plan.id}/result").json()
    assert [s["name"] for s in data["spaces"]] == ["Room"]


@patch("app.tasks.process_pdf.storage")
@patch("app.tasks.process_pdf.async_session_factory")
def test_task_waits_for_the_marks_and_then_reads(mock_factory, mock_storage):
    plan = make_plan(file_type="jpeg")
    session = _mock_session(plan)
    mock_factory.return_value = session
    mock_storage.download_file.return_value = _photo(_sheet())

    with patch("app.services.photo.dimension_reading.VisionClient") as vision:
        assert process_pdf_task(str(plan.id))["spaces_detected"] == 0
        vision.assert_not_called()  # a photo without marks is not sent anywhere
    assert plan.processing_result["metadata"]["is_photo"] is True

    plan.processing_result = {"photo": _settings().model_dump()}
    assert process_pdf_task(str(plan.id))["spaces_detected"] == 2
    assert plan.processing_result["photo"]["reference"]["meters"] == 5
    assert plan.processing_result["metadata"]["meters_per_pixel"] == pytest.approx(SCALE, rel=0.05)
    saved = session.add_all.call_args.args[0]
    assert all(space.measurements and space.location for space in saved)


def test_second_sheet_removes_furniture_and_dimension_lines(silent_ocr):
    furnished, dimensioned = correct(_photo(_furnished())), correct(_photo(_dimensioned()))

    alone = read_photo(furnished, _settings(), silent_ocr)
    both = read_photo(furnished, _settings(), silent_ocr, dimensioned.image)

    assert sorted(s["area_m2"] for s in alone["spaces"]) != pytest.approx([12, 20], rel=0.08)
    assert both["confirmed"] is True
    assert sorted(s["area_m2"] for s in both["spaces"]) == pytest.approx([12, 20], rel=0.08)


def test_sheet_of_another_building_is_ignored(silent_ocr):
    unrelated = np.full_like(_sheet(), 255)
    cv2.circle(unrelated, (500, 400), 200, (0, 0, 0), 3)
    photo = correct(_photo(_sheet()))
    result = read_photo(photo, _settings(), silent_ocr, unrelated)
    assert result["confirmed"] is False
    assert len(result["spaces"]) == 2


def _word(text: str, height: int) -> OcrWord:
    return OcrWord(text, 90, 100, 100, 0, 0, 80, height)


@pytest.mark.parametrize(
    ("words", "kind"),
    [
        ([_word("DIMENSIONADA", 20)], "dimensions"),
        ([_word("ARQUITECTONICA_", 20)], "spaces"),
        # The title block of the electrical sheet still names the previous one
        ([_word("ELECTHICAS", 24), _word("DIMENSIONADA", 12)], "other"),
    ],
)
def test_sheet_kind_comes_from_the_title_of_the_drawing(silent_ocr, words, kind):
    silent_ocr.extract_words.return_value = words
    assert find_sheet_kind(_sheet(), silent_ocr) == kind


def test_sheet_kind_without_ocr_comes_from_its_numbers(silent_ocr):
    silent_ocr.is_available = False
    assert find_sheet_kind(correct(_photo(_dimensioned())).image, silent_ocr) == "dimensions"
    assert find_sheet_kind(correct(_photo(_furnished())).image, silent_ocr) == "other"


def test_closest_word():
    words = ["COCINA", "COMEDOR", "SALA", "DORMITORIO"]
    assert closest("Cocina", words) == ("COCINA", True)
    assert closest("COMECOR,", words) == ("COMEDOR", False)
    assert closest("SALT", words) is None
    assert closest("PRINCIPAL", words) is None


@patch("app.tasks.process_pdf.find_sheet_kind")
@patch("app.tasks.process_pdf.storage")
@patch("app.tasks.process_pdf.async_session_factory")
def test_task_reads_on_the_sheet_that_shows_the_spaces(mock_factory, mock_storage, mock_kind):
    """The user sent the dimensions first: the sheets change places."""
    plan = make_plan(file_type="jpeg", original_filename="medidas.jpeg")
    main_key = plan.storage_key
    files = {main_key: _photo(_dimensioned()), "second": _photo(_furnished())}
    mock_storage.download_file.side_effect = files.__getitem__
    mock_factory.return_value = _mock_session(plan)
    mock_kind.side_effect = ["dimensions", "spaces"]
    second = {"storage_key": "second", "filename": "espacios.jpeg", "file_type": "jpeg"}
    plan.processing_result = {"photo": _settings().model_dump(), "second_sheet": second}

    assert process_pdf_task(str(plan.id))["spaces_detected"] == 2

    assert (plan.storage_key, plan.original_filename) == ("second", "espacios.jpeg")
    kept = plan.processing_result
    assert kept["sheet_kind"] == "spaces"
    assert kept["second_sheet"]["storage_key"] == main_key
    assert kept["second_sheet"]["kind"] == "dimensions"
    assert kept["metadata"]["sheets_match"] is True

    # Reading again finds both sheets in their place and does not look at the titles
    assert process_pdf_task(str(plan.id))["spaces_detected"] == 2
    assert plan.storage_key == "second"
    assert mock_kind.call_count == 2


def test_second_sheet_endpoints(client, override_deps, mock_db, mock_storage, patch_process_tasks):
    plan = make_plan(file_type="jpeg", status="completed")
    mock_db.execute.return_value = scalar_result(plan)
    address = f"/api/plans/{plan.id}/sheet"

    assert client.post(address, files={"file": ("a.dxf", b"x")}).status_code == 400
    assert client.post(address, files={"file": ("medidas.jpeg", b"x")}).status_code == 200
    sheet = plan.processing_result["second_sheet"]
    assert sheet["filename"] == "medidas.jpeg"
    assert mock_storage.upload_file.call_args.args[0] == sheet["storage_key"]
    assert sheet["storage_key"] != plan.storage_key

    plan.processing_status = "completed"
    assert client.delete(address).status_code == 200
    assert "second_sheet" not in plan.processing_result
    mock_storage.delete_file.assert_called_once_with(sheet["storage_key"])
    assert patch_process_tasks["pdf"].delay.call_count == 2


def test_second_sheet_image_has_the_size_of_the_first(client, override_deps, mock_db, mock_storage):
    plan = make_plan(file_type="jpeg", status="completed")
    plan.processing_result = {
        "photo": {"quarter_turns": 0},
        "metadata": {"image_width_px": 640, "image_height_px": 480},
        "second_sheet": {"storage_key": "k", "filename": "m.jpeg", "file_type": "jpeg"},
    }
    mock_db.execute.return_value = scalar_result(plan)
    mock_storage.download_file.return_value = _photo(_dimensioned())
    response = client.get(f"/api/plans/{plan.id}/sheet/image")
    assert decode(response.content).shape[:2] == (480, 640)


def test_result_completes_the_marks_of_older_plans(client, override_deps, mock_db):
    plan = make_plan(file_type="jpeg", status="completed")
    plan.processing_result = {"photo": {"quarter_turns": 3, "areas": []}}
    mock_db.execute.return_value = scalar_result(plan)
    photo = client.get(f"/api/plans/{plan.id}/result").json()["photo"]
    assert photo["quarter_turns"] == 3
    assert photo["dimensions"] == []
    assert photo["read_dimensions"] is False
