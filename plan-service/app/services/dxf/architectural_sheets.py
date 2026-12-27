"""Select the architectural floor plan of each level in a multi-sheet DXF drawing.

A sheet is a *drawing island*: linework connected to itself and separated from the
other sheets by empty space. Each architectural level is an island that contains a
title such as "PL. ARQUITECTONICA NIVEL 1". Only that island's geometry is used for
space detection, so the same room is never detected once per sheet.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, replace
from typing import Any

from shapely.geometry import LineString, Point
from shapely.strtree import STRtree

from app.services.dxf.parser import DxfEntities, TextEntity

# Sheets are separated by more empty space (meters) than this gap.
ISLAND_GAP = 1.0

# Normalized (accent-free, upper-case) title of an architectural floor plan.
_ARCH_TITLE_RE = re.compile(r"ARQUITECTONIC\w*\s+NIVEL\s*(\d+)")

_BBOX_MARGIN = 0.1


@dataclass(frozen=True)
class ArchitecturalSheet:
    """One architectural level and the drawing island that holds its plan."""

    level: int
    title: str
    bounds: tuple[float, float, float, float]  # minx, miny, maxx, maxy
    has_title_block: bool = True


def _normalize(text: str) -> str:
    decomposed = unicodedata.normalize("NFKD", text)
    stripped = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return re.sub(r"\s+", " ", stripped).upper().strip()


def _segments(entities: DxfEntities) -> list[LineString]:
    segments: list[LineString] = []
    for line in entities.lines:
        if line.start != line.end:
            segments.append(LineString([line.start, line.end]))
    for poly in entities.polylines:
        pts = poly.points
        segments.extend(LineString([a, b]) for a, b in zip(pts, pts[1:]) if a != b)
    return segments


def _island_labels(segments: list[LineString], tree: STRtree) -> list[int]:
    """Union-find over segments that lie within ISLAND_GAP of each other."""
    parent = list(range(len(segments)))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for i, segment in enumerate(segments):
        for j in tree.query(segment, predicate="dwithin", distance=ISLAND_GAP):
            j = int(j)
            if j != i:
                root_i, root_j = find(i), find(j)
                if root_i != root_j:
                    parent[root_i] = root_j
    return [find(i) for i in range(len(segments))]


def find_architectural_sheets(entities: DxfEntities) -> list[ArchitecturalSheet]:
    """Locate one architectural sheet per level, using the first title of each level."""
    titles: list[tuple[int, str, TextEntity]] = []
    for text in entities.texts:
        match = _ARCH_TITLE_RE.search(_normalize(text.content))
        if match:
            titles.append((int(match.group(1)), text.content.strip(), text))
    if not titles:
        return []

    segments = _segments(entities)
    if not segments:
        return []
    tree = STRtree(segments)
    labels = _island_labels(segments, tree)

    sheets: list[ArchitecturalSheet] = []
    seen_levels: set[int] = set()
    for level, title, text in titles:
        if level in seen_levels:
            continue
        nearest = int(tree.nearest(Point(text.position)))
        island = labels[nearest]
        members = [segments[i] for i, label in enumerate(labels) if label == island]
        minx = min(s.bounds[0] for s in members)
        miny = min(s.bounds[1] for s in members)
        maxx = max(s.bounds[2] for s in members)
        maxy = max(s.bounds[3] for s in members)
        sheets.append(ArchitecturalSheet(level, title, (minx, miny, maxx, maxy)))
        seen_levels.add(level)
    return sheets


def _inside(point: tuple[float, float], bounds: tuple[float, float, float, float]) -> bool:
    minx, miny, maxx, maxy = bounds
    return (
        minx - _BBOX_MARGIN <= point[0] <= maxx + _BBOX_MARGIN
        and miny - _BBOX_MARGIN <= point[1] <= maxy + _BBOX_MARGIN
    )


def restrict_to_sheet(entities: DxfEntities, sheet: ArchitecturalSheet) -> DxfEntities:
    """Keep only the geometry and text whose anchor point lies inside the sheet bounds."""
    b = sheet.bounds

    def centroid(points: list[tuple[float, float]]) -> tuple[float, float]:
        return (
            sum(p[0] for p in points) / len(points),
            sum(p[1] for p in points) / len(points),
        )

    return replace(
        entities,
        lines=[
            line
            for line in entities.lines
            if _inside(((line.start[0] + line.end[0]) / 2, (line.start[1] + line.end[1]) / 2), b)
        ],
        polylines=[
            poly
            for poly in entities.polylines
            if poly.points and _inside(centroid(poly.points), b)
        ],
        arcs=[arc for arc in entities.arcs if _inside(arc.center, b)],
        circles=[circle for circle in entities.circles if _inside(circle.center, b)],
        texts=[text for text in entities.texts if _inside(text.position, b)],
        dimensions=[dim for dim in entities.dimensions if _inside(dim.position, b)],
        ellipses=[ellipse for ellipse in entities.ellipses if _inside(ellipse.center, b)],
        splines=[],
        hatches=[],
        blocks=[],
    )


def touches_sheet_edge(
    polygon_bounds: tuple[float, float, float, float],
    sheet: ArchitecturalSheet,
    tolerance: float = 0.3,
) -> bool:
    """True when a polygon reaches the outer edge of its sheet.

    Margins between the sheet frame and the building are closed shapes that touch the
    sheet edge; they are not rooms.
    """
    minx, miny, maxx, maxy = sheet.bounds
    pminx, pminy, pmaxx, pmaxy = polygon_bounds
    return (
        pminx - minx <= tolerance
        or maxx - pmaxx <= tolerance
        or pminy - miny <= tolerance
        or maxy - pmaxy <= tolerance
    )


def select_architectural_entities(
    entities: DxfEntities,
) -> list[tuple[ArchitecturalSheet, DxfEntities]]:
    """Return one (sheet, entities) pair per architectural level; empty when none is found."""
    return [
        (sheet, restrict_to_sheet(entities, sheet)) for sheet in find_architectural_sheets(entities)
    ]


def sheet_summary(sheets: list[tuple[ArchitecturalSheet, Any]]) -> list[dict[str, Any]]:
    """Plain representation for logs and diagnostics."""
    return [
        {"level": sheet.level, "title": sheet.title, "bounds": sheet.bounds}
        for sheet, _ in sheets
    ]
