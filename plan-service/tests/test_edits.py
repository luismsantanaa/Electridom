"""Spaces joined and split, openings and photos straightened by the user."""

import uuid

import cv2
import numpy as np
import pytest

from app.services.geometry.space_edits import SpaceEditError, divide, merge, outline
from app.services.photo.correction import decode, straighten_by_corners
from tests.conftest import make_plan, make_space, scalar_result


def square(x, y, wide=4.0, tall=3.0):
    corners = ((x, y), (x + wide, y), (x + wide, y + tall), (x, y + tall))
    return [{"x": a, "y": b} for a, b in corners]


def space(vertices, area, name="Sala", level=1):
    new = make_space(name=name, area_m2=area)
    new.vertices = vertices
    new.location = {"level": level, "origin_x": 0, "origin_y": 0}
    return new


class TestGeometry:
    def test_joining_takes_the_wall_between_the_rooms(self):
        joined = merge([outline(square(0, 0)), outline(square(4.15, 0))])
        assert joined.area == pytest.approx(8.15 * 3, abs=0.01)

    def test_rooms_far_apart_are_not_joined(self):
        with pytest.raises(SpaceEditError, match="no están juntos"):
            merge([outline(square(0, 0)), outline(square(6, 0))])

    def test_a_line_divides_the_room_whatever_its_length(self):
        parts = divide(outline(square(0, 0)), (1, 1.4), (1, 1.6))
        assert sorted(p.area for p in parts) == pytest.approx([3, 9])

    def test_a_room_with_corners_keeps_every_part(self):
        u_shape = [(0, 0), (6, 0), (6, 4), (4, 4), (4, 1), (2, 1), (2, 4), (0, 4)]
        parts = divide(outline([{"x": x, "y": y} for x, y in u_shape]), (0, 2), (6, 2))
        assert sorted(p.area for p in parts) == pytest.approx([4, 4, 10])

    @pytest.mark.parametrize("line", [((9, 0), (9, 3)), ((1, 1), (1, 1)), ((0.02, 0), (0.02, 3))])
    def test_a_line_that_divides_nothing(self, line):
        with pytest.raises(SpaceEditError):
            divide(outline(square(0, 0)), *line)


@pytest.fixture
def api(client, override_deps, mock_db):
    def refresh(new):
        new.created_at = new.created_at or make_space().created_at

    mock_db.refresh.side_effect = refresh
    mock_db.add_all = lambda items: None
    return client


class TestSpaces:
    def test_merge_keeps_the_real_area(self, api, mock_db):
        # Drawn in pixels: 1 px = 0.5 m
        rooms = [space(square(0, 0), 3.0), space(square(4.1, 0), 3.0, name="Comedor")]
        plan = make_plan(detected_spaces=rooms, status="completed")
        mock_db.execute.return_value = scalar_result(plan)

        response = api.post(
            f"/api/plans/{plan.id}/spaces/merge",
            json={"space_ids": [str(r.id) for r in rooms], "name": "Sala comedor"},
        )

        assert response.status_code == 200
        body = response.json()
        assert body["name"] == "Sala comedor"
        assert body["area_m2"] == pytest.approx(8.1 * 3 / 4, abs=0.01)
        assert body["is_verified"] is True
        assert mock_db.delete.await_count == 2

    def test_rooms_of_two_floors_are_not_joined(self, api, mock_db):
        rooms = [space(square(0, 0), 12), space(square(4, 0), 12, level=2)]
        plan = make_plan(detected_spaces=rooms, status="completed")
        mock_db.execute.return_value = scalar_result(plan)

        response = api.post(
            f"/api/plans/{plan.id}/spaces/merge", json={"space_ids": [str(r.id) for r in rooms]}
        )
        assert response.status_code == 400
        mock_db.delete.assert_not_called()

    def test_split_shares_the_area(self, api, mock_db):
        room = space(square(0, 0), 24.0)
        plan = make_plan(detected_spaces=[room], status="completed")
        mock_db.execute.return_value = scalar_result(plan)

        response = api.post(
            f"/api/plans/{plan.id}/spaces/{room.id}/split",
            json={"start": [1, 0], "end": [1, 3], "names": ["Closet", "Dormitorio"]},
        )

        parts = {p["name"]: p["area_m2"] for p in response.json()}
        assert sorted(parts.values()) == pytest.approx([6, 18])
        assert set(parts) == {"Closet", "Dormitorio"}


