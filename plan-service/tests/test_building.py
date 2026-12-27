"""Walls, windows, stairs and openings of the 3D model."""

import io
import json
import math
from unittest.mock import MagicMock

import ezdxf
import pytest
from shapely.geometry import LineString, box

from app.services.building import stored_model
from app.services.building.openings import finish_model
from app.services.building.stairs import build_steps
from app.services.building.stored_model import build
from app.services.building.walls import cut, join_faces
from app.services.building.windows import find_windows


def wall(x1, y1, x2, y2, **extra):
    return {"x1": x1, "y1": y1, "x2": x2, "y2": y2, **extra}


def length(walls):
    return sum(math.dist((w["x1"], w["y1"]), (w["x2"], w["y2"])) for w in walls)


class TestWalls:
    def test_two_faces_are_one_wall_with_their_distance(self):
        [joined] = join_faces([wall(0, 0, 5, 0), wall(5, 0.2, 0, 0.2)])

        assert joined["thickness"] == 0.2
        assert joined["y1"] == joined["y2"] == 0.1

    def test_a_face_alone_keeps_the_standard_thickness(self):
        walls = join_faces([wall(0, 0, 5, 0), wall(0, 3, 5, 3)])

        assert len(walls) == 2
        assert all("thickness" not in w for w in walls)

    def test_one_long_face_serves_several_walls(self):
        """The outer face runs along the house; the inner one stops at each partition."""
        walls = join_faces([wall(0, 0, 9, 0), wall(0, 0.15, 4, 0.15), wall(4.1, 0.15, 9, 0.15)])

        assert [w["thickness"] for w in walls] == [0.15, 0.15]
        assert length(walls) == pytest.approx(8.9)

    def test_nothing_is_lost_or_repeated_in_a_diagonal_wall(self):
        c = math.sqrt(0.5)
        walls = join_faces([wall(0, 0, 4 * c, 4 * c), wall(-0.2 * c, 0.2 * c, 3.8 * c, 4.2 * c)])

        assert length(walls) == pytest.approx(4, abs=0.01)
        assert walls[0]["thickness"] == pytest.approx(0.2, abs=0.001)

    def test_an_opening_splits_only_its_wall(self):
        walls = cut([wall(0, 0, 5, 0), wall(0, 3, 5, 3)], (2, 0.05), (3, 0.05))

        assert [(w["x1"], w["x2"], w["y1"]) for w in walls] == [(0, 2, 0), (3, 5, 0), (0, 5, 3)]


class TestWindows:
    room = box(0, 0, 5, 4)
    faces = [LineString([(-0.15, -0.15), (5.15, -0.15)]), LineString([(0, 0), (5, 0)])]
    glass = LineString([(2, -0.075), (3.5, -0.075)])

    def test_the_glass_between_two_faces(self):
        [window] = find_windows([*self.faces, self.glass], [(self.room, "sala")])

        assert window["start"] == (2, -0.075)
        assert window["sill"] == 0.9

    def test_a_bathroom_has_it_high(self):
        [window] = find_windows([*self.faces, self.glass], [(self.room, "bano")])
        assert window["sill"] == 1.6

    def test_not_in_a_wall_between_two_rooms(self):
        below = box(0, -4.15, 5, -0.15)
        assert find_windows([*self.faces, self.glass], [(self.room, "sala"), (below, "bano")]) == []

    def test_a_line_outside_the_wall_is_not_glass(self):
        ledge = LineString([(2, -0.3), (3.5, -0.3)])
        assert find_windows([*self.faces, ledge], [(self.room, "sala")]) == []

    def test_two_sashes_are_one_window(self):
        other = LineString([(2, -0.05), (3.5, -0.05)])
        assert len(find_windows([*self.faces, self.glass, other], [(self.room, "sala")])) == 1


class TestStairs:
    def test_a_long_space_has_one_flight_up_to_the_next_floor(self):
        steps = build_steps([(0, 0), (4.5, 0), (4.5, 1), (0, 1)], rise=2.85)

        assert len(steps) == 16
        assert [s["top"] for s in steps] == sorted(s["top"] for s in steps)
        assert steps[-1]["top"] == 2.85

    def test_a_short_space_has_two_flights_and_a_landing(self):
        steps = build_steps([(0, 0), (3, 0), (3, 2), (0, 2)], rise=2.85)
        tops = [s["top"] for s in steps]

        assert len(steps) == 17
        assert tops == sorted(tops)
        assert max(b - a for a, b in zip([0, *tops], tops)) < 0.2
        area = sum(math.dist(*s["corners"][:2]) * math.dist(*s["corners"][1:3]) for s in steps)
        assert area == pytest.approx(6, abs=0.05)

    def test_an_impossible_number_of_steps_is_ignored(self):
        outline = [(0, 0), (5, 0), (5, 1), (0, 1)]
        assert len(build_steps(outline, 2.85, treads=5)) == 16
        assert len(build_steps(outline, 2.85, treads=18)) == 18


