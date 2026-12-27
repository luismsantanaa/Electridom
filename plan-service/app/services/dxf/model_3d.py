"""Build a 3D building model from a DXF plan: levels, walls and detected spaces.

Geometry comes from the plan. Heights that the plan does not state use the usual
Dominican Republic residential values (see constants below). Coordinates are meters.
Each architectural sheet becomes one floor; floors are stacked by level number.

Walls: a line is a wall only when it lies on the boundary of a detected room. Dimension
lines, hatching and furniture lines do not border a room, so they are left out.
"""

from __future__ import annotations

import math
from typing import Any

import shapely
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import unary_union

from app.services.building.stairs import build_steps
from app.services.building.walls import join_faces
from app.services.building.windows import find_windows
from app.services.dxf.architectural_sheets import (
    ArchitecturalSheet,
    find_architectural_sheets,
    restrict_to_sheet,
)
from app.services.dxf.doors import Door, cut_doorway, find_doors, without_door_leaves
from app.services.dxf.furniture import Furniture, find_furniture
from app.services.dxf.parser import DxfEntities
from app.services.dxf.stairs import count_treads

# Standard residential values in the Dominican Republic (typical construction practice).
CEILING_HEIGHT_M = 2.70  # libre height from finished floor to ceiling
SLAB_THICKNESS_M = 0.15  # reinforced concrete slab between floors
FLOOR_TO_FLOOR_M = CEILING_HEIGHT_M + SLAB_THICKNESS_M
WALL_THICKNESS_M = 0.15  # typical block wall (bloque de 6") with plaster
MIN_WALL_LENGTH_M = 0.25
DOOR_HEIGHT_M = 2.10  # standard interior door
# Walls are drawn as two faces; both, and the threshold, lie this close to the closed leaf.
DOORWAY_DEPTH_M = 0.3
# A line belongs to a wall when it lies within this distance of a room boundary.
WALL_MATCH_TOLERANCE_M = 0.2
# Sheet title block (cajetin) sits in the right-most strip of each sheet; walls never do.
TITLE_BLOCK_WIDTH_M = 3.5


def _round(value: float) -> float:
    return round(value, 3)


def _in_title_block(x1: float, x2: float, sheet: ArchitecturalSheet) -> bool:
    if not sheet.has_title_block:
        return False
    limit = (sheet.bounds[2] - sheet.bounds[0]) - TITLE_BLOCK_WIDTH_M
    return min(x1, x2) - sheet.bounds[0] >= limit


# Height of each kind of furniture (typical values, not read from the plan).
FURNITURE_HEIGHT_M = {
    "bed": 0.5,
    "car": 1.45,
    "sink": 0.9,
    "stove": 0.9,
    "toilet": 0.4,
    "tub": 0.55,
    "other": 0.75,
}
# Blocks drawn over a wall are windows or symbols, not furniture.
_ROOM_TOLERANCE_M = 0.1
# Walls, doors and windows drawn around the outermost rooms.
_ROOM_MARGIN_M = 0.5


def _furniture_items(
    furniture: list[Furniture],
    rooms: list[Polygon],
    sheet: ArchitecturalSheet,
) -> list[dict[str, Any]]:
    """Furniture inside a room, in sheet coordinates. Cars may stand in an open carport."""
    minx, miny = sheet.bounds[0], sheet.bounds[1]
    areas = [room.buffer(_ROOM_TOLERANCE_M) for room in rooms]
    return [
        {
            "kind": item.kind,
            "corners": [[_round(x - minx), _round(y - miny)] for x, y in item.corners],
            "height": FURNITURE_HEIGHT_M[item.kind],
        }
        for item in furniture
        if item.kind == "car" or any(area.contains(Polygon(item.corners)) for area in areas)
    ]


