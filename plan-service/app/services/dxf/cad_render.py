"""CAD-style vector rendering of DXF drawings.

The drawing is rendered to SVG by ezdxf's drawing add-on (MIT license), using
the same visual rules as LibreCAD:

* Vector output: text, hatches and blocks are drawn as geometry at any zoom.
* Colors resolve through layers and the ACI/true-color palette.
* A color too close to the background (LibreCAD RS_Color::colorDistance below
  MinColorDistance) is drawn with the contrasting foreground color.
* The view is the drawing's main body (the largest group of top-level linework),
  so loose symbols parked away from the plan do not shrink it.

Rendering a large DXF takes tens of seconds, so results are cached on disk by
file content and hidden layers.
"""

from __future__ import annotations

import collections
import hashlib
import json
import math
import re
import tempfile
from pathlib import Path
from typing import Any

import ezdxf
from ezdxf.addons.drawing import Frontend, RenderContext, layout
from ezdxf.addons.drawing.config import (
    BackgroundPolicy,
    ColorPolicy,
    Configuration,
    LineweightPolicy,
)
from ezdxf.addons.drawing.svg import SVGBackend
from ezdxf.enums import TextEntityAlignment
from ezdxf.math import BoundingBox2d
from ezdxf.tools.text import plain_mtext

from app.services.dxf.parser import _build_metadata, aci_to_hex

# Viewer background (must match the frontend DrawingViewer).
BACKGROUND_COLOR = "#000000"
# LibreCAD RS_Color::MinColorDistance (percent).
MIN_COLOR_DISTANCE = 20
# Grid cell size as a fraction of the drawing diagonal, used to group linework.
CELL_RATIO = 0.016
# A group of linework joins the main drawing if it holds at least this share of points.
MAIN_GROUP_RATIO = 0.10
# Bump when the rendering rules change, so stale cache entries are not reused.
RENDER_VERSION = "9"
CACHE_DIR = Path(tempfile.gettempdir()) / "calc-drawing-cache"


# Marker color for dimension text masks. The renderer swaps pure black for white
# on dark backgrounds, so masks use a near-black marker that is mapped back to
# the background color after rendering.
DIMENSION_TEXT_SCALE = 1.6
MASK_TRUE_COLOR = 1
MASK_COLOR = "#000001"


def _text_mask_corners(mtext: Any) -> list[tuple[float, float]]:
    """Corners of a background rectangle behind a MTEXT, in WCS."""
    text = plain_mtext(str(mtext.text)).strip()
    height = float(mtext.dxf.char_height)
    width = max(len(text), 1) * height * 0.62
    pad = height * 0.2
    attach = int(mtext.dxf.get("attachment_point", 5))
    column = (attach - 1) % 3  # 0 left, 1 center, 2 right
    row = (attach - 1) // 3  # 0 top, 1 middle, 2 bottom
    x0 = {0: 0.0, 1: -width / 2, 2: -width}[column] - pad
    y0 = {0: -height, 1: -height / 2, 2: 0.0}[row] - pad
    x1 = x0 + width + 2 * pad
    y1 = y0 + height + 2 * pad
    angle = math.radians(float(mtext.dxf.get("rotation", 0.0)))
    cos_a, sin_a = math.cos(angle), math.sin(angle)
    ox, oy = float(mtext.dxf.insert.x), float(mtext.dxf.insert.y)
    local = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    return [(ox + x * cos_a - y * sin_a, oy + x * sin_a + y * cos_a) for x, y in local]


def mask_dimension_text(doc: Any) -> None:
    """Place a background rectangle behind dimension text, in memory only.

    CAD draws dimension text on top of the dimension line with a background
    mask. ezdxf does not render MTEXT backgrounds, so the mask is added to the
    dimension's geometry block, after the lines and before the text. The file
    on disk is not modified.
    """
    # DIMTIH=0 means dimension text is aligned with its dimension line. The stored
    # block text can carry rotation 0 anyway, so align it with the dimension angle.
    aligned_angles: dict[str, float] = {}
    for dim in doc.modelspace().query("DIMENSION"):
        style = doc.dimstyles.get(dim.dxf.get("dimstyle", "Standard"))
        if style is not None and int(style.dxf.get("dimtih", 0)) == 0:
            aligned_angles[dim.dxf.get("geometry", "")] = float(dim.dxf.get("angle", 0.0))

    for block in doc.blocks:
        if not block.name.startswith("*D"):
            continue
        entities = list(block)
        if not any(e.dxftype() == "MTEXT" for e in entities):
            continue
        # Dimension numbers are small (about 0.12 drawing units); at normal zoom they
        # render only a few pixels and blur. A larger height keeps them legible.
        for entity in entities:
            if entity.dxftype() == "MTEXT":
                entity.dxf.char_height = float(entity.dxf.char_height) * DIMENSION_TEXT_SCALE
        if block.name in aligned_angles:
            for entity in entities:
                if entity.dxftype() == "MTEXT":
                    entity.dxf.rotation = aligned_angles[block.name]
        # Compute masks and copy entities before clearing: deleting the block
        # content unbinds the entities.
        masks = {
            id(entity): (_text_mask_corners(entity), entity.dxf.layer)
            for entity in entities
            if entity.dxftype() == "MTEXT"
        }
        copies = [entity.copy() for entity in entities]
        block.delete_all_entities()
        for entity, copy in zip(entities, copies):
            if id(entity) in masks:
                corners, layer = masks[id(entity)]
                block.add_solid(
                    [corners[0], corners[1], corners[3], corners[2]],
                    dxfattribs={"true_color": MASK_TRUE_COLOR, "layer": layer},
                )
            block.add_entity(copy)