def model():
    return {
        "standards": {"wall_thickness_m": 0.15},
        "levels": [
            {
                "level": 1,
                "ceiling_height": 2.7,
                "walls": [wall(0, 0, 2, 0, thickness=0.2), wall(3, 0, 8, 0, thickness=0.2)],
                "doors": [
                    {"hinge": [2, 0], "closed_end": [3, 0], "leaf_end": [2, 1], "height": 2.1}
                ],
                "windows": [{"start": [5, 0], "end": [6, 0], "sill": 0.9, "height": 1.2}],
                "spaces": [],
            }
        ],
    }


class TestOpenings:
    def test_windows_leave_a_gap_in_their_wall(self):
        [level] = finish_model(model())["levels"]

        assert length(level["walls"]) == pytest.approx(6)
        assert level["windows"][0]["thickness"] == 0.2
        assert level["doors"][0]["id"] == "door-1-2.50-0.00"

    def test_a_removed_opening_becomes_wall(self):
        edits = {"removed": ["door-1-2.50-0.00", "window-1-5.50-0.00"]}
        [level] = finish_model(model(), edits)["levels"]

        assert length(level["walls"]) == pytest.approx(8)
        assert level["doors"] == level["windows"] == []

    def test_an_added_one_is_cut_where_the_user_put_it(self):
        added = {
            "id": "user-1", "kind": "window", "level": 1, "start": [0.5, 0], "end": [1.5, 0],
            "sill": 1, "height": 9,
        }  # fmt: skip
        [level] = finish_model(model(), {"added": [added]})["levels"]
        window = next(w for w in level["windows"] if w["id"] == "user-1")

        assert length(level["walls"]) == pytest.approx(5)
        assert window["sill"] + window["height"] < 2.7

    def test_the_stored_model_is_not_changed(self):
        original = model()
        before = json.dumps(original)
        finish_model(original, {"removed": ["door-1-2.50-0.00"]})
        assert json.dumps(original) == before


class TestStoredModel:
    spaces = [
        {"name": "Sala", "space_type": "sala",
         "vertices": [{"x": x, "y": y} for x, y in ((10, 10), (14, 10), (14, 13), (10, 13))]},
    ]  # fmt: skip

    def storage(self):
        files = {}
        fake = MagicMock()
        fake.upload_file.side_effect = lambda key, data, _: files.__setitem__(key, data)
        fake.download_file.side_effect = files.__getitem__
        return fake

    def test_it_is_built_once_and_takes_the_new_names(self, monkeypatch):
        room = {"name": "Sala", "space_type": "sala", "points": [[1, 1], [5, 1], [5, 4], [1, 4]]}
        build = MagicMock(return_value={"levels": [{"spaces": [room]}]})
        monkeypatch.setattr(stored_model, "build", build)
        storage = self.storage()
        storage.upload_file("plan.dxf", b"", "")

        stored_model.model_of(storage, "p", "plan.dxf", "dxf", self.spaces)
        renamed = [{**self.spaces[0], "name": "Estar"}]
        model = stored_model.model_of(storage, "p", "plan.dxf", "dxf", renamed)

        assert build.call_count == 1
        assert model["levels"][0]["spaces"][0]["name"] == "Estar"

    def test_another_outline_builds_it_again(self, monkeypatch):
        build = MagicMock(return_value={"levels": []})
        monkeypatch.setattr(stored_model, "build", build)
        storage = self.storage()
        storage.upload_file("plan.dxf", b"", "")
        moved = [{**self.spaces[0], "vertices": self.spaces[0]["vertices"][:3]}]

        stored_model.model_of(storage, "p", "plan.dxf", "dxf", self.spaces)
        stored_model.model_of(storage, "p", "plan.dxf", "dxf", moved)
        assert build.call_count == 2


def test_a_drawing_without_named_levels_is_one_floor():
    rooms = [("Sala", 0, 0, 5, 4), ("Cocina", 5, 0, 9, 4), ("Baño", 5, 4, 7, 6)]
    doc = ezdxf.new(units=6)
    spaces = []
    for name, x0, y0, x1, y1 in rooms:
        corners = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
        doc.modelspace().add_lwpolyline(corners, close=True)
        vertices = [{"x": x + 100, "y": y} for x, y in corners]
        spaces.append({"name": name, "space_type": name.lower(), "vertices": vertices})
    # The drawing need not start at the origin
    for polyline in doc.modelspace():
        polyline.translate(100, 0, 0)

    stream = io.StringIO()
    doc.write(stream)
    model = build(stream.getvalue().encode(), ".dxf", spaces)

    [level] = model["levels"]
    assert [s["name"] for s in level["spaces"]] == ["Sala", "Cocina", "Baño"]
    xs = [w[k] for w in level["walls"] for k in ("x1", "x2")]
    # Up to the last room: there is no title block to leave out
    assert max(xs) - min(xs) == pytest.approx(9, abs=0.2)
    assert any("un solo piso" in text for text in model["limitations"])


def test_a_drawing_without_rooms_has_no_levels():
    doc = ezdxf.new(units=6)
    doc.modelspace().add_line((0, 0), (1, 1))
    stream = io.StringIO()
    doc.write(stream)
    assert build(stream.getvalue().encode(), ".dxf", [])["levels"] == []
