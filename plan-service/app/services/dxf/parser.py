"""DXF parser — extracts entities from DXF files using ezdxf."""

from __future__ import annotations

import logging
import math
from collections.abc import Iterable, Iterator
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any

import ezdxf
from ezdxf.colors import aci2rgb
from ezdxf.tools.text import plain_mtext

logger = logging.getLogger(__name__)

# INSUNITS header values to meters conversion factor.
_UNIT_SCALE_TO_METERS = {
    0: 1.0,  # unitless
    1: 0.0254,  # inches
    2: 0.3048,  # feet
    3: 1609.344,  # miles
    4: 0.001,  # millimeters
    5: 0.01,  # centimeters
    6: 1.0,  # meters
    7: 1000.0,  # kilometers
    8: 2.54e-5,  # microinches
    9: 2.54e-8,  # mils
    10: 0.9144,  # yards
    11: 0.3048,  # angstroms (fallback to feet scale, rarely used)
    12: 1.0e-10,  # nanometers
    13: 1.0e-6,  # microns
    14: 0.0254,  # decimeters (fallback)
    15: 0.1,  # decimeters to meters
}

_UNIT_NAME = {
    0: "unknown",
    1: "inches",
    2: "feet",
    3: "miles",
    4: "millimeters",
    5: "centimeters",
    6: "meters",
    7: "kilometers",
    8: "microinches",
    9: "mils",
    10: "yards",
    11: "angstroms",
    12: "nanometers",
    13: "microns",
    14: "decimeters",
    15: "decimeters",
}


@dataclass
class PolylineEntity:
    """A lightweight polyline entity."""
    block: int | None = field(default=None, kw_only=True)  # index in DxfEntities.block_refs
    layer: str = field(default="0", kw_only=True)
    color: int = field(default=256, kw_only=True)  # raw ACI index; 256 = BYLAYER
    true_color: int | None = field(default=None, kw_only=True)  # explicit RGB, wins over ACI

    points: list[tuple[float, float]]
    is_closed: bool
    has_arc: bool


@dataclass
class LineEntity:
    """A straight line segment."""
    block: int | None = field(default=None, kw_only=True)  # index in DxfEntities.block_refs
    layer: str = field(default="0", kw_only=True)
    color: int = field(default=256, kw_only=True)  # raw ACI index; 256 = BYLAYER
    true_color: int | None = field(default=None, kw_only=True)  # explicit RGB, wins over ACI

    start: tuple[float, float]
    end: tuple[float, float]


@dataclass
class ArcEntity:
    """A circular arc."""
    block: int | None = field(default=None, kw_only=True)  # index in DxfEntities.block_refs
    layer: str = field(default="0", kw_only=True)
    color: int = field(default=256, kw_only=True)  # raw ACI index; 256 = BYLAYER
    true_color: int | None = field(default=None, kw_only=True)  # explicit RGB, wins over ACI

    center: tuple[float, float]
    radius: float
    start_angle: float
    end_angle: float


@dataclass
class TextEntity:
    """A text label."""
    layer: str = field(default="0", kw_only=True)
    color: int = field(default=256, kw_only=True)  # raw ACI index; 256 = BYLAYER
    true_color: int | None = field(default=None, kw_only=True)  # explicit RGB, wins over ACI
    height: float = field(default=2.5, kw_only=True)  # real text height in drawing units
    rotation: float = field(default=0.0, kw_only=True)  # degrees, counter-clockwise (CAD)
    origin_x: str = field(default="left", kw_only=True)  # left | center | right
    origin_y: str = field(default="bottom", kw_only=True)  # top | center | bottom

    content: str
    position: tuple[float, float]
    text_type: str  # "TEXT" or "MTEXT"


@dataclass
class DimensionEntity:
    """A dimension annotation."""
    layer: str = field(default="0", kw_only=True)
    color: int = field(default=256, kw_only=True)  # raw ACI index; 256 = BYLAYER
    true_color: int | None = field(default=None, kw_only=True)  # explicit RGB, wins over ACI

    # Points measured by a linear dimension, its direction and its value (drawing units).
    start: tuple[float, float] | None = field(default=None, kw_only=True)
    end: tuple[float, float] | None = field(default=None, kw_only=True)
    angle: float = field(default=0.0, kw_only=True)
    value: float | None = field(default=None, kw_only=True)

    measurement_text: str
    position: tuple[float, float]
    def_point: tuple[float, float]


