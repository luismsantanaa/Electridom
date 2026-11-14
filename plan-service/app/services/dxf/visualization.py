"""Drawing visualization service — converts parsed DXF/PDF entities to JSON for frontend rendering.

This module bridges the gap between the existing DXF/PDF parsers and a Canvas 2D
frontend renderer. It produces a normalized JSON structure that the React
DrawingViewer component can consume directly.
"""

from __future__ import annotations

import logging
import math
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

from app.services.dxf.parser import (
    ArcEntity,
    DxfEntities,
    DxfParser,
    InsertEntity,
    LineEntity,
    PolylineEntity,
    TextEntity,
    aci_to_hex,
)
from app.services.pdf.vector_parser import PdfVectorParser

logger = logging.getLogger(__name__)

@dataclass
class DrawingLayer:
    """A named layer with display properties."""

    name: str
    color: str
    visible: bool = True


@dataclass
class DrawingLine:
    """A line segment for frontend rendering."""

    type: str  # "LINE"
    x1: float
    y1: float
    x2: float
    y2: float
    layer: str = "0"
    color: str = "#ffffff"


@dataclass
class DrawingArc:
    """An arc for frontend rendering."""

    type: str  # "ARC"
    cx: float
    cy: float
    radius: float
    start_angle: float
    end_angle: float
    layer: str = "0"
    color: str = "#ffffff"


@dataclass
class DrawingPolyline:
    """A polyline for frontend rendering."""

    type: str  # "POLYLINE"
    points: list[list[float]]
    closed: bool = False
    layer: str = "0"
    color: str = "#ffffff"


@dataclass
class DrawingText:
    """A text label for frontend rendering."""

    type: str  # "TEXT"
    content: str
    x: float
    y: float
    height: float = 2.5
    rotation: float = 0.0
    origin_x: str = "left"
    origin_y: str = "bottom"
    layer: str = "0"
    color: str = "#ffffff"


@dataclass
class DrawingCircle:
    """A circle for frontend rendering."""

    type: str  # "CIRCLE"
    cx: float
    cy: float
    radius: float
    layer: str = "0"
    color: str = "#ffffff"


@dataclass
class DrawingEllipse:
    """An ellipse for frontend rendering."""

    type: str  # "ELLIPSE"
    cx: float
    cy: float
    rx: float
    ry: float
    rotation: float = 0.0
    layer: str = "0"
    color: str = "#ffffff"


@dataclass
class DrawingSpline:
    """A B-spline curve for frontend rendering."""

    type: str  # "SPLINE"
    control_points: list[list[float]]
    knots: list[float] = field(default_factory=list)
    degree: int = 3
    layer: str = "0"
    color: str = "#ffffff"


@dataclass
class DrawingHatch:
    """A hatch boundary for frontend rendering."""

    type: str  # "HATCH"
    boundaries: list[list[list[float]]]
    layer: str = "0"
    color: str = "#ffffff"
    fill_color: str = "#333333"


@dataclass
class DrawingInsert:
    """A block reference for frontend rendering."""

    type: str  # "INSERT"
    name: str
    x: float
    y: float
    scale_x: float = 1.0
    scale_y: float = 1.0
    rotation: float = 0.0
    layer: str = "0"
    color: str = "#ffffff"


@dataclass
class DrawingDimension:
    """A dimension annotation for frontend rendering."""

    type: str  # "DIMENSION"
    text: str
    x: float
    y: float
    def_x: float
    def_y: float
    layer: str = "0"
    color: str = "#ffffff"


@dataclass
class DrawingData:
    """Complete drawing data structure for frontend rendering.

    This is the JSON-serializable payload sent to the React DrawingViewer.
    """

    layers: list[dict[str, Any]]
    entities: list[dict[str, Any]]
    extents: dict[str, list[float]]
    units: str
    dxf_version: str
    entity_count: int


