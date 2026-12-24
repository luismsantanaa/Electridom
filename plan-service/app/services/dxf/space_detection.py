"""DXF space detection input, shared by the processing task and the orchestrator.

For drawings with architectural sheets, each level ("PL. ARQUITECTONICA NIVEL N") is
detected on its own sheet only, so a room is never detected once per sheet. Drawings
without such titles keep the top-level linework detection.
"""

from __future__ import annotations

import copy
import logging
from dataclasses import dataclass, field
from typing import Any

import shapely
from shapely import affinity
from shapely.geometry import LineString, Polygon
from shapely.ops import split

from app.services.dxf.architectural_sheets import (
    select_architectural_entities,
    touches_sheet_edge,
)
from app.services.dxf.carport import find_carports
from app.services.dxf.dimensions import (
    RECESS_DEPTH_M,
    DrawnDimension,
    RoomMeasure,
    dimensions_on_sheets,
    measure_room,
    trim_doorways,
    wall_between,
)
from app.services.dxf.doors import Door, close_doorways, find_doors
from app.services.dxf.furniture import (
    Furniture,
    confirm_beds,
    find_furniture,
    merge_counters,
    without_furniture,
)
from app.services.dxf.parser import (
    DxfEntities,
    DxfParser,
    TextEntity,
    detect_scale,
    in_meters,
)
from app.services.dxf.polygon_builder import PolygonBuilder
from app.services.dxf.space_interpretation import labels_in
from app.services.dxf.stairs import find_shelves, find_stairs, rooms_with_stairs

logger = logging.getLogger(__name__)

# Arcs below this radius (meters) are hatch fillets and tiny tessellation noise, not walls
# or door leaves. Keeping them makes polygonize build spurious rings (e.g. a 166-vertex
# polygon for a 1.7 m2 dining area). Door swings (~0.6-1.2 m) are kept on purpose.
MIN_ARC_RADIUS_M = 0.5


# Real rooms have at most a few vertices per square meter (measured: median ~2.7 on the
# reference plan). Ring artifacts built from hatch and door-swing fragments have dozens.
MAX_VERTICES_PER_M2 = 15.0
MIN_VERTICES_FOR_ARTIFACT = 30

# A polygon that is nowhere this wide (meters) is the thickness of a wall drawn as two
# parallel lines, not a room. Measured on the reference plan: 0.19 for the wall outline,
# 0.70 for the narrowest real space.
MIN_SPACE_WIDTH_M = 0.4

SHELF_CLEARANCE_M = 0.051


def _is_sliver_artifact(polygon: Any) -> bool:
    vertices = len(polygon.exterior.coords) - 1
    if vertices < MIN_VERTICES_FOR_ARTIFACT or polygon.area <= 0:
        return False
    return bool(vertices / polygon.area > MAX_VERTICES_PER_M2)


def _drop_sliver_artifacts(polygons: list[Any]) -> list[Any]:
    """Remove polygons whose outline is far more complex than their area justifies."""
    kept = [p for p in polygons if not _is_sliver_artifact(p)]
    if len(kept) != len(polygons):
        logger.debug("Dropped %d sliver artifact polygons", len(polygons) - len(kept))
    return kept


def _drop_wall_outlines(polygons: list[Any]) -> list[Any]:
    """Remove polygons that are only as wide as a wall along their whole outline."""
    kept = [p for p in polygons if not p.buffer(-MIN_SPACE_WIDTH_M / 2).is_empty]
    if len(kept) != len(polygons):
        logger.debug("Dropped %d wall outline polygons", len(polygons) - len(kept))
    return kept


def _fill_furniture_holes(polygons: list[Any]) -> list[Any]:
    """Count the floor under furniture as part of the room.

    Furniture drawn inside a room leaves holes in its polygon. A hole is kept only when
    another detected space takes most of it.
    """
    filled: list[Any] = []
    for polygon in polygons:
        holes = []
        for ring in polygon.interiors:
            hole = Polygon(ring)
            inner = sum(hole.intersection(p).area for p in polygons if p is not polygon)
            if inner > hole.area / 2:
                holes.append(ring)
        filled.append(Polygon(polygon.exterior, holes))
    return filled