@dataclass
class InsertEntity:
    """A block insert reference."""
    layer: str = field(default="0", kw_only=True)
    color: int = field(default=256, kw_only=True)  # raw ACI index; 256 = BYLAYER
    true_color: int | None = field(default=None, kw_only=True)  # explicit RGB, wins over ACI

    name: str
    insert_point: tuple[float, float]
    scale: float


@dataclass
class BlockRef:
    """A block reference replaced by its contents; entities point to it with ``block``."""

    name: str
    parent: int | None  # reference this one is nested in
    rotation: float  # degrees


@dataclass
class CircleEntity:
    """A circle."""
    block: int | None = field(default=None, kw_only=True)  # index in DxfEntities.block_refs
    layer: str = field(default="0", kw_only=True)
    color: int = field(default=256, kw_only=True)  # raw ACI index; 256 = BYLAYER
    true_color: int | None = field(default=None, kw_only=True)  # explicit RGB, wins over ACI

    center: tuple[float, float]
    radius: float


@dataclass
class EllipseEntity:
    """An ellipse."""
    block: int | None = field(default=None, kw_only=True)  # index in DxfEntities.block_refs
    layer: str = field(default="0", kw_only=True)
    color: int = field(default=256, kw_only=True)  # raw ACI index; 256 = BYLAYER
    true_color: int | None = field(default=None, kw_only=True)  # explicit RGB, wins over ACI

    center: tuple[float, float]
    major_axis: tuple[float, float]
    ratio: float
    start_param: float
    end_param: float


@dataclass
class SplineEntity:
    """A B-spline curve."""
    layer: str = field(default="0", kw_only=True)
    color: int = field(default=256, kw_only=True)  # raw ACI index; 256 = BYLAYER
    true_color: int | None = field(default=None, kw_only=True)  # explicit RGB, wins over ACI

    control_points: list[tuple[float, float]]
    knots: list[float]
    degree: int
    fit_points: list[tuple[float, float]]


@dataclass
class HatchEntity:
    """A hatch boundary."""
    layer: str = field(default="0", kw_only=True)
    color: int = field(default=256, kw_only=True)  # raw ACI index; 256 = BYLAYER
    true_color: int | None = field(default=None, kw_only=True)  # explicit RGB, wins over ACI

    boundaries: list[list[tuple[float, float]]]
    pattern_name: str
    solid: bool


@dataclass
class DxfMetadata:
    """High-level metadata extracted from a DXF file."""

    dxf_version: str
    units: str
    extents_min: tuple[float, float]
    extents_max: tuple[float, float]
    layers: list[dict[str, Any]] = field(default_factory=list)


@dataclass
class DxfEntities:
    """Container for all entities extracted from a DXF file."""

    polylines: list[PolylineEntity] = field(default_factory=list)
    lines: list[LineEntity] = field(default_factory=list)
    arcs: list[ArcEntity] = field(default_factory=list)
    circles: list[CircleEntity] = field(default_factory=list)
    ellipses: list[EllipseEntity] = field(default_factory=list)
    splines: list[SplineEntity] = field(default_factory=list)
    hatches: list[HatchEntity] = field(default_factory=list)
    texts: list[TextEntity] = field(default_factory=list)
    dimensions: list[DimensionEntity] = field(default_factory=list)
    # Every dimension, also when its drawing was expanded into lines and text.
    measured: list[DimensionEntity] = field(default_factory=list)
    blocks: list[InsertEntity] = field(default_factory=list)
    block_refs: list[BlockRef] = field(default_factory=list)  # filled when blocks are expanded
    metadata: DxfMetadata = field(
        default_factory=lambda: DxfMetadata(
            dxf_version="unknown",
            units="unknown",
            extents_min=(0.0, 0.0),
            extents_max=(0.0, 0.0),
        ),
    )


def _point_2d(point: tuple[Any, ...] | list[Any]) -> tuple[float, float]:
    """Return the first two coordinates of a point-like object."""
    return (float(point[0]), float(point[1]))


def _is_mirrored(entity: Any) -> bool:
    """True when the entity is stored in the flipped system of a mirrored block."""
    extrusion = entity.dxf.get("extrusion")
    return extrusion is not None and extrusion[2] < 0


