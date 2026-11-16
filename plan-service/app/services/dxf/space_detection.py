"""DXF space detection input, shared by the processing task and the orchestrator.

For drawings with architectural sheets, each level ("PL. ARQUITECTONICA NIVEL N") is
detected on its own sheet only, so a room is never detected once per sheet. Drawings
without such titles keep the top-level linework detection.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import Any

from app.services.dxf.architectural_sheets import (
    select_architectural_entities,
    touches_sheet_edge,
)
from app.services.dxf.parser import DxfEntities, DxfParser, TextEntity, detect_scale
from app.services.dxf.polygon_builder import PolygonBuilder

logger = logging.getLogger(__name__)


@dataclass
class DxfSpaceInput:
    """Everything the space classifier needs from a DXF drawing."""

    entities: DxfEntities
    polygons: list[Any]
    texts: list[TextEntity]
    scale: float
    architectural_levels: list[int] = field(default_factory=list)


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
        for sheet, sheet_entities in sheets:
            logger.info("DXF level %s detected on sheet %s", sheet.level, sheet.bounds)
            for polygon in builder.build_polygons(sheet_entities, scale=scale):
                if not touches_sheet_edge(polygon.bounds, sheet):
                    polygons.append(polygon)
            texts.extend(sheet_entities.texts)
        return DxfSpaceInput(
            entities=full,
            polygons=polygons,
            texts=texts,
            scale=scale,
            architectural_levels=[sheet.level for sheet, _ in sheets],
        )

    # No architectural title: keep the top-level linework detection.
    top_level = parser.parse(file_path)
    top_scale = scale_override if scale_override != 1.0 else detect_scale(top_level)
    return DxfSpaceInput(
        entities=top_level,
        polygons=builder.build_polygons(top_level, scale=top_scale),
        texts=top_level.texts,
        scale=top_scale,
    )