def _drop_noise_arcs(entities: DxfEntities) -> DxfEntities:
    """Return a shallow copy of ``entities`` without tiny arcs before polygon building."""
    kept = [arc for arc in entities.arcs if arc.radius >= MIN_ARC_RADIUS_M]
    dropped = len(entities.arcs) - len(kept)
    if dropped:
        logger.debug("Dropped %d noise arcs (radius < %.2f m)", dropped, MIN_ARC_RADIUS_M)
    filtered = copy.copy(entities)
    filtered.arcs = kept
    return filtered


def _split_open_spaces(
    rooms: list[Any],
    texts: list[TextEntity],
    dims: list[DrawnDimension],
) -> list[Any]:
    """Separate rooms with different labels that a partly open wall divides."""
    result: list[Any] = []
    pending = list(rooms)
    while pending:
        room = pending.pop()
        labels = labels_in(room, texts)
        cut = None
        for (_, _, first), (_, _, second) in zip(labels, labels[1:]):
            cut = wall_between(room, (first.x, first.y), (second.x, second.y), dims)
            if cut:
                break
        if cut is None:
            result.append(room)
            continue
        position, axis, angle = cut
        ends = (
            [(position, -1e6), (position, 1e6)]
            if axis == 0
            else [(-1e6, position), (1e6, position)]
        )
        line = affinity.rotate(LineString(ends), angle, origin=(0, 0))
        parts = list(split(room, line).geoms)
        if len(parts) == 2:
            pending.extend(parts)
        else:
            result.append(room)
    return result


def _with_shelves(rooms: list[Any], texts: list[TextEntity], entities: DxfEntities) -> list[Any]:
    """Count the shelves of a walk-in closet as part of it.

    Shelves are drawn as strips of close parallel lines, which split the closet floor.
    """
    result = list(rooms)
    shelves: list[Polygon] | None = None
    for i, room in enumerate(result):
        if not any(space_type == "deposito" for _, space_type, _ in labels_in(room, texts)):
            continue
        shelves = find_shelves(entities) if shelves is None else shelves
        # Shelves are drawn a little away from the walls and from the closet floor.
        strips = [s.buffer(SHELF_CLEARANCE_M, join_style="mitre") for s in shelves]
        touching = [s for s in strips if s.intersection(room.boundary).length > 0.5]
        if not touching:
            continue
        # Shelves on two walls leave an empty corner, so take the whole rectangle. When
        # they reach the walls, what sticks out of it is the recess of the opening.
        whole = shapely.unary_union(touching).minimum_rotated_rectangle
        if not whole.buffer(RECESS_DEPTH_M, join_style="mitre").contains(room):
            whole = shapely.unary_union([room, *touching]).minimum_rotated_rectangle
        others = [other for j, other in enumerate(result) if j != i]
        if all(whole.intersection(other).area < 0.05 for other in others):
            result[i] = whole
    return result


@dataclass
class _Rooms:
    polygons: list[Any]
    doors: list[Door]
    stairs: list[Polygon]


def _build_space_polygons(
    builder: PolygonBuilder,
    entities: DxfEntities,
    furniture: list[Furniture],
    dims: list[DrawnDimension],
) -> _Rooms:
    """Build the closed polygons of a drawing without noise arcs, slivers or wall outlines.

    Doors are shut first: an open doorway would join two rooms into one. Fixtures are
    removed, so a tub or a stove against the wall stays inside its room. ``entities`` are
    in meters.
    """
    doors = find_doors(entities)
    if doors:
        logger.info("Closed %d doorways", len(doors))
    shut = close_doorways(without_furniture(_drop_noise_arcs(entities), furniture), doors)
    polygons = builder.build_polygons(shut)
    rooms = _drop_wall_outlines(_drop_sliver_artifacts(polygons))
    rooms = merge_counters(_fill_furniture_holes(rooms), furniture)
    rooms = [trim_doorways(room, doors) for room in rooms]
    rooms = _split_open_spaces(rooms, entities.texts, dims)
    rooms = _with_shelves(rooms, entities.texts, shut)
    rooms += find_carports(shut, furniture, rooms)
    stairs = find_stairs(shut, rooms)
    unnamed = [room for room in rooms if not labels_in(room, entities.texts)]
    return _Rooms(rooms + stairs, doors, stairs + rooms_with_stairs(shut, unnamed))