def _style_of(entity: Any, layer_colors: dict[str, str]) -> dict[str, Any]:
    """Resolve the layer and display color of a parsed DXF entity.

    ACI 0 (BYBLOCK) and 256 (BYLAYER) inherit the color of their layer.
    """
    layer = str(getattr(entity, "layer", "0") or "0")
    true_color = getattr(entity, "true_color", None)
    if true_color is not None:
        color = f"#{int(true_color):06x}"
    else:
        aci = int(getattr(entity, "color", 256))
        if aci in (0, 256):
            color = layer_colors.get(layer, "#ffffff")
        else:
            color = aci_to_hex(aci)
    # Pure black is invisible on the dark viewer background; CAD draws it white.
    if color == "#000000":
        color = "#ffffff"
    return {"layer": layer, "color": color}


def _format_dimension_text(text: str) -> str:
    """Format raw numeric dimension text (e.g. 3.4999999999999005) to two decimals."""
    try:
        return f"{float(text):.2f}"
    except ValueError:
        return text


def convert_dxf_to_drawing_data(entities: DxfEntities) -> DrawingData:
    """Convert parsed DXF entities to the DrawingData format for frontend rendering.

    Args:
        entities: Parsed DXF entities from DxfParser.

    Returns:
        A DrawingData instance ready for JSON serialization.
    """
    drawing_entities: list[dict[str, Any]] = []
    layer_colors = {str(layer["name"]): str(layer["color"]) for layer in entities.metadata.layers}

    # Lines
    for line in entities.lines:
        drawing_entities.append(
            asdict(
                DrawingLine(
                    type="LINE",
                    x1=line.start[0],
                    y1=line.start[1],
                    x2=line.end[0],
                    y2=line.end[1],
                    **_style_of(line, layer_colors),
                )
            )
        )

    # Polylines
    for poly in entities.polylines:
        points = [[p[0], p[1]] for p in poly.points]
        drawing_entities.append(
            asdict(
                DrawingPolyline(
                    type="POLYLINE",
                    points=points,
                    closed=poly.is_closed,
                    **_style_of(poly, layer_colors),
                )
            )
        )

    # Arcs
    for arc in entities.arcs:
        drawing_entities.append(
            asdict(
                DrawingArc(
                    type="ARC",
                    cx=arc.center[0],
                    cy=arc.center[1],
                    radius=arc.radius,
                    start_angle=arc.start_angle,
                    end_angle=arc.end_angle,
                    **_style_of(arc, layer_colors),
                )
            )
        )

    # Texts
    for text in entities.texts:
        drawing_entities.append(
            asdict(
                DrawingText(
                    type="TEXT",
                    content=text.content,
                    x=text.position[0],
                    y=text.position[1],
                    height=text.height,
                    rotation=text.rotation,
                    origin_x=text.origin_x,
                    origin_y=text.origin_y,
                    **_style_of(text, layer_colors),
                )
            )
        )

    # Dimensions
    for dim in entities.dimensions:
        drawing_entities.append(
            asdict(
                DrawingDimension(
                    type="DIMENSION",
                    text=_format_dimension_text(dim.measurement_text),
                    x=dim.position[0],
                    y=dim.position[1],
                    def_x=dim.def_point[0],
                    def_y=dim.def_point[1],
                    **_style_of(dim, layer_colors),
                )
            )
        )

    # Block inserts
    for insert in entities.blocks:
        drawing_entities.append(
            asdict(
                DrawingInsert(
                    type="INSERT",
                    name=insert.name,
                    x=insert.insert_point[0],
                    y=insert.insert_point[1],
                    scale_x=insert.scale,
                    scale_y=insert.scale,
                    **_style_of(insert, layer_colors),
                )
            )
        )

    # Circles
    for circle in entities.circles:
        drawing_entities.append(
            asdict(
                DrawingCircle(
                    type="CIRCLE",
                    cx=circle.center[0],
                    cy=circle.center[1],
                    radius=circle.radius,
                    **_style_of(circle, layer_colors),
                )
            )
        )

    # Ellipses: approximated as a polyline with 72 segments
    for ellipse in entities.ellipses:
        cx, cy = ellipse.center
        mx, my = ellipse.major_axis
        a = math.sqrt(mx * mx + my * my)  # semi-major axis length
        b = a * ellipse.ratio  # semi-minor axis length
        angle = math.atan2(my, mx)  # rotation angle

        start = ellipse.start_param if abs(ellipse.start_param) > 1e-9 else 0.0
        end = ellipse.end_param if abs(ellipse.end_param - 2 * math.pi) > 1e-9 else 2 * math.pi
        segments = 72
        step = (end - start) / segments
        points = []
        for i in range(segments + 1):
            t = start + i * step
            ex = a * math.cos(t)
            ey = b * math.sin(t)
            rx = cx + ex * math.cos(angle) - ey * math.sin(angle)
            ry = cy + ex * math.sin(angle) + ey * math.cos(angle)
            points.append([rx, ry])

        drawing_entities.append(
            asdict(
                DrawingPolyline(
                    type="POLYLINE",
                    points=points,
                    closed=abs(end - start - 2 * math.pi) < 1e-6,
                    **_style_of(ellipse, layer_colors),
                )
            )
        )

    # Splines: fit points when available, otherwise approximate from control points
    for spline in entities.splines:
        if len(spline.fit_points) >= 2:
            points = [[p[0], p[1]] for p in spline.fit_points]
        elif len(spline.control_points) >= 2:
            points = _approximate_spline(
                spline.control_points, spline.knots, spline.degree
            )
        else:
            continue

        drawing_entities.append(
            asdict(
                DrawingPolyline(
                    type="POLYLINE",
                    points=points,
                    closed=False,
                    **_style_of(spline, layer_colors),
                )
            )
        )

    # Hatches: boundary outlines only
    for hatch in entities.hatches:
        for boundary in hatch.boundaries:
            if len(boundary) >= 3:
                points = [[p[0], p[1]] for p in boundary]
                drawing_entities.append(
                    asdict(
                        DrawingPolyline(
                            type="POLYLINE",
                            points=points,
                            closed=True,
                            **_style_of(hatch, layer_colors),
                        )
                    )
                )
    # Build extents
    extents_min = list(entities.metadata.extents_min)
    extents_max = list(entities.metadata.extents_max)

    # If extents are unset (0,0)-(0,0), compute from entities
    if extents_min == [0.0, 0.0] and extents_max == [0.0, 0.0]:
        all_x: list[float] = []
        all_y: list[float] = []
        for line in entities.lines:
            all_x.extend([line.start[0], line.end[0]])
            all_y.extend([line.start[1], line.end[1]])
        for poly in entities.polylines:
            for p in poly.points:
                all_x.append(p[0])
                all_y.append(p[1])
        for arc in entities.arcs:
            all_x.extend([
                arc.center[0] - arc.radius,
                arc.center[0] + arc.radius,
            ])
            all_y.extend([
                arc.center[1] - arc.radius,
                arc.center[1] + arc.radius,
            ])
        for circle in entities.circles:
            all_x.extend([
                circle.center[0] - circle.radius,
                circle.center[0] + circle.radius,
            ])
            all_y.extend([
                circle.center[1] - circle.radius,
                circle.center[1] + circle.radius,
            ])
        for ellipse in entities.ellipses:

            a = math.sqrt(
                ellipse.major_axis[0] ** 2 + ellipse.major_axis[1] ** 2
            )
            b = a * ellipse.ratio
            all_x.extend([ellipse.center[0] - a, ellipse.center[0] + a])
            all_y.extend([ellipse.center[1] - b, ellipse.center[1] + b])
        for spline in entities.splines:
            for p in spline.control_points:
                all_x.append(p[0])
                all_y.append(p[1])
            for p in spline.fit_points:
                all_x.append(p[0])
                all_y.append(p[1])
        for hatch in entities.hatches:
            for boundary in hatch.boundaries:
                for p in boundary:
                    all_x.append(p[0])
                    all_y.append(p[1])
        for text in entities.texts:
            all_x.append(text.position[0])
            all_y.append(text.position[1])

        if all_x and all_y:
            extents_min = [min(all_x), min(all_y)]
            extents_max = [max(all_x), max(all_y)]

    return DrawingData(
        layers=entities.metadata.layers or [{"name": "0", "color": "#ffffff", "visible": True}],
        entities=drawing_entities,
        extents={"min": extents_min, "max": extents_max},
        units=entities.metadata.units,
        dxf_version=entities.metadata.dxf_version,
        entity_count=len(drawing_entities),
    )