def _candidate_segments(
    entities: DxfEntities,
    sheet: ArchitecturalSheet,
    doors: list[Door],
) -> list[LineString]:
    """Line segments of the sheet in drawing coordinates, outside the title block."""
    segments: list[tuple[tuple[float, float], tuple[float, float]]] = []
    for line in entities.lines:
        if _in_title_block(line.start[0], line.end[0], sheet):
            continue
        if math.dist(line.start, line.end) < MIN_WALL_LENGTH_M:
            continue
        segments.append((line.start, line.end))
    for poly in entities.polylines:
        if poly.points and _in_title_block(poly.points[0][0], poly.points[-1][0], sheet):
            continue
        pts = poly.points + ([poly.points[0]] if poly.is_closed and poly.points else [])
        for a, b in zip(pts, pts[1:]):
            if math.dist(a, b) >= MIN_WALL_LENGTH_M:
                segments.append((a, b))
    return _with_doorways(without_door_leaves(segments, doors), doors)


def _with_doorways(
    segments: list[tuple[tuple[float, float], tuple[float, float]]],
    doors: list[Door],
) -> list[LineString]:
    """Wall segments with a gap at every door."""
    lines = [LineString(segment) for segment in segments]
    for door in doors:
        lines = [part for line in lines for part in cut_doorway(line, door, DOORWAY_DEPTH_M)]
    return lines


def _door_items(doors: list[Door], sheet: ArchitecturalSheet) -> list[dict[str, Any]]:
    """Doors in sheet coordinates, as the viewer needs them."""
    minx, miny = sheet.bounds[0], sheet.bounds[1]

    def local(point: tuple[float, float]) -> list[float]:
        return [_round(point[0] - minx), _round(point[1] - miny)]

    return [
        {
            "hinge": local(door.hinge),
            "closed_end": local(door.closed_end),
            "leaf_end": local(door.leaf_end),
            "height": DOOR_HEIGHT_M,
        }
        for door in doors
    ]


# A wall is drawn as two parallel faces this far apart (meters).
_WALL_FACES_M = (0.05, 0.3)


def _has_other_face(segment: LineString, segments: list[LineString]) -> bool:
    """True when a parallel line runs along most of the segment, one wall thickness away."""
    (x1, y1), (x2, y2) = segment.coords[0], segment.coords[-1]
    ux, uy = (x2 - x1) / segment.length, (y2 - y1) / segment.length
    covered = 0.0
    for other in segments:
        (a1, b1), (a2, b2) = other.coords[0], other.coords[-1]
        offsets = [abs((a - x1) * uy - (b - y1) * ux) for a, b in ((a1, b1), (a2, b2))]
        if abs(offsets[0] - offsets[1]) > 0.02 or not (
            _WALL_FACES_M[0] <= offsets[0] <= _WALL_FACES_M[1]
        ):
            continue
        along = sorted((a - x1) * ux + (b - y1) * uy for a, b in ((a1, b1), (a2, b2)))
        covered += max(0.0, min(along[1], segment.length) - max(along[0], 0.0))
    return bool(covered >= segment.length / 2)


def _open_sides(segments: list[LineString], garages: list[Polygon]) -> list[LineString]:
    """Sides of a carport drawn as a single line: the entrance, not a wall.

    Only when most of its outline has double lines; in a plan drawn with single lines
    nothing tells the entrance from the walls.
    """
    sides: list[LineString] = []
    for garage in garages:
        band = garage.boundary.buffer(0.02)
        outline = [s for s in segments if s.within(band)]
        single = [s for s in outline if not _has_other_face(s, segments)]
        if sum(s.length for s in single) < sum(s.length for s in outline) / 2:
            sides += single
    return sides


_SAMPLES_PER_SEGMENT = 9