def _rgb(hex_color: str) -> tuple[int, int, int]:
    value = int(hex_color.lstrip("#"), 16)
    return (value >> 16) & 0xFF, (value >> 8) & 0xFF, value & 0xFF


def color_distance(a: tuple[int, int, int], b: tuple[int, int, int]) -> int:
    """Port of LibreCAD RS_Color::colorDistance (result in percent)."""
    red_mean = (a[0] + b[0]) // 2
    dr, dg, db = b[0] - a[0], b[1] - a[1], b[2] - a[2]
    total = dr * dr * (512 + red_mean) / 256 + dg * dg * 4 + db * db * (767 - red_mean) / 256
    return round(math.sqrt(total) / 7.64834)


def foreground_color(hex_color: str) -> str:
    """LibreCAD foreground rule: colors too close to the background become white."""
    if color_distance(_rgb(hex_color), _rgb(BACKGROUND_COLOR)) < MIN_COLOR_DISTANCE:
        return "#ffffff"
    return hex_color


def main_drawing_box(doc: Any) -> BoundingBox2d | None:
    """Bounding box of the main drawing, from top-level linework.

    Block references are not expanded, which keeps this step fast. Loose symbols
    placed far from the plan form small separate groups and are left out.
    """
    points: list[tuple[float, float]] = []
    for entity in doc.modelspace():
        kind = entity.dxftype()
        if kind == "LINE":
            points.append((entity.dxf.start.x, entity.dxf.start.y))
            points.append((entity.dxf.end.x, entity.dxf.end.y))
        elif kind == "LWPOLYLINE":
            points.extend((p[0], p[1]) for p in entity.get_points(format="xy"))
        elif kind in ("ARC", "CIRCLE"):
            points.append((entity.dxf.center.x, entity.dxf.center.y))
    if len(points) < 2:
        return None

    min_x = min(p[0] for p in points)
    max_x = max(p[0] for p in points)
    min_y = min(p[1] for p in points)
    max_y = max(p[1] for p in points)
    diagonal = math.hypot(max_x - min_x, max_y - min_y)
    if diagonal <= 0:
        return None
    cell = diagonal * CELL_RATIO

    counts: collections.Counter[tuple[int, int]] = collections.Counter(
        (math.floor((x - min_x) / cell), math.floor((y - min_y) / cell)) for x, y in points
    )
    seen: set[tuple[int, int]] = set()
    groups: list[tuple[int, list[tuple[int, int]]]] = []
    for start in counts:
        if start in seen:
            continue
        seen.add(start)
        stack = [start]
        cells: list[tuple[int, int]] = [start]
        total = 0
        while stack:
            current = stack.pop()
            total += counts[current]
            for di in (-1, 0, 1):
                for dj in (-1, 0, 1):
                    neighbour = (current[0] + di, current[1] + dj)
                    if neighbour in counts and neighbour not in seen:
                        seen.add(neighbour)
                        stack.append(neighbour)
                        cells.append(neighbour)
        groups.append((total, cells))

    groups.sort(key=lambda g: -g[0])
    largest = groups[0][0]
    main_cells = [c for total, cells in groups if total >= largest * MAIN_GROUP_RATIO for c in cells]
    min_i = min(i for i, _ in main_cells)
    max_i = max(i for i, _ in main_cells)
    min_j = min(j for _, j in main_cells)
    max_j = max(j for _, j in main_cells)
    return BoundingBox2d(
        [
            (min_x + min_i * cell, min_y + min_j * cell),
            (min_x + (max_i + 1) * cell, min_y + (max_j + 1) * cell),
        ]
    )


_STYLE_COLOR = re.compile(r"(stroke|fill): (#[0-9a-fA-F]{6});")
# ezdxf class names are "C" followed by hex digits (e.g. C1, CB).
_STYLE_RULE = re.compile(r"\.(C[0-9A-Fa-f]+) \{")
_CLASS_ATTR = re.compile(r'class="(C[0-9A-Fa-f]+)"')


def _map_color(match: re.Match[str]) -> str:
    color = match.group(2)
    if color.lower() == MASK_COLOR:
        return f"{match.group(1)}: {BACKGROUND_COLOR};"
    return f"{match.group(1)}: {foreground_color(color)};"