def _approximate_spline(
    control_points: list[tuple[float, float]],
    knots: list[float],
    degree: int,
    segments: int = 50,
) -> list[list[float]]:
    """Approximate a B-spline curve with polyline segments using de Boor's algorithm.

    This is a simplified implementation for visualization purposes.
    For production use, consider using ezdxf's built-in spline tessellation.
    """
    if len(control_points) < 2:
        return [[p[0], p[1]] for p in control_points]

    # Simple approach: use control points as approximation
    # For a better approximation, we'd implement full de Boor's algorithm
    points: list[list[float]] = []

    if len(control_points) == 2:
        # Linear
        points = [[p[0], p[1]] for p in control_points]
    elif len(control_points) == 3:
        # Quadratic Bezier
        p0, p1, p2 = control_points
        for i in range(segments + 1):
            t = i / segments
            mt = 1 - t
            x = mt * mt * p0[0] + 2 * mt * t * p1[0] + t * t * p2[0]
            y = mt * mt * p0[1] + 2 * mt * t * p1[1] + t * t * p2[1]
            points.append([x, y])
    elif len(control_points) >= 4:
        # Cubic Bezier (use first 4 control points)
        p0, p1, p2, p3 = control_points[:4]
        for i in range(segments + 1):
            t = i / segments
            mt = 1 - t
            x = (
                mt * mt * mt * p0[0]
                + 3 * mt * mt * t * p1[0]
                + 3 * mt * t * t * p2[0]
                + t * t * t * p3[0]
            )
            y = (
                mt * mt * mt * p0[1]
                + 3 * mt * mt * t * p1[1]
                + 3 * mt * t * t * p2[1]
                + t * t * t * p3[1]
            )
            points.append([x, y])

    return points


