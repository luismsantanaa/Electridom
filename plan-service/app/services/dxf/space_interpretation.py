"""Interpret detected DXF polygons as rooms: one name per room, no overlapping duplicates.

Rules, applied in this order:
1. Overlapping polygons: when a polygon mostly lies inside a smaller polygon that is
   already kept, it is dropped (it is a container or a duplicate, not a room).
2. Labels: a room label (e.g. "DORMITORIO") names the smallest kept polygon that
   contains it. A label names at most one room, and a room takes at most one label.
3. Unnamed rooms take their type name ("Pasillo", "Espacio"); a bathroom, kitchen or
   living room is never guessed from size alone. Every name is numbered when it
   repeats ("Dormitorio 1", "Dormitorio 2").
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass

from shapely.geometry import Point, Polygon

from app.services.dxf.parser import TextEntity

# A new polygon overlapping a kept one by more than this share of the smaller one is a duplicate.
OVERLAP_DROP_RATIO = 0.5
# Unlabelled pieces smaller than this are furniture or fixtures, not rooms.
MIN_UNLABELLED_ROOM_M2 = 2.0

# Normalized label -> (display name, space type). Labels are matched exactly after
# normalization (accents removed, upper case, trailing numbers removed).
ROOM_LABELS: dict[str, tuple[str, str]] = {
    "DORMITORIO": ("Dormitorio", "dormitorio"),
    "DORM": ("Dormitorio", "dormitorio"),
    "SALA": ("Sala", "sala"),
    "SALA DE ESTAR": ("Sala", "sala"),
    "FAMILY ROOM": ("Sala familiar", "sala"),
    "COMEDOR": ("Comedor", "comedor"),
    "COCINA": ("Cocina", "cocina"),
    "BANO": ("Baño", "bano"),
    "PASILLO": ("Pasillo", "pasillo"),
    "BALCON": ("Balcón", "balcon"),
    "TERRAZA": ("Terraza", "balcon"),
    "LAVADO": ("Lavado", "lavanderia"),
    "LAVANDERIA": ("Lavandería", "lavanderia"),
    "DEPOSITO": ("Depósito", "deposito"),
    "C.L": ("C.L", "deposito"),
    "OFICINA": ("Oficina", "oficina"),
    "ESTUDIO": ("Estudio", "oficina"),
    "CLOSET": ("Closet", "dormitorio"),
    "GARAJE": ("Garaje", "garaje"),
    "COCHERA": ("Cochera", "garaje"),
    "MARQUESINA": ("Marquesina", "garaje"),
    "ESCALERA": ("Escalera", "escalera"),
}

# Display name of a space type, used when no label names the room.
TYPE_DISPLAY: dict[str, str] = {
    "dormitorio": "Dormitorio",
    "sala": "Sala",
    "comedor": "Comedor",
    "cocina": "Cocina",
    "bano": "Baño",
    "pasillo": "Pasillo",
    "balcon": "Balcón",
    "lavanderia": "Lavandería",
    "deposito": "Depósito",
    "oficina": "Oficina",
    "garaje": "Garaje",
    "escalera": "Escalera",
}
# Types never guessed from size alone: without a label the room stays "otro" ("Espacio").
SIZE_GUESSED_TYPES = frozenset({"bano", "cocina", "sala"})
_TRAILING_NUMBER = re.compile(r"\s*\d+$")


def normalize_label(text: str) -> str:
    """Accent-free, upper-case form of a label. Broken encoding bytes read as N (BA?O -> BANO)."""
    cleaned = text.replace("\ufffd", "N").replace("?", "N")
    decomposed = unicodedata.normalize("NFKD", cleaned)
    stripped = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return re.sub(r"\s+", " ", stripped).upper().strip()


def room_label_of(text: str) -> tuple[str, str] | None:
    """Return (display name, space type) when the text is a room label, else None."""
    key = _TRAILING_NUMBER.sub("", normalize_label(text)).strip()
    return ROOM_LABELS.get(key)


def without_size_guess(classification: dict[str, object]) -> dict[str, object]:
    """Replace a bathroom, kitchen or living room guessed by shape with an unclassified space.

    Only DXF uses this. In PDF and image plans a lower confidence triggers the paid
    vision fallback, so the shared classifier keeps its guesses there.
    """
    guessed = str(classification["method"]).startswith("heuristic")
    if not guessed or classification["space_type"] not in SIZE_GUESSED_TYPES:
        return classification
    return {
        "space_type": "otro",
        "confidence": 0.3,
        "method": "fallback",
        "suggested_name": "Espacio",
    }


@dataclass(frozen=True)
class InterpretedSpace:
    """A polygon kept as a room, with its final unique name."""

    index: int  # index into the input polygon list
    name: str
    space_type: str
    from_label: bool


def _overlap_ratio(a: Polygon, b: Polygon) -> float:
    smaller = min(a.area, b.area)
    if smaller <= 0:
        return 0.0
    return float(a.intersection(b).area / smaller)


def _keep_non_duplicates(polygons: list[Polygon]) -> list[int]:
    """Indices of polygons kept after removing duplicates and containers, smallest first."""
    order = sorted(range(len(polygons)), key=lambda i: polygons[i].area)
    kept: list[int] = []
    for i in order:
        if any(_overlap_ratio(polygons[i], polygons[j]) > OVERLAP_DROP_RATIO for j in kept):
            continue
        kept.append(i)
    return kept


def labels_in(polygon: Polygon, texts: list[TextEntity]) -> list[tuple[str, str, Point]]:
    """Different room labels written inside a polygon: (name, type, position)."""
    found: dict[str, tuple[str, str, Point]] = {}
    for text in sorted(texts, key=lambda t: (-t.position[1], t.position[0])):
        label = room_label_of(text.content)
        if label and label[0] not in found and polygon.contains(Point(text.position)):
            found[label[0]] = (*label, Point(text.position))
    return list(found.values())


def _assign_labels(
    polygons: list[Polygon],
    kept: list[int],
    texts: list[TextEntity],
) -> dict[int, tuple[str, str]]:
    """Map kept polygon index -> (name, type) from room labels; one label per room."""
    assigned: dict[int, tuple[str, str]] = {}
    for text in sorted(texts, key=lambda t: (-t.position[1], t.position[0])):
        label = room_label_of(text.content)
        if label is None:
            continue
        point = Point(text.position)
        containing = [i for i in kept if i not in assigned and polygons[i].contains(point)]
        if not containing:
            continue
        target = min(containing, key=lambda i: polygons[i].area)
        assigned[target] = label
    # An open space can hold several rooms without a wall in between: it takes every name.
    for i, (name, space_type) in assigned.items():
        others = [n for n, _, _ in labels_in(polygons[i], texts) if n != name]
        if others:
            assigned[i] = (" / ".join([name, *others]), space_type)
    return assigned


def _position_key(polygon: Polygon) -> tuple[float, float]:
    centroid = polygon.centroid
    return (-round(centroid.y, 0), round(centroid.x, 0))


def interpret_spaces(
    polygons: list[Polygon],
    texts: list[TextEntity],
    fallback_types: list[str],
) -> list[InterpretedSpace]:
    """Return the rooms of a plan with unique names.

    Args:
        polygons: Closed polygons in drawing coordinates.
        texts: Text entities of the same drawing.
        fallback_types: Classifier space type per polygon, used when no label names a room.
    """
    kept = _keep_non_duplicates(polygons)
    labels = _assign_labels(polygons, kept, texts)

    rooms: list[tuple[int, str, str, bool]] = []
    for i in kept:
        if i in labels:
            name, space_type = labels[i]
            rooms.append((i, name, space_type, True))
            continue
        space_type = fallback_types[i]
        if space_type == "descartado":
            continue
        # Unlabelled tiny pieces are furniture or fixtures, not rooms.
        if space_type == "otro" and polygons[i].area < MIN_UNLABELLED_ROOM_M2:
            continue
        name = TYPE_DISPLAY.get(space_type, "Espacio")
        rooms.append((i, name, space_type, False))

    # Number repeated names, in reading order (top to bottom, left to right).
    rooms.sort(key=lambda r: _position_key(polygons[r[0]]))
    totals: dict[str, int] = {}
    for _, name, _, _ in rooms:
        totals[name] = totals.get(name, 0) + 1
    counters: dict[str, int] = {}
    result: list[InterpretedSpace] = []
    for i, name, space_type, from_label in rooms:
        if totals[name] > 1:
            counters[name] = counters.get(name, 0) + 1
            name = f"{name} {counters[name]}"
        result.append(
            InterpretedSpace(index=i, name=name, space_type=space_type, from_label=from_label)
        )
    return result