def _on_room_boundary(segment: LineString, boundary: Any) -> bool:
    """True when most of the segment lies inside the room-boundary band.

    Sampled points against a prepared geometry: exact intersections against the
    union of all room outlines are too slow for a sheet with thousands of lines.
    """
    if boundary is None or segment.length == 0:
        return False
    (x1, y1), (x2, y2) = segment.coords[0], segment.coords[-1]
    inside = 0
    for k in range(_SAMPLES_PER_SEGMENT):
        t = (k + 0.5) / _SAMPLES_PER_SEGMENT
        if boundary.contains(Point(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t)):
            inside += 1
    return inside >= 0.9 * _SAMPLES_PER_SEGMENT


def _wall_segments(
    segments: list[LineString],
    sheet: ArchitecturalSheet,
    boundary: Any,
) -> list[dict[str, Any]]:
    minx, miny = sheet.bounds[0], sheet.bounds[1]
    walls: list[dict[str, Any]] = []
    for segment in segments:
        if not _on_room_boundary(segment, boundary):
            continue
        (x1, y1), (x2, y2) = segment.coords[0], segment.coords[-1]
        walls.append(
            {
                "x1": _round(x1 - minx),
                "y1": _round(y1 - miny),
                "x2": _round(x2 - minx),
                "y2": _round(y2 - miny),
            }
        )
    return walls


def _whole_drawing(spaces: list[dict[str, Any]]) -> list[ArchitecturalSheet]:
    """A drawing without titled sheets is one level: the part that holds its rooms."""
    points = [v for space in spaces for v in space.get("vertices") or []]
    if not points:
        return []
    xs, ys = [float(v["x"]) for v in points], [float(v["y"]) for v in points]
    m = _ROOM_MARGIN_M
    bounds = (min(xs) - m, min(ys) - m, max(xs) + m, max(ys) + m)
    return [ArchitecturalSheet(1, "Plano completo", bounds, has_title_block=False)]