def _postprocess_svg(svg: str) -> str:
    """Apply the foreground color rule and scope class names to the viewer."""
    # Colors live in CSS rules ("stroke: #hex;") spread over many <style> blocks.
    svg = _STYLE_COLOR.sub(_map_color, svg)
    svg = _STYLE_RULE.sub(lambda m: f".cad-{m.group(1)} {{", svg)
    svg = _CLASS_ATTR.sub(lambda m: f'class="cad-{m.group(1)}"', svg)
    return svg

SPACE_OVERLAY_LAYER = "SPACE_OVERLAY"
SPACE_OVERLAY_COLOR = 0x22D3EE  # cyan outline
SPACE_LABEL_COLOR = 0xFFFFFF
SPACE_LABEL_HEIGHT = 0.5  # drawing units (meters for calibrated plans)


def _add_space_overlay(doc: Any, spaces: list[dict[str, Any]]) -> None:
    """Draw detected spaces on top of the CAD drawing, in memory only.

    Spaces are stored in the same drawing coordinates as the DXF, so they are
    added as closed polylines with their name at the centroid.
    """
    if not doc.layers.has_entry(SPACE_OVERLAY_LAYER):
        doc.layers.add(SPACE_OVERLAY_LAYER, color=6)
    msp = doc.modelspace()
    for space in spaces:
        points = [(float(v["x"]), float(v["y"])) for v in space.get("vertices", [])]
        if len(points) < 3:
            continue
        msp.add_lwpolyline(
            points,
            close=True,
            dxfattribs={"layer": SPACE_OVERLAY_LAYER, "true_color": SPACE_OVERLAY_COLOR},
        )
        name = str(space.get("name") or space.get("space_type") or "")
        if name:
            cx = sum(p[0] for p in points) / len(points)
            cy = sum(p[1] for p in points) / len(points)
            label = msp.add_text(
                name,
                dxfattribs={
                    "height": SPACE_LABEL_HEIGHT,
                    "layer": SPACE_OVERLAY_LAYER,
                    "true_color": SPACE_LABEL_COLOR,
                },
            )
            label.set_placement((cx, cy), align=TextEntityAlignment.MIDDLE_CENTER)


def render_cad_svg(
    path: Path,
    hidden_layers: frozenset[str] = frozenset(),
    spaces: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Render a DXF file to SVG and return it with layer and drawing metadata."""
    doc = ezdxf.readfile(str(path))
    for name in hidden_layers:
        if doc.layers.has_entry(name):
            doc.layers.get(name).off()

    meta = _build_metadata(doc)
    box = main_drawing_box(doc)
    mask_dimension_text(doc)
    if spaces:
        _add_space_overlay(doc, spaces)

    config = Configuration.defaults().with_changes(
        color_policy=ColorPolicy.COLOR_SWAP_BW,
        background_policy=BackgroundPolicy.CUSTOM,
        custom_bg_color=BACKGROUND_COLOR,
        lineweight_policy=LineweightPolicy.ABSOLUTE,
    )
    backend = SVGBackend()
    Frontend(RenderContext(doc), backend, config=config).draw_layout(doc.modelspace(), finalize=True)
    svg = backend.get_string(
        layout.Page(0, 0, layout.Units.mm),
        settings=layout.Settings(fit_page=True),
        render_box=box,
    )

    layers = [
        {
            "name": layer.dxf.name,
            "color": aci_to_hex(int(layer.dxf.get("color", 7))),
            "visible": not (layer.is_off() or layer.is_frozen()),
        }
        for layer in doc.layers
    ]
    return {
        "svg": _postprocess_svg(svg),
        "layers": layers,
        "units": meta.units,
        "dxf_version": meta.dxf_version,
        "entity_count": len(doc.modelspace()),
    }


def render_cad_svg_cached(
    content: bytes,
    suffix: str,
    hidden_layers: frozenset[str],
    spaces: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Render from file bytes, reusing a cached result for the same content and layers."""
    digest = hashlib.sha256(content).hexdigest()
    spaces_key = hashlib.sha256(json.dumps(spaces or [], sort_keys=True).encode()).hexdigest()
    key = hashlib.sha256(
        f"{RENDER_VERSION}|{digest}|{','.join(sorted(hidden_layers))}|{spaces_key}".encode()
    ).hexdigest()
    cache_file = CACHE_DIR / f"{key}.json"
    if cache_file.exists():
        return json.loads(cache_file.read_text(encoding="utf-8"))

    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
        tmp.write(content)
        tmp_path = Path(tmp.name)
    try:
        result = render_cad_svg(tmp_path, hidden_layers, spaces)
    finally:
        tmp_path.unlink(missing_ok=True)

    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    temp_file = cache_file.with_suffix(".tmp")
    temp_file.write_text(json.dumps(result), encoding="utf-8")
    temp_file.replace(cache_file)
    return result