class TestOpenings:
    def test_they_are_saved_and_checked(self, api, mock_db):
        plan = make_plan(status="completed")
        plan.processing_result = {"metadata": {}}
        mock_db.execute.return_value = scalar_result(plan)
        url = f"/api/plans/{plan.id}/openings"
        door = {"kind": "door", "level": 1, "start": [0, 0], "end": [0.9, 0], "height": 2.1}

        saved = api.put(url, json={"added": [door], "removed": ["window-1-2.00-0.00"]})
        assert saved.status_code == 200
        assert api.get(url).json() == saved.json()
        assert plan.processing_result["metadata"] == {}

        door["end"] = [12, 0]
        assert api.put(url, json={"added": [door]}).status_code == 422


def crooked_sheet():
    """A sheet with a rectangle, seen from one side. Returns the photo and its corners."""
    sheet = np.full((600, 900, 3), 235, np.uint8)
    cv2.rectangle(sheet, (150, 100), (750, 500), (30, 30, 30), 3)
    cv2.line(sheet, (450, 100), (450, 500), (30, 30, 30), 3)
    corners = np.float32([[150, 100], [750, 100], [750, 500], [150, 500]])
    seen = np.float32([[190, 90], [700, 150], [690, 470], [170, 540]])
    matrix = cv2.getPerspectiveTransform(corners, seen)
    photo = cv2.warpPerspective(sheet, matrix, (900, 600), borderValue=(200, 200, 200))
    marks = [(float(x) / 900, float(y) / 600) for x, y in seen]
    return cv2.imencode(".png", photo)[1].tobytes(), marks


class TestStraighten:
    def test_the_marked_rectangle_looks_straight_again(self):
        photo, corners = crooked_sheet()
        # In any order, as people click them
        image = decode(straighten_by_corners(photo, [corners[i] for i in (2, 0, 3, 1)]))

        ink = image.max(axis=2) < 110
        columns = np.flatnonzero(ink.sum(axis=0) > 0.4 * ink.sum(axis=0).max())
        rows = np.flatnonzero(ink.sum(axis=1) > 0.4 * ink.sum(axis=1).max())
        # The three vertical lines and the two horizontal ones take a few pixels each
        assert len(columns) < 25 and len(rows) < 25
        left, right = columns.min(), columns.max()
        middle = columns[np.abs(columns - (left + right) / 2) < 60]
        assert np.mean(middle) == pytest.approx((left + right) / 2, abs=4)

    @pytest.mark.parametrize(
        "corners",
        [
            [(0.1, 0.1), (0.1, 0.1), (0.9, 0.9), (0.1, 0.9)],
            [(0.5, 0.5), (0.51, 0.5), (0.51, 0.51), (0.5, 0.51)],
        ],
    )
    def test_corners_that_are_not_a_rectangle(self, corners):
        with pytest.raises(ValueError, match="corners|small"):
            straighten_by_corners(crooked_sheet()[0], corners)

    def test_the_uploaded_photo_can_come_back(
        self, api, mock_db, mock_storage, patch_process_tasks
    ):
        photo, corners = crooked_sheet()
        plan = make_plan(file_type="jpg", status="completed")
        plan.processing_result = {"photo": {"areas": []}}
        original = plan.storage_key
        mock_db.execute.return_value = scalar_result(plan)
        mock_storage.download_file.return_value = photo
        url = f"/api/plans/{plan.id}/straighten"

        assert api.put(url, json={"corners": corners}).status_code == 200
        first = plan.storage_key
        assert first != original
        assert plan.processing_result == {"original_key": original}

        # A second try starts again from the original
        plan.processing_status = "completed"
        assert api.put(url, json={"corners": corners}).status_code == 200
        assert mock_storage.download_file.call_args.args == (original,)
        mock_storage.delete_file.assert_called_once_with(first)

        plan.processing_status = "completed"
        assert api.delete(url).status_code == 200
        assert plan.storage_key == original
        plan.processing_status = "completed"
        assert api.delete(url).status_code == 404

    def test_corners_outside_the_photo(self, api):
        url = f"/api/plans/{uuid.uuid4()}/straighten"
        assert api.put(url, json={"corners": [[0, 0], [2, 0], [1, 1], [0, 1]]}).status_code == 422