def build_model(
    entities: DxfEntities,
    spaces: list[dict[str, Any]],
) -> dict[str, Any]:
    """Return the building model for a parsed DXF (expanded blocks) and its spaces.

    ``entities`` must come from ``DxfParser.parse(..., expand_blocks=True)``.
    ``spaces`` items need ``name``, ``space_type`` and ``vertices`` ([{x, y}]) in
    drawing coordinates.
    """
    named_sheets = sorted(find_architectural_sheets(entities), key=lambda s: s.level)
    sheets = named_sheets or _whole_drawing(spaces)
    sheet_entities = [restrict_to_sheet(entities, s) for s in sheets]
    sheet_doors = [find_doors(e) for e in sheet_entities]
    sheet_segments = [
        _candidate_segments(e, s, d) for e, s, d in zip(sheet_entities, sheets, sheet_doors)
    ]
    levels: list[dict[str, Any]] = []
    room_polygons: list[list[Polygon]] = [[] for _ in sheets]
    garages: list[list[Polygon]] = [[] for _ in sheets]
    typed_rooms: list[list[tuple[Polygon, str]]] = [[] for _ in sheets]
    stairs: list[dict[str, Any]] = []
    for index, sheet in enumerate(sheets):
        minx, miny, maxx, maxy = sheet.bounds
        levels.append(
            {
                "index": index,
                "level": sheet.level,
                "title": sheet.title,
                "elevation": _round(index * FLOOR_TO_FLOOR_M),
                "ceiling_height": CEILING_HEIGHT_M,
                "width": _round(maxx - minx),
                "depth": _round(maxy - miny),
                "walls": [],
                "doors": _door_items(sheet_doors[index], sheet),
                "furniture": [],
                "spaces": [],
            }
        )

    for space in spaces:
        vertices = space.get("vertices") or []
        if len(vertices) < 3:
            continue
        pts = [(float(v["x"]), float(v["y"])) for v in vertices]
        cx = sum(p[0] for p in pts) / len(pts)
        cy = sum(p[1] for p in pts) / len(pts)
        found = _sheet_index_for((cx, cy), sheets)
        if found is None:
            continue
        index = found
        ox, oy = sheets[index].bounds[0], sheets[index].bounds[1]
        levels[index]["spaces"].append(
            {
                "name": str(space.get("name") or space.get("space_type") or "Espacio"),
                "space_type": str(space.get("space_type") or "otro"),
                "points": [[_round(x - ox), _round(y - oy)] for x, y in pts],
            }
        )
        if space.get("space_type") == "escalera":
            # Its outline includes the first tread, which is not a wall. The walls around
            # it belong to the rooms next to it.
            # Without it, the walls around the stairs would look like outer ones
            typed_rooms[index].append((Polygon(pts).buffer(0), "escalera"))
            stairs.append(
                {
                    "level": sheets[index].level,
                    "name": str(space.get("name") or ""),
                    "steps": build_steps(
                        [(x - ox, y - oy) for x, y in pts],
                        FLOOR_TO_FLOOR_M,
                        count_treads(sheet_entities[index], Polygon(pts)),
                    ),
                }
            )
            continue
        polygon = Polygon(pts)
        if polygon.is_valid and polygon.area > 0:
            room_polygons[index].append(polygon)
            typed_rooms[index].append((polygon, str(space.get("space_type") or "otro")))
            if space.get("space_type") in ("garaje", "garage"):
                garages[index].append(polygon)

    for index, sheet in enumerate(sheets):
        boundary = (
            unary_union([p.boundary for p in room_polygons[index]]).buffer(WALL_MATCH_TOLERANCE_M)
            if room_polygons[index]
            else None
        )
        if boundary is not None:
            shapely.prepare(boundary)
        levels[index]["furniture"] = _furniture_items(
            find_furniture(sheet_entities[index]), room_polygons[index], sheet
        )
        open_sides = {s.wkb for s in _open_sides(sheet_segments[index], garages[index])}
        walls = [s for s in sheet_segments[index] if s.wkb not in open_sides]
        levels[index]["walls"] = join_faces(_wall_segments(walls, sheet, boundary))
        minx, miny = sheet.bounds[0], sheet.bounds[1]
        levels[index]["windows"] = [
            {
                **window,
                "start": [_round(window["start"][0] - minx), _round(window["start"][1] - miny)],
                "end": [_round(window["end"][0] - minx), _round(window["end"][1] - miny)],
            }
            for window in find_windows(sheet_segments[index], typed_rooms[index])
        ]

    return {
        "units": "m",
        "standards": {
            "ceiling_height_m": CEILING_HEIGHT_M,
            "slab_thickness_m": SLAB_THICKNESS_M,
            "wall_thickness_m": WALL_THICKNESS_M,
            "source": "Republica Dominicana, vivienda residencial estandar",
        },
        "levels": levels,
        "stairs": stairs,
        "limitations": [
            *(
                []
                if named_sheets
                else [
                    "El plano no nombra sus niveles (\"PLANTA ARQUITECTONICA NIVEL 1\"): "
                    "todo se muestra como un solo piso."
                ]
            ),
            "Altura libre y espesor de losa son valores estandar, no leidos del plano.",
            "Muros: lineas sobre el contorno de cada espacio detectado; "
            "muros sin espacio asociado no se dibujan.",
            "Puertas: se reconocen por su hoja y su arco de giro; altura estandar. "
            "Ventanas: lineas de vidrio en los muros exteriores; antepecho y altura estandar.",
            "Muebles: solo los dibujados como bloques; volumen simple con altura estandar.",
            "Escaleras: el sentido de subida es supuesto."
            if stairs
            else "Escaleras no identificadas en este plano.",
        ],
    }


def _sheet_index_for(point: tuple[float, float], sheets: list[ArchitecturalSheet]) -> int | None:
    for index, sheet in enumerate(sheets):
        minx, miny, maxx, maxy = sheet.bounds
        if minx - 0.5 <= point[0] <= maxx + 0.5 and miny - 0.5 <= point[1] <= maxy + 0.5:
            return index
    return None