def convert_pdf_to_drawing_data(
    file_path: str,
    scale: float = 1.0,
) -> DrawingData:
    """Convert a PDF file to DrawingData for frontend rendering.

    This extracts vector paths (lines, curves) and text from the PDF,
    then normalizes them into the same DrawingData format used for DXF.

    Args:
        file_path: Path to the PDF file on disk.
        scale: Scale factor to convert PDF points to real-world units.

    Returns:
        A DrawingData instance ready for JSON serialization.
    """
    path = Path(file_path)
    if not path.exists():
        raise FileNotFoundError(f"PDF file not found: {file_path}")

    try:
        import pymupdf
    except ImportError:
        import fitz as pymupdf

    doc = pymupdf.open(str(path))
    drawing_entities: list[dict[str, Any]] = []
    all_x: list[float] = []
    all_y: list[float] = []

    try:
        for page_index, page in enumerate(doc):
            x_offset = page_index * float(page.rect.width) * 1.1

            # Extract vector paths
            for path_data in page.get_drawings():
                for item in path_data.get("items", []):
                    if not item:
                        continue

                    kind = item[0]

                    if kind == "l" and len(item) >= 3:
                        p1, p2 = item[1], item[2]
                        x1 = float(p1.x) + x_offset
                        y1 = float(p1.y)
                        x2 = float(p2.x) + x_offset
                        y2 = float(p2.y)
                        drawing_entities.append(
                            asdict(
                                DrawingLine(
                                    type="LINE",
                                    x1=x1 * scale,
                                    y1=y1 * scale,
                                    x2=x2 * scale,
                                    y2=y2 * scale,
                                )
                            )
                        )
                        all_x.extend([x1 * scale, x2 * scale])
                        all_y.extend([y1 * scale, y2 * scale])

                    elif kind == "c" and len(item) >= 5:
                        # Cubic Bezier → approximate with line segments
                        p1, p2, p3, p4 = item[1], item[2], item[3], item[4]
                        points = _tessellate_bezier(
                            (float(p1.x) + x_offset, float(p1.y)),
                            (float(p2.x) + x_offset, float(p2.y)),
                            (float(p3.x) + x_offset, float(p3.y)),
                            (float(p4.x) + x_offset, float(p4.y)),
                        )
                        if len(points) >= 2:
                            for i in range(len(points) - 1):
                                drawing_entities.append(
                                    asdict(
                                        DrawingLine(
                                            type="LINE",
                                            x1=points[i][0] * scale,
                                            y1=points[i][1] * scale,
                                            x2=points[i + 1][0] * scale,
                                            y2=points[i + 1][1] * scale,
                                        )
                                    )
                                )
                            all_x.extend(p[0] * scale for p in points)
                            all_y.extend(p[1] * scale for p in points)

            # Extract text
            for block in page.get_text("blocks"):
                if len(block) < 5:
                    continue
                x0, y0, x1, y1, content = block[0], block[1], block[2], block[3], block[4]
                if not isinstance(content, str) or not content.strip():
                    continue
                cx = ((x0 + x1) / 2.0 + x_offset) * scale
                cy = ((y0 + y1) / 2.0) * scale
                drawing_entities.append(
                    asdict(
                        DrawingText(
                            type="TEXT",
                            content=content.strip(),
                            x=cx,
                            y=cy,
                            height=max(2.0, (y1 - y0) * scale * 0.8),
                        )
                    )
                )
                all_x.append(cx)
                all_y.append(cy)
    finally:
        doc.close()

    # Compute extents
    if all_x and all_y:
        extents_min = [min(all_x), min(all_y)]
        extents_max = [max(all_x), max(all_y)]
    else:
        extents_min = [0.0, 0.0]
        extents_max = [100.0, 100.0]

    logger.info(
        "Converted PDF '%s' to drawing data: %d entities",
        path.name,
        len(drawing_entities),
    )

    return DrawingData(
        layers=[{"name": "0", "color": "#ffffff", "visible": True}],
        entities=drawing_entities,
        extents={"min": extents_min, "max": extents_max},
        units="points" if scale == 1.0 else "meters",
        dxf_version="PDF",
        entity_count=len(drawing_entities),
    )


