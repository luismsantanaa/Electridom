"""Tests for space_detection artifact filters (hatch/door-swing ring artifacts)."""

import ezdxf
import pytest
from shapely.geometry import Polygon

from app.services.dxf.space_detection import (
    MIN_ARC_RADIUS_M,
    _drop_sliver_artifacts,
    _is_sliver_artifact,
    collect_dxf_space_input,
)


def _star(n_points: int, radius: float) -> Polygon:
    """A jagged ring with many vertices and small area, like a hatch artifact."""
    import math

    pts = []
    for i in range(n_points):
        r = radius if i % 2 == 0 else radius * 0.5
        a = 2 * math.pi * i / n_points
        pts.append((r * math.cos(a), r * math.sin(a)))
    return Polygon(pts)


def test_room_with_few_vertices_is_kept():
    room = Polygon([(0, 0), (4, 0), (4, 3), (0, 3)])  # 12 m2, 4 vertices
    assert not _is_sliver_artifact(room)
    assert _drop_sliver_artifacts([room]) == [room]


def test_jagged_small_ring_is_dropped():
    artifact = _star(60, 0.8)  # many vertices, ~1.5 m2
    assert artifact.area < 3
    assert _is_sliver_artifact(artifact)
    assert _drop_sliver_artifacts([artifact]) == []


def test_many_vertices_on_large_room_is_kept():
    big_room = _star(40, 4.0)  # many vertices but ~ 40 m2 -> ratio below the cap
    assert big_room.area > 20
    assert not _is_sliver_artifact(big_room)


def test_arc_radius_threshold_is_below_door_leaf_size():
    # Door leaves are roughly 0.6-1.2 m; the cut must not reach them.
    assert MIN_ARC_RADIUS_M < 0.6


# An L-shaped wall drawn as two parallel lines, 0.15 m thick: 2.68 m2 but never wider than 0.15 m.
_WALL_OUTLINE = [(0, 0), (10, 0), (10, 0.15), (0.15, 0.15), (0.15, 8), (0, 8)]
_ROOM = [(1, 1), (5, 1), (5, 4), (1, 4)]
_NARROW_HALLWAY = [(6, 1), (6.7, 1), (6.7, 5), (6, 5)]


def test_furniture_does_not_reduce_the_room_area(tmp_path):
    """Floor under a table counts; a room enclosed by another one does not."""
    doc = ezdxf.new(units=6)
    msp = doc.modelspace()

    def box(x0, y0, x1, y1):
        corners = [(x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0)]
        for a, b in zip(corners, corners[1:]):
            msp.add_line(a, b)

    box(0, 0, 8, 5)  # 40 m2
    box(1, 1, 2, 2)  # table, 1 m2
    box(4, 1, 6, 4)  # enclosed room, 6 m2
    path = tmp_path / "furniture.dxf"
    doc.saveas(path)

    polygons = collect_dxf_space_input(str(path)).polygons

    assert 34.0 in [round(p.area, 2) for p in polygons]


@pytest.mark.parametrize("with_level_title", [False, True])
def test_wall_outline_is_not_detected_as_space(tmp_path, with_level_title):
    doc = ezdxf.new(units=6)
    msp = doc.modelspace()
    for outline in (_WALL_OUTLINE, _ROOM, _NARROW_HALLWAY):
        msp.add_lwpolyline(outline, close=True)
    # Open lines around the plan, so the wall is not dropped for touching the sheet edge.
    msp.add_lwpolyline([(-0.5, 8.5), (-0.5, -0.5), (10.5, -0.5)])
    msp.add_line((-0.5, 8.5), (3, 8.5))
    if with_level_title:
        msp.add_text("PL. ARQUITECTONICA NIVEL 1", height=0.2).set_placement((2, -1))
    path = tmp_path / "walls.dxf"
    doc.saveas(path)

    result = collect_dxf_space_input(str(path))

    assert result.architectural_levels == ([1] if with_level_title else [])
    assert sorted(round(p.area, 2) for p in result.polygons) == [2.8, 12.0]