def _wcs_point_2d(entity: Any, point: Any) -> tuple[float, float]:
    """Drawing (WCS) position of a point stored in the entity's own system (OCS).

    LINE, ELLIPSE, SPLINE and MTEXT are already stored in WCS; the other flat entities
    are not, and content of mirrored blocks would land at the opposite side of the Y axis.
    """
    x, y = _point_2d(point)
    elevation = float(point[2]) if len(point) > 2 else 0.0
    return _point_2d(entity.ocs().to_wcs((x, y, elevation)))


def _extract_polyline(entity: Any) -> PolylineEntity | None:
    """Extract a PolylineEntity from an LWPOLYLINE or POLYLINE entity."""
    try:
        points = []
        for pt in entity.get_points(format="xyseb"):
            points.append(_wcs_point_2d(entity, (pt[0], pt[1])))

        has_arc = any(abs(pt[4]) > 1e-9 for pt in entity.get_points(format="xyseb"))
        is_closed = entity.closed if hasattr(entity, "closed") else False
        return PolylineEntity(
            **_style(entity),
            points=points,
            is_closed=is_closed,
            has_arc=has_arc,
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("Skipping corrupt LWPOLYLINE entity: %s", exc)
        return None


def _extract_line(entity: Any) -> LineEntity | None:
    """Extract a LineEntity from a LINE entity."""
    try:
        return LineEntity(
            **_style(entity),
            start=_point_2d(entity.dxf.start),
            end=_point_2d(entity.dxf.end),
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("Skipping corrupt LINE entity: %s", exc)
        return None


def _extract_arc(entity: Any) -> ArcEntity | None:
    """Extract an ArcEntity from an ARC entity."""
    try:
        start_angle = float(entity.dxf.start_angle)
        end_angle = float(entity.dxf.end_angle)
        if _is_mirrored(entity):
            # Mirroring reverses the direction, so the end becomes the start.
            start_angle, end_angle = (180 - end_angle) % 360, (180 - start_angle) % 360
        return ArcEntity(
            **_style(entity),
            center=_wcs_point_2d(entity, entity.dxf.center),
            radius=float(entity.dxf.radius),
            start_angle=start_angle,
            end_angle=end_angle,
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("Skipping corrupt ARC entity: %s", exc)
        return None


# DXF alignment codes -> Fabric origins. TEXT uses group 72 (halign) and 73 (valign);
# MTEXT uses attachment_point 1..9 (top row, middle row, bottom row; left, center, right).
_TEXT_HALIGN = {0: "left", 1: "center", 2: "right", 3: "left", 4: "center", 5: "left"}
_TEXT_VALIGN = {0: "bottom", 1: "bottom", 2: "center", 3: "top"}
_MTEXT_ATTACH_X = {1: "left", 2: "center", 3: "right", 4: "left", 5: "center",
                   6: "right", 7: "left", 8: "center", 9: "right"}
_MTEXT_ATTACH_Y = {1: "top", 2: "top", 3: "top", 4: "center", 5: "center",
                   6: "center", 7: "bottom", 8: "bottom", 9: "bottom"}


def _extract_text(entity: Any) -> TextEntity | None:
    """Extract a TextEntity from TEXT or MTEXT, keeping height, rotation and alignment."""
    try:
        if entity.dxftype() == "TEXT":
            return TextEntity(
                **_style(entity),
                content=str(entity.dxf.text),
                position=_wcs_point_2d(entity, entity.dxf.insert),
                text_type="TEXT",
                height=float(entity.dxf.get("height", 2.5)),
                rotation=float(entity.dxf.get("rotation", 0.0)),
                origin_x=_TEXT_HALIGN.get(int(entity.dxf.get("halign", 0)), "left"),
                origin_y=_TEXT_VALIGN.get(int(entity.dxf.get("valign", 0)), "bottom"),
            )
        if entity.dxftype() == "MTEXT":
            raw_text = str(getattr(entity, "text", ""))
            attachment = int(entity.dxf.get("attachment_point", 1))
            return TextEntity(
                **_style(entity),
                content=str(plain_mtext(raw_text)),
                position=_point_2d(entity.dxf.insert),
                text_type="MTEXT",
                height=float(entity.dxf.get("char_height", 2.5)),
                rotation=float(entity.dxf.get("rotation", 0.0)),
                origin_x=_MTEXT_ATTACH_X.get(attachment, "left"),
                origin_y=_MTEXT_ATTACH_Y.get(attachment, "top"),
            )
    except Exception as exc:  # noqa: BLE001
        logger.warning("Skipping corrupt TEXT/MTEXT entity: %s", exc)
    return None


def _measured_points(entity: Any, text: str) -> dict[str, Any]:
    """Points, direction and value of a linear or aligned dimension."""
    if entity.dimtype not in (0, 1):  # angular, radius, diameter, ordinate
        return {}
    start, end = _point_2d(entity.dxf.defpoint2), _point_2d(entity.dxf.defpoint3)
    if entity.dimtype == 1:
        angle = math.degrees(math.atan2(end[1] - start[1], end[0] - start[0]))
    else:
        angle = float(entity.dxf.get("angle", 0.0))
    ux, uy = math.cos(math.radians(angle)), math.sin(math.radians(angle))
    value = abs((end[0] - start[0]) * ux + (end[1] - start[1]) * uy)
    # A number typed by hand replaces the measured one. Anything too different is in
    # other units or a note, so the geometry is kept.
    typed = _parse_dimension_text(text)
    if typed and value and 0.8 <= typed / value <= 1.25:
        value = typed
    return {"start": start, "end": end, "angle": angle, "value": value}


def _extract_dimension(entity: Any) -> DimensionEntity | None:
    """Extract a DimensionEntity from a DIMENSION entity."""
    try:
        text = str(entity.dxf.text)
        # "<>" means the dimension uses the auto-generated measurement.
        if not text or text == "<>":
            try:
                measurement = entity.get_measurement()
                text = str(measurement) if measurement is not None else ""
            except Exception:  # noqa: BLE001
                text = ""
        position = _point_2d(entity.dxf.text_midpoint)
        def_point = _point_2d(entity.dxf.defpoint)
        return DimensionEntity(
            **_style(entity),
            measurement_text=text,
            position=position,
            def_point=def_point,
            **_measured_points(entity, str(entity.dxf.text)),
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("Skipping corrupt DIMENSION entity: %s", exc)
        return None


def _extract_insert(entity: Any) -> InsertEntity | None:
    """Extract an InsertEntity from an INSERT entity."""
    try:
        xscale = float(getattr(entity.dxf, "xscale", 1.0) or 1.0)
        yscale = float(getattr(entity.dxf, "yscale", 1.0) or 1.0)
        # Use absolute values for scale (negative scales flip the block, which is valid)
        scale = math.sqrt(abs(xscale) * abs(yscale))
        return InsertEntity(
            **_style(entity),
            name=str(entity.dxf.name),
            insert_point=_point_2d(entity.dxf.insert),
            scale=scale,
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("Skipping corrupt INSERT entity: %s", exc)
        return None


def _extract_circle(entity: Any) -> CircleEntity | None:
    """Extract a CircleEntity from a CIRCLE entity."""
    try:
        return CircleEntity(
            **_style(entity),
            center=_wcs_point_2d(entity, entity.dxf.center),
            radius=float(entity.dxf.radius),
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("Skipping corrupt CIRCLE entity: %s", exc)
        return None


def _extract_ellipse(entity: Any) -> EllipseEntity | None:
    """Extract an EllipseEntity from an ELLIPSE entity."""
    try:
        major = entity.dxf.major_axis
        return EllipseEntity(
            **_style(entity),
            center=_point_2d(entity.dxf.center),
            major_axis=(float(major[0]), float(major[1])),
            ratio=float(entity.dxf.ratio),
            start_param=float(entity.dxf.start_param),
            end_param=float(entity.dxf.end_param),
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("Skipping corrupt ELLIPSE entity: %s", exc)
        return None


def _extract_spline(entity: Any) -> SplineEntity | None:
    """Extract a SplineEntity from a SPLINE entity."""
    try:
        control_points = [_point_2d(p) for p in entity.control_points]
        knots = [float(k) for k in entity.knots]
        fit_points = [_point_2d(p) for p in entity.fit_points] if entity.fit_points else []
        return SplineEntity(
            **_style(entity),
            control_points=control_points,
            knots=knots,
            degree=int(entity.dxf.degree),
            fit_points=fit_points,
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("Skipping corrupt SPLINE entity: %s", exc)
        return None


def _extract_hatch(entity: Any) -> HatchEntity | None:
    """Extract a HatchEntity from a HATCH entity."""
    try:
        boundaries = []
        for path in entity.paths:
            boundary_points = []
            # Try vertices first (PolylinePath)
            if hasattr(path, 'vertices'):
                for vertex in path.vertices:
                    boundary_points.append((float(vertex[0]), float(vertex[1])))
            # EdgePath has edges (lines, arcs, ellipses, splines)
            elif hasattr(path, 'edges'):
                for edge in path.edges:
                    if hasattr(edge, 'start') and hasattr(edge, 'end'):
                        # Line edge
                        boundary_points.append((float(edge.start[0]), float(edge.start[1])))
                        boundary_points.append((float(edge.end[0]), float(edge.end[1])))
                    elif hasattr(edge, 'center'):
                        # Arc/ellipse edge — approximate with points
                        import math as _math
                        cx, cy = float(edge.center[0]), float(edge.center[1])
                        r = float(getattr(edge, 'radius', 0))
                        if r > 0:
                            start_a = float(getattr(edge, 'start_angle', 0))
                            end_a = float(getattr(edge, 'end_angle', 360))
                            for i in range(13):
                                angle = _math.radians(start_a + (end_a - start_a) * i / 12)
                                boundary_points.append(
                                    (cx + r * _math.cos(angle), cy + r * _math.sin(angle))
                                )
            if boundary_points:
                boundaries.append(boundary_points)

        pattern_name = str(getattr(entity.dxf, "pattern_name", "SOLID"))
        solid = bool(getattr(entity, "solid_fill", False))

        return HatchEntity(
            **_style(entity),
            boundaries=boundaries,
            pattern_name=pattern_name,
            solid=solid,
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("Skipping corrupt HATCH entity: %s", exc)
        return None


def _build_metadata(doc: ezdxf.document.Drawing) -> DxfMetadata:
    """Build DxfMetadata from the DXF document header."""
    try:
        dxf_version = doc.dxfversion
    except Exception:  # noqa: BLE001
        dxf_version = "unknown"

    try:
        units_value = doc.header.get("$INSUNITS", 0)
        if isinstance(units_value, (list, tuple)):
            units_value = units_value[0]
        units_value = int(units_value)
    except Exception:  # noqa: BLE001
        units_value = 0

    units_name = _UNIT_NAME.get(units_value, "unknown")

    try:
        extmin = doc.header.get("$EXTMIN", (0.0, 0.0, 0.0))
        extmax = doc.header.get("$EXTMAX", (0.0, 0.0, 0.0))
        extents_min = _point_2d(extmin)
        extents_max = _point_2d(extmax)
        # DXF defaults use sentinel values (1e20, -1e20) when extents are unset.
        if (
            extents_min[0] > extents_max[0]
            or extents_min[1] > extents_max[1]
            or abs(extents_min[0]) > 1e18
            or abs(extents_max[0]) > 1e18
        ):
            extents_min = (0.0, 0.0)
            extents_max = (0.0, 0.0)
    except Exception:  # noqa: BLE001
        extents_min = (0.0, 0.0)
        extents_max = (0.0, 0.0)

    return DxfMetadata(
        dxf_version=dxf_version,
        units=units_name,
        extents_min=extents_min,
        extents_max=extents_max,
        layers=_extract_layers(doc),
    )


def _extract_layers(doc: Any) -> list[dict[str, Any]]:
    """Extract layer definitions from the DXF document."""
    layers = []
    try:
        for layer in doc.layers:
            color_idx = getattr(layer.dxf, "color", 7)
            # Convert ACI color index to hex
            color_hex = aci_to_hex(color_idx)
            layers.append({
                "name": str(layer.dxf.name),
                "color": color_hex,
                "visible": not layer.is_off(),
            })
    except Exception:  # noqa: BLE001
        pass
    return layers


def _style(entity: Any) -> dict[str, Any]:
    """Return the layer name and raw ACI color index of a DXF entity."""
    try:
        true_color = entity.dxf.get("true_color")
        return {
            "layer": str(entity.dxf.get("layer", "0")),
            "color": int(entity.dxf.get("color", 256)),
            "true_color": int(true_color) if true_color is not None else None,
        }
    except Exception:  # noqa: BLE001
        return {"layer": "0", "color": 256, "true_color": None}


def aci_to_hex(index: int | None) -> str:
    """Convert an AutoCAD Color Index to hex using the full ACI palette.

    Index 0 (BYBLOCK), 256 (BYLAYER) and missing values map to white.
    """
    if index is None or index <= 0 or index >= 256:
        return "#ffffff"
    rgb = aci2rgb(index)
    return f"#{rgb.r:02x}{rgb.g:02x}{rgb.b:02x}"

def detect_scale(entities: DxfEntities) -> float:
    """Detect the drawing scale factor to convert geometry to meters.

    Priority:
    1. $INSUNITS header value.
    2. Size of the door swings.
    3. Dimension text vs geometric distance ratio.
    4. Default to 1.0.
    """
    # 1. Header units
    units_value = _units_value_from_name(entities.metadata.units)
    if units_value is not None and units_value != 0:
        scale = _UNIT_SCALE_TO_METERS.get(units_value, 1.0)
        logger.debug("Detected scale from $INSUNITS (%s): %s", entities.metadata.units, scale)
        return scale

    # 2. Doors have a known size, whatever the units of the drawing
    from_doors = _scale_from_doors(entities)
    if from_doors is not None:
        return from_doors

    # 3. Dimension inference
    for dimension in entities.dimensions:
        measured_value = _parse_dimension_text(dimension.measurement_text)
        if measured_value is None or measured_value <= 0:
            continue
        a, b = dimension.start, dimension.end
        if a is None or b is None:
            a, b = dimension.position, dimension.def_point
        geometric_distance = math.dist(a, b)
        if geometric_distance > 1e-9:
            scale = measured_value / geometric_distance
            logger.debug(
                "Detected scale from DIMENSION: %s / %s = %s",
                measured_value,
                geometric_distance,
                scale,
            )
            return scale

    logger.debug("No scale detected, defaulting to 1.0")
    return 1.0


# Units a plan without $INSUNITS may be drawn in, most usual first.
_LIKELY_UNITS_M = (1.0, 0.01, 0.001, 0.0254, 0.3048)
_DOOR_SWING_M = (0.55, 1.1)
_MIN_DOORS = 3


def _scale_from_doors(entities: DxfEntities) -> float | None:
    """Unit that makes the quarter circles of the plan as large as real doors."""
    radii = sorted(
        arc.radius
        for arc in entities.arcs
        if 75 <= (arc.end_angle - arc.start_angle) % 360 <= 100
    )
    for unit in _LIKELY_UNITS_M:
        doors = [r for r in radii if _DOOR_SWING_M[0] <= r * unit <= _DOOR_SWING_M[1]]
        if len(doors) >= _MIN_DOORS and len(doors) >= len(radii) / 4:
            logger.info("Drawing without units: %d door swings suggest %s", len(doors), unit)
            return unit
    return None


def in_meters(entities: DxfEntities, scale: float) -> DxfEntities:
    """Copy of the geometry used to detect rooms, with every coordinate in meters."""
    if scale == 1.0:
        return entities

    def at(point: tuple[float, float]) -> tuple[float, float]:
        return (point[0] * scale, point[1] * scale)

    return replace(
        entities,
        lines=[replace(e, start=at(e.start), end=at(e.end)) for e in entities.lines],
        polylines=[replace(e, points=[at(p) for p in e.points]) for e in entities.polylines],
        arcs=[replace(e, center=at(e.center), radius=e.radius * scale) for e in entities.arcs],
        circles=[
            replace(e, center=at(e.center), radius=e.radius * scale) for e in entities.circles
        ],
        ellipses=[
            replace(e, center=at(e.center), major_axis=at(e.major_axis))
            for e in entities.ellipses
        ],
        texts=[
            replace(e, position=at(e.position), height=e.height * scale) for e in entities.texts
        ],
        measured=[
            replace(
                e,
                position=at(e.position),
                def_point=at(e.def_point),
                start=at(e.start) if e.start else None,
                end=at(e.end) if e.end else None,
                value=e.value * scale if e.value is not None else None,
            )
            for e in entities.measured
        ],
        dimensions=[],
        splines=[],
        hatches=[],
    )


def _units_value_from_name(units_name: str) -> int | None:
    """Reverse lookup a unit code from its human-readable name."""
    for code, name in _UNIT_NAME.items():
        if name.lower() == units_name.lower():
            return code
    return None


def _parse_dimension_text(text: str) -> float | None:
    """Parse a dimension measurement string into a float.

    Strips common suffixes and whitespace, e.g. '4.50', '1200 mm'.
    """
    if not text:
        return None
    cleaned = text.strip().lower()
    for suffix in ("mm", "cm", "m", "ft", "'", '"'):
        if cleaned.endswith(suffix):
            cleaned = cleaned[: -len(suffix)].strip()
            break
    try:
        return float(cleaned.replace(",", "."))
    except ValueError:
        return None


def _configure_dwg_converter() -> bool:
    """Point ezdxf's odafc addon at an installed ODA File Converter.

    Returns True when the converter is available. The default ezdxf config
    expects a fixed path, but the Windows installer uses a versioned folder
    (e.g. "ODAFileConverter 27.1.0"), so probe the usual install locations.
    """
    import platform

    from ezdxf.addons import odafc

    if odafc.is_installed():
        return True

    if platform.system() == "Windows":
        for base in ("C:/Program Files/ODA", "C:/Program Files (x86)/ODA"):
            candidates = sorted(
                Path(base).glob("ODAFileConverter*/ODAFileConverter.exe"),
            )
            if candidates:
                ezdxf.options.set(
                    "odafc-addon",
                    "win_exec_path",
                    str(candidates[-1]),
                )
                return bool(odafc.is_installed())
    return False


def _read_document(path: Path) -> Any:
    """Open a CAD file with ezdxf; DWG files go through the ODA converter."""
    if path.suffix.lower() == ".dwg":
        if not _configure_dwg_converter():
            raise RuntimeError(
                "El formato DWG requiere ODA File Converter instalado. "
                "Instálalo desde opendesign.com o exporta el plano como DXF.",
            )
        from ezdxf.addons import odafc

        logger.info("Converting DWG to DXF via ODA File Converter: %s", path.name)
        return odafc.readfile(str(path))
    return ezdxf.readfile(str(path))


_MAX_BLOCK_DEPTH = 8


def _iter_drawable(
    entities: Iterable[Any],
    refs: list[BlockRef],
    depth: int = 0,
    parent: int | None = None,
    dimensions: list[Any] | None = None,
) -> Iterator[tuple[Any, int | None]]:
    """Yield drawable entities with their block reference, replacing each INSERT with its contents.

    CAD draws a block reference through its definition (page frames, walls,
    furniture). The INSERT itself is only a reference, so its contents are
    expanded with ezdxf's ``virtual_entities()``, which returns them already
    transformed to WCS. Nested references are expanded up to a fixed depth.
    """
    for entity in entities:
        if entity.dxftype() == "DIMENSION":
            if dimensions is not None:
                dimensions.append(entity)
            # ezdxf renders the dimension block (lines, arrows, formatted text).
            try:
                parts = list(entity.virtual_entities())
            except Exception as exc:  # noqa: BLE001
                logger.warning("Dimension kept as text/line fallback: %s", exc)
                yield entity, parent
                continue
            yield from _iter_drawable(parts, refs, depth + 1, parent, dimensions)
            continue
        if entity.dxftype() == "INSERT":
            if depth >= _MAX_BLOCK_DEPTH:
                continue
            try:
                contents = entity.virtual_entities()
                refs.append(
                    BlockRef(
                        name=str(entity.dxf.name),
                        parent=parent,
                        rotation=float(entity.dxf.get("rotation", 0.0)),
                    )
                )
                yield from _iter_drawable(
                    contents, refs, depth + 1, len(refs) - 1, dimensions
                )
            except Exception as exc:  # noqa: BLE001
                logger.warning("Skipping block reference %s: %s", entity.dxf.name, exc)
            continue
        yield entity, parent


def _of_type(entities: list[Any], *names: str) -> list[Any]:
    """Return the entities whose DXF type is one of ``names``."""
    return [entity for entity in entities if entity.dxftype() in names]


class DxfParser:
    """Parses DXF files and extracts relevant entities."""

    def parse(self, file_path: str, *, expand_blocks: bool = False) -> DxfEntities:
        """Extract all relevant entities from a DXF or DWG file.

        Args:
            file_path: Path to the DXF/DWG file on disk.
            expand_blocks: Explode block references and dimensions into their real geometry
                (what CAD draws). Off by default: the space detection pipeline relies on the
                top-level linework.

        Returns:
            A DxfEntities container with extracted geometry and metadata.
        """
        path = Path(file_path)
        if not path.exists():
            raise FileNotFoundError(f"DXF file not found: {file_path}")

        doc = _read_document(path)
        entities = DxfEntities(metadata=_build_metadata(doc))
        # Block reference of each entity; the entities stay alive in ``drawables``.
        owner: dict[int, int | None] = {}
        measured: list[Any] = []
        if expand_blocks:
            drawables = []
            for entity, block in _iter_drawable(
                doc.modelspace(), entities.block_refs, dimensions=measured
            ):
                drawables.append(entity)
                owner[id(entity)] = block
        else:
            drawables = list(doc.modelspace())
            measured = list(_of_type(drawables, "DIMENSION"))

        # LWPOLYLINE / POLYLINE
        for entity in _of_type(drawables, "LWPOLYLINE", "POLYLINE"):
            poly = _extract_polyline(entity)
            if poly:
                poly.block = owner.get(id(entity))
                entities.polylines.append(poly)

        # LINE
        for entity in _of_type(drawables, "LINE"):
            line = _extract_line(entity)
            if line:
                line.block = owner.get(id(entity))
                entities.lines.append(line)

        # ARC
        for entity in _of_type(drawables, "ARC"):
            arc = _extract_arc(entity)
            if arc:
                arc.block = owner.get(id(entity))
                entities.arcs.append(arc)

        # TEXT / MTEXT
        for entity in _of_type(drawables, "TEXT", "MTEXT"):
            text = _extract_text(entity)
            if text:
                entities.texts.append(text)

        # DIMENSION
        for entity in _of_type(drawables, "DIMENSION"):
            dimension = _extract_dimension(entity)
            if dimension:
                entities.dimensions.append(dimension)
        entities.measured = [d for d in map(_extract_dimension, measured) if d]

        # CIRCLE
        for entity in _of_type(drawables, "CIRCLE"):
            circle = _extract_circle(entity)
            if circle:
                circle.block = owner.get(id(entity))
                entities.circles.append(circle)

        # ELLIPSE
        for entity in _of_type(drawables, "ELLIPSE"):
            ellipse = _extract_ellipse(entity)
            if ellipse:
                ellipse.block = owner.get(id(entity))
                entities.ellipses.append(ellipse)

        # SPLINE
        for entity in _of_type(drawables, "SPLINE"):
            spline = _extract_spline(entity)
            if spline:
                entities.splines.append(spline)

        # HATCH
        for entity in _of_type(drawables, "HATCH"):
            hatch = _extract_hatch(entity)
            if hatch:
                entities.hatches.append(hatch)

        # Log unsupported entity types for debugging
        supported = {
            "LWPOLYLINE",
            "POLYLINE",
            "LINE",
            "ARC",
            "CIRCLE",
            "ELLIPSE",
            "SPLINE",
            "HATCH",
            "TEXT",
            "MTEXT",
            "DIMENSION",
            "INSERT",
        }
        unsupported = set()
        for entity in drawables:
            name = entity.dxftype()
            if name not in supported:
                unsupported.add(name)
        if unsupported:
            logger.debug("Unsupported entity types skipped: %s", sorted(unsupported))

        logger.info(
            "Parsed DXF '%s': %d polylines, %d lines, %d arcs, %d circles, "
            "%d ellipses, %d splines, %d hatches, %d texts, "
            "%d dimensions, %d blocks, units=%s",
            path.name,
            len(entities.polylines),
            len(entities.lines),
            len(entities.arcs),
            len(entities.circles),
            len(entities.ellipses),
            len(entities.splines),
            len(entities.hatches),
            len(entities.texts),
            len(entities.dimensions),
            len(entities.blocks),
            entities.metadata.units,
        )

        return entities