def _as_furniture(stairs: list[Polygon]) -> list[Furniture]:
    """Mark each staircase, so its room is named after it."""
    return [
        Furniture("stairs", "", tuple(s.minimum_rotated_rectangle.exterior.coords)[:4], frozenset())
        for s in stairs
    ]


@dataclass(frozen=True)
class SpaceLocation:
    """Floor of a room and the origin of its sheet.

    The sheets of all floors have the same frame, so coordinates minus this origin place
    the rooms of every floor in the same building.
    """

    level: int
    origin_x: float
    origin_y: float


@dataclass
class DxfSpaceInput:
    """Everything the space classifier needs from a DXF drawing. Coordinates are in meters."""

    entities: DxfEntities  # as drawn, for metadata
    polygons: list[Any]
    texts: list[TextEntity]
    scale: float  # drawing units to meters, already applied
    architectural_levels: list[int] = field(default_factory=list)
    furniture: list[Furniture] = field(default_factory=list)
    doors: list[Door] = field(default_factory=list)
    measures: list[RoomMeasure] = field(default_factory=list)  # one per polygon
    locations: list[SpaceLocation] = field(default_factory=list)  # one per polygon


def collect_dxf_space_input(file_path: str, scale_override: float = 1.0) -> DxfSpaceInput:
    """Build the closed polygons and labels used to detect spaces in a DXF file.

    Args:
        file_path: Path to the DXF file on disk.
        scale_override: Scale to use instead of the detected one; 1.0 means auto-detect.
    """
    parser = DxfParser()
    builder = PolygonBuilder()

    # Expanded blocks hold each sheet's rooms, so they are needed to find the
    # architectural plan of each level.
    drawn = parser.parse(file_path, expand_blocks=True)
    scale = scale_override if scale_override != 1.0 else detect_scale(drawn)
    known_units = scale_override != 1.0 or drawn.metadata.units != "unknown"
    full = in_meters(drawn, scale)

    result = DxfSpaceInput(entities=drawn, polygons=[], texts=[], scale=scale)
    sheets = select_architectural_entities(full)
    if sheets:
        dims_by_sheet = dimensions_on_sheets(full, [sheet.bounds for sheet, _ in sheets])
        for (sheet, sheet_entities), dims in zip(sheets, dims_by_sheet):
            logger.info("DXF level %s detected on sheet %s", sheet.level, sheet.bounds)
            furniture = find_furniture(sheet_entities)
            rooms = _build_space_polygons(builder, sheet_entities, furniture, dims)
            for polygon in rooms.polygons:
                if not touches_sheet_edge(polygon.bounds, sheet):
                    result.polygons.append(polygon)
                    result.measures.append(measure_room(polygon, dims, known_units=known_units))
                    result.locations.append(
                        SpaceLocation(sheet.level, sheet.bounds[0], sheet.bounds[1])
                    )
            result.texts.extend(sheet_entities.texts)
            result.furniture.extend(furniture + _as_furniture(rooms.stairs))
            result.doors.extend(rooms.doors)
            result.architectural_levels.append(sheet.level)
    else:
        # No architectural title: keep the top-level linework detection.
        result.entities = parser.parse(file_path)
        top_level = in_meters(result.entities, scale)
        xs = [p[0] for line in top_level.lines for p in (line.start, line.end)]
        ys = [p[1] for line in top_level.lines for p in (line.start, line.end)]
        bounds = (min(xs), min(ys), max(xs), max(ys)) if xs else (0.0, 0.0, 0.0, 0.0)
        dims = dimensions_on_sheets(top_level, [bounds])[0]
        furniture = find_furniture(full)
        rooms = _build_space_polygons(builder, top_level, furniture, dims)
        result.polygons = rooms.polygons
        result.measures = [measure_room(p, dims, known_units=known_units) for p in rooms.polygons]
        result.locations = [SpaceLocation(1, 0.0, 0.0) for _ in rooms.polygons]
        result.texts = top_level.texts
        result.furniture = furniture + _as_furniture(rooms.stairs)
        result.doors = rooms.doors

    result.furniture = confirm_beds(result.furniture, result.polygons, result.texts)
    return result
