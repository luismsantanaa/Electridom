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

from shapely.geometry import Polygon

from app.services.dxf.architectural_sheets import (
    select_architectural_entities,
    touches_sheet_edge,
)
from app.services.dxf.carport import find_carports
from app.services.dxf.doors import close_doorways, find_doors
from app.services.dxf.furniture import (
    Furniture,
    confirm_beds,
    find_furniture,
    merge_counters,
    without_furniture,
)
from app.services.dxf.parser import DxfEntities, DxfParser, TextEntity, detect_scale
from app.services.dxf.polygon_builder import PolygonBuilder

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


def _build_space_polygons(
    builder: PolygonBuilder,
    entities: DxfEntities,
    scale: float,
    furniture: list[Furniture],
) -> list[Any]:
    """Build the closed polygons of a drawing without noise arcs, slivers or wall outlines.

    Doors are shut first: an open doorway would join two rooms into one. Fixtures are
    removed, so a tub or a stove against the wall stays inside its room.
    """
    doors = find_doors(entities, scale)
    if doors:
        logger.info("Closed %d doorways", len(doors))
    shut = close_doorways(
        without_furniture(_drop_noise_arcs(entities), furniture),
        doors,
        scale,
    )
    polygons = builder.build_polygons(shut, scale=scale)
    rooms = _drop_wall_outlines(_drop_sliver_artifacts(polygons))
    rooms = merge_counters(_fill_furniture_holes(rooms), furniture)
    return rooms + find_carports(shut, furniture, rooms, scale)


@dataclass
class DxfSpaceInput:
    """Everything the space classifier needs from a DXF drawing."""

    entities: DxfEntities
    polygons: list[Any]
    texts: list[TextEntity]
    scale: float
    architectural_levels: list[int] = field(default_factory=list)
    furniture: list[Furniture] = field(default_factory=list)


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
    full = parser.parse(file_path, expand_blocks=True)
    full_scale = detect_scale(full)
    scale = scale_override if scale_override != 1.0 else full_scale

    sheets = select_architectural_entities(full)
    if sheets:
        polygons: list[Any] = []
        texts: list[TextEntity] = []
        furniture: list[Furniture] = []
        for sheet, sheet_entities in sheets:
            logger.info("DXF level %s detected on sheet %s", sheet.level, sheet.bounds)
            sheet_furniture = find_furniture(sheet_entities, scale)
            sheet_polygons = _build_space_polygons(
                builder,
                sheet_entities,
                scale,
                sheet_furniture,
            )
            for polygon in sheet_polygons:
                if not touches_sheet_edge(polygon.bounds, sheet):
                    polygons.append(polygon)
            texts.extend(sheet_entities.texts)
            furniture.extend(sheet_furniture)
        return DxfSpaceInput(
            entities=full,
            polygons=polygons,
            texts=texts,
            scale=scale,
            architectural_levels=[sheet.level for sheet, _ in sheets],
            furniture=confirm_beds(furniture, polygons, texts),
        )

    # No architectural title: keep the top-level linework detection.
    top_level = parser.parse(file_path)
    top_scale = scale_override if scale_override != 1.0 else detect_scale(top_level)
    top_furniture = find_furniture(full, top_scale)
    top_polygons = _build_space_polygons(builder, top_level, top_scale, top_furniture)
    return DxfSpaceInput(
        entities=top_level,
        polygons=top_polygons,
        texts=top_level.texts,
        scale=top_scale,
        furniture=confirm_beds(top_furniture, top_polygons, top_level.texts),
    )