def _tessellate_bezier(
    p1: tuple[float, float],
    p2: tuple[float, float],
    p3: tuple[float, float],
    p4: tuple[float, float],
    tolerance: float = 0.5,
    max_depth: int = 8,
) -> list[tuple[float, float]]:
    """Tessellate a cubic Bezier curve into line segments using De Casteljau."""
    if max_depth <= 0:
        return [p1, p4]

    # Flatness test
    if _bezier_is_flat(p1, p2, p3, p4, tolerance):
        return [p1, p4]

    # Subdivide at t=0.5
    m12 = _midpoint(p1, p2)
    m23 = _midpoint(p2, p3)
    m34 = _midpoint(p3, p4)
    m123 = _midpoint(m12, m23)
    m234 = _midpoint(m23, m34)
    m = _midpoint(m123, m234)

    left = _tessellate_bezier(p1, m12, m123, m, tolerance, max_depth - 1)
    right = _tessellate_bezier(m, m234, m34, p4, tolerance, max_depth - 1)

    return left + right[1:]  # avoid duplicate midpoint


def _midpoint(
    a: tuple[float, float], b: tuple[float, float]
) -> tuple[float, float]:
    return ((a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0)


def _bezier_is_flat(
    p1: tuple[float, float],
    p2: tuple[float, float],
    p3: tuple[float, float],
    p4: tuple[float, float],
    tolerance: float,
) -> bool:
    """Check if control polygon is close to the chord p1-p4."""
    return (
        _point_line_distance(p2, p1, p4) <= tolerance
        and _point_line_distance(p3, p1, p4) <= tolerance
    )


def _point_line_distance(
    point: tuple[float, float],
    line_start: tuple[float, float],
    line_end: tuple[float, float],
) -> float:
    """Perpendicular distance from a point to a line segment."""
    px, py = point
    x1, y1 = line_start
    x2, y2 = line_end
    dx = x2 - x1
    dy = y2 - y1
    length_sq = dx * dx + dy * dy
    if length_sq == 0:
        return math.sqrt((px - x1) ** 2 + (py - y1) ** 2)
    t = max(0.0, min(1.0, ((px - x1) * dx + (py - y1) * dy) / length_sq))
    proj_x = x1 + t * dx
    proj_y = y1 + t * dy
    return math.sqrt((px - proj_x) ** 2 + (py - proj_y) ** 2)