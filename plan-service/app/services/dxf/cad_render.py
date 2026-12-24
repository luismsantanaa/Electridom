"""CAD-style vector rendering of DXF drawings.

The drawing is resolved to plain geometry by ezdxf's drawing add-on (MIT license): text,
hatches, line types and blocks become lines and filled shapes. The viewer draws that
geometry in the browser, so zooming, hiding layers and changing sheet need no request.

The same visual rules as LibreCAD apply:

* Colors resolve through layers and the ACI/true-color palette.
* A color too close to the background (LibreCAD RS_Color::colorDistance below
  MinColorDistance) is drawn with the contrasting foreground color.

LibreCAD frames everything it finds, so one loose label far away leaves the plan as a
dot. Here the drawing is split into sheets and what is parked away from them is left out
of the views.

Resolving a large DXF takes tens of seconds, so results are cached on disk by content.
"""

from __future__ import annotations

import hashlib
import json
import math
import re
import tempfile
import threading
import uuid
from pathlib import Path
from typing import Any

from ezdxf.addons.drawing import Frontend, RenderContext
from ezdxf.addons.drawing.config import (
    BackgroundPolicy,
    ColorPolicy,
    Configuration,
)
from ezdxf.addons.drawing.json import CustomJSONBackend
from ezdxf.tools.text import plain_mtext
from shapely import STRtree, box

from app.services.dxf.parser import _build_metadata, _read_document, aci_to_hex

# Viewer background (must match the frontend DrawingViewer).
BACKGROUND_COLOR = "#000000"
# LibreCAD RS_Color::MinColorDistance (percent).
MIN_COLOR_DISTANCE = 20
# Items closer than this share of the drawing size belong to the same sheet.
SHEET_GAP_RATIO = 0.005
# Groups smaller than this share of the largest one are loose symbols, not sheets.
MIN_SHEET_RATIO = 0.25
# Coordinates are sent as integers, this many steps along the longest side.
RESOLUTION = 2_000_000
# Bump when the rendering rules change, so stale cache entries are not reused.
RENDER_VERSION = "10"
CACHE_DIR = Path(tempfile.gettempdir()) / "calc-drawing-cache"


# Marker color for dimension text masks. The renderer swaps pure black for white
# on dark backgrounds, so masks use a near-black marker that is mapped back to
# the background color after rendering.
DIMENSION_TEXT_SCALE = 1.6
MASK_TRUE_COLOR = 1
MASK_COLOR = "#000001"


def _text_mask_corners(mtext: Any) -> list[tuple[float, float]]:
    """Corners of a background rectangle behind a MTEXT, in WCS."""
    text = str(plain_mtext(str(mtext.text))).strip()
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


Bounds = tuple[float, float, float, float]
# Words found in sheet titles ("PL. ARQUITECTONICA NIVEL 1", "PLANTA DE TECHO").
_SHEET_TITLE = re.compile(r"\b(PL|PLANO|PLANTA|NIVEL|HOJA|LAMINA|CORTE|ELEVACION|FACHADA)\b", re.I)


def _path_data(item: dict[str, Any], to_x: Any, to_y: Any) -> tuple[str, Bounds]:
    """SVG path data of a primitive and its bounds, in integer view coordinates."""
    parts: list[str] = []
    xs: list[int] = []
    ys: list[int] = []

    def point(x: float, y: float) -> str:
        xs.append(to_x(x))
        ys.append(to_y(y))
        return f"{xs[-1]} {ys[-1]}"

    def commands(path: list[Any]) -> None:
        for name, *numbers in path:
            pairs = zip(numbers[0::2], numbers[1::2])
            parts.append(name + " ".join(point(x, y) for x, y in pairs))

    kind, geometry = item["type"], item["geometry"]
    if kind == "point":
        start = point(*geometry)
        parts.append(f"M{start}L{start}")
    elif kind == "lines":
        for x1, y1, x2, y2 in geometry:
            parts.append(f"M{point(x1, y1)}L{point(x2, y2)}")
    elif kind == "path":
        commands(geometry)
    elif kind == "filled-paths":
        for path in geometry:
            commands(path)
    else:  # filled-polygon
        parts.append("M" + "L".join(point(x, y) for x, y in geometry) + "Z")
    return "".join(parts), (min(xs), min(ys), max(xs), max(ys))


def _raw_bounds(item: dict[str, Any]) -> Bounds:
    """Bounds of a primitive in drawing coordinates."""
    kind, geometry = item["type"], item["geometry"]
    if kind == "point":
        numbers = list(geometry)
    elif kind == "path":
        numbers = [n for command in geometry for n in command[1:]]
    elif kind == "filled-paths":
        numbers = [n for path in geometry for command in path for n in command[1:]]
    else:  # lines, filled-polygon
        numbers = [n for group in geometry for n in group]
    xs, ys = numbers[0::2], numbers[1::2]
    return (min(xs), min(ys), max(xs), max(ys))


def _union(a: Bounds, b: Bounds) -> Bounds:
    return (min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3]))


def _grow(bounds: list[Bounds], gap: float) -> list[Bounds]:
    """Bounds of the groups formed by items that touch or lie within ``gap``."""
    parent = list(range(len(bounds)))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    half = gap / 2
    boxes = [box(x0 - half, y0 - half, x1 + half, y1 + half) for x0, y0, x1, y1 in bounds]
    for a, b in STRtree(boxes).query(boxes, predicate="intersects").T.tolist():
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra
    groups: dict[int, Bounds] = {}
    for i, item in enumerate(bounds):
        root = find(i)
        groups[root] = _union(groups[root], item) if root in groups else item
    return list(groups.values())


def find_sheets(bounds: list[Bounds]) -> list[Bounds]:
    """Split a drawing into the sheets placed side by side in model space.

    Returned in reading order. Loose symbols and labels away from the sheets are dropped.
    """
    if not bounds:
        return []
    # The size of the drawing without strays: they would make every gap look small.
    xs = sorted(x for b in bounds for x in (b[0], b[2]))
    ys = sorted(y for b in bounds for y in (b[1], b[3]))
    trim = max(2, len(xs) // 50) if len(xs) >= 8 else 0
    last = len(xs) - 1 - trim
    size = max(xs[last] - xs[trim], ys[last] - ys[trim])
    gap = max(size * SHEET_GAP_RATIO, 1e-9)

    # Groups grow when merged and may then reach others, until nothing changes.
    groups = _grow(bounds, gap)
    while True:
        merged = _grow(groups, gap)
        if len(merged) == len(groups):
            break
        groups = merged

    largest = max(max(g[2] - g[0], g[3] - g[1]) for g in groups)
    sheets = [
        g for g in groups if max(g[2] - g[0], g[3] - g[1]) >= largest * MIN_SHEET_RATIO
    ]
    # Rows from top to bottom: sheets whose vertical centers are close share a row.
    sheets.sort(key=lambda g: -(g[1] + g[3]))
    rows: list[list[Bounds]] = []
    for sheet in sheets:
        center = (sheet[1] + sheet[3]) / 2
        if rows and rows[-1][0][1] <= center <= rows[-1][0][3]:
            rows[-1].append(sheet)
        else:
            rows.append([sheet])
    return [sheet for row in rows for sheet in sorted(row)]


def _sheet_names(doc: Any, sheets: list[Bounds]) -> list[str]:
    """Title of each sheet: the tallest text that reads like one, else its number."""
    titles: list[tuple[float, str] | None] = [None] * len(sheets)
    for entity in doc.modelspace().query("TEXT MTEXT"):
        if entity.dxftype() == "TEXT":
            raw, height = str(entity.dxf.text), float(entity.dxf.height)
        else:
            raw, height = str(plain_mtext(str(entity.text))), float(entity.dxf.char_height)
        text = " ".join(raw.split())
        if not _SHEET_TITLE.search(text):
            continue
        x, y = entity.dxf.insert.x, entity.dxf.insert.y
        for i, (x0, y0, x1, y1) in enumerate(sheets):
            best = titles[i]
            if x0 <= x <= x1 and y0 <= y <= y1 and (best is None or height > best[0]):
                titles[i] = (height, text)
    names = [title[1] if title else f"Hoja {i + 1}" for i, title in enumerate(titles)]
    # Sheets often share a title; the repeated ones are numbered from the second on.
    return [
        f"{name} ({names[: i + 1].count(name)})" if name in names[:i] else name
        for i, name in enumerate(names)
    ]


def _item_color(color: str) -> str:
    value = color[:7].lower()
    return BACKGROUND_COLOR if value == MASK_COLOR else foreground_color(value)


def render_cad(path: Path) -> dict[str, Any]:
    """Resolve a DXF/DWG file to the geometry the viewer draws.

    View coordinates are integers with Y pointing down; the drawing position of a view
    point is ``origin[0] + x * unit, origin[1] - y * unit``. Items keep the drawing order
    and are ``[layer, color, filled, path data, x0, y0, x1, y1]``.
    """
    doc = _read_document(path)
    meta = _build_metadata(doc)
    visible: dict[str, bool] = {}
    colors_of_layers: dict[str, str] = {}
    for layer in doc.layers:
        visible[layer.dxf.name] = not (layer.is_off() or layer.is_frozen())
        colors_of_layers[layer.dxf.name] = aci_to_hex(abs(int(layer.dxf.get("color", 7))))
        # The viewer hides layers, so hidden ones are resolved too (in memory only).
        layer.on()
        layer.thaw()
    mask_dimension_text(doc)

    backend = CustomJSONBackend()
    config = Configuration.defaults().with_changes(
        color_policy=ColorPolicy.COLOR_SWAP_BW,
        background_policy=BackgroundPolicy.CUSTOM,
        custom_bg_color=BACKGROUND_COLOR,
    )
    Frontend(RenderContext(doc), backend, config=config).draw_layout(doc.modelspace())
    raw = backend.get_json_data()

    sheets = find_sheets([_raw_bounds(item) for item in raw])
    whole: Bounds = sheets[0] if sheets else (0.0, 0.0, 1.0, 1.0)
    for sheet in sheets:
        whole = _union(whole, sheet)
    origin_x, origin_y = whole[0], whole[3]
    unit = max(whole[2] - whole[0], whole[3] - whole[1]) / RESOLUTION or 1.0

    def to_x(x: float) -> int:
        return round((x - origin_x) / unit)

    def to_y(y: float) -> int:
        return round((origin_y - y) / unit)

    def view(b: Bounds) -> list[int]:
        return [to_x(b[0]), to_y(b[3]), to_x(b[2]), to_y(b[1])]

    layers: dict[str, int] = {}
    colors: dict[str, int] = {}
    items: list[list[Any]] = []
    for item in raw:
        properties = item["properties"]
        layer_index = layers.setdefault(str(properties["layer"]), len(layers))
        color_index = colors.setdefault(_item_color(properties["color"]), len(colors))
        data, bounds = _path_data(item, to_x, to_y)
        items.append([layer_index, color_index, int("filled" in item["type"]), data, *bounds])

    return {
        "items": items,
        "colors": list(colors),
        "layers": [
            {
                "name": name,
                "color": colors_of_layers.get(name, "#ffffff"),
                "visible": visible.get(name, True),
            }
            for name in layers
        ],
        "sheets": [
            {"name": name, "box": view(sheet)}
            for name, sheet in zip(_sheet_names(doc, sheets), sheets)
        ],
        "box": view(whole),
        "origin": [origin_x, origin_y],
        "unit": unit,
        "units": meta.units,
        "dxf_version": meta.dxf_version,
        "entity_count": len(doc.modelspace()),
    }


_locks: dict[str, threading.Lock] = {}
_locks_guard = threading.Lock()


def render_cad_cached(content: bytes, suffix: str) -> dict[str, Any]:
    """Render from file bytes, reusing the cached result for the same content.

    Requests for the same file wait for the first one instead of rendering it again.
    """
    key = hashlib.sha256(RENDER_VERSION.encode() + content).hexdigest()
    cache_file = CACHE_DIR / f"{key}.json"
    with _locks_guard:
        lock = _locks.setdefault(key, threading.Lock())
    with lock:
        if cache_file.exists():
            cached: dict[str, Any] = json.loads(cache_file.read_text(encoding="utf-8"))
            return cached

        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
            tmp.write(content)
            tmp_path = Path(tmp.name)
        try:
            result = render_cad(tmp_path)
        finally:
            tmp_path.unlink(missing_ok=True)

        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        temp_file = CACHE_DIR / f"{key}.{uuid.uuid4().hex}.tmp"
        temp_file.write_text(json.dumps(result, separators=(",", ":")), encoding="utf-8")
        temp_file.replace(cache_file)
        return result
