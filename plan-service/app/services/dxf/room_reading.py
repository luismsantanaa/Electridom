"""Name and measure the rooms of a DXF plan, with how sure each reading is.

The name and the size are separate readings: a room without label can have its size
confirmed by a dimension, and a labelled one may have no dimension at all.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import cast

from shapely.geometry import LineString, Polygon

from app.services.dxf.classifier import SpaceClassifier
from app.services.dxf.dimensions import RECESS_DEPTH_M, RoomMeasure
from app.services.dxf.furniture import confirmed_by_furniture, name_by_furniture
from app.services.dxf.space_detection import DxfSpaceInput, SpaceLocation
from app.services.dxf.space_interpretation import interpret_spaces, without_size_guess

MAX_CORRIDOR_WIDTH_M = 1.6

LABEL_CONFIRMED = 0.99  # the label and the furniture agree
LABEL = 0.95
LABEL_NEARBY = 0.7  # the text is next to the room, not in it
CORRIDOR = 0.75


@dataclass(frozen=True)
class RoomReading:
    polygon: Polygon
    name: str
    space_type: str
    confidence: float  # of the name
    method: str
    measure: RoomMeasure
    location: SpaceLocation


def _corridor_or_unknown(
    classification: dict[str, object],
    space_input: DxfSpaceInput,
    index: int,
) -> dict[str, object]:
    """Tell a corridor by the doors and stairs it leads to, not only by its shape.

    A long narrow piece without any door is a ledge or a planter.
    """
    method = str(classification["method"])
    if not method.startswith(("heuristic", "fallback")):
        return classification
    polygon, measure = space_input.polygons[index], space_input.measures[index]
    narrow = min(measure.width.value, measure.length.value) <= MAX_CORRIDOR_WIDTH_M
    exits = [LineString([d.hinge, d.closed_end]) for d in space_input.doors]
    exits += [Polygon(f.corners) for f in space_input.furniture if f.kind == "stairs"]
    if narrow and any(polygon.distance(way) <= RECESS_DEPTH_M for way in exits):
        return {
            "space_type": "pasillo",
            "confidence": CORRIDOR,
            "method": "doors",
            "suggested_name": "Pasillo",
        }
    if classification["space_type"] == "pasillo":
        return {
            "space_type": "otro",
            "confidence": 0.3,
            "method": "fallback",
            "suggested_name": "Espacio",
        }
    return classification


def read_rooms(space_input: DxfSpaceInput) -> list[RoomReading]:
    """Every room of the plan once, named and measured."""
    classifier = SpaceClassifier()
    classifications = []
    for index, polygon in enumerate(space_input.polygons):
        guess = without_size_guess(
            name_by_furniture(
                classifier.classify(polygon, space_input.texts),
                polygon,
                space_input.furniture,
            )
        )
        classifications.append(_corridor_or_unknown(guess, space_input, index))

    rooms = interpret_spaces(
        list(space_input.polygons),
        space_input.texts,
        [str(c["space_type"]) for c in classifications],
    )
    readings = []
    for room in rooms:
        polygon, classification = space_input.polygons[room.index], classifications[room.index]
        method = str(classification["method"])
        confidence = cast(float, classification["confidence"])
        if room.from_label:
            method = "room_label"
            agrees = confirmed_by_furniture(room.space_type, polygon, space_input.furniture)
            confidence = LABEL_CONFIRMED if agrees else LABEL
        elif method.startswith("text_match"):
            confidence = LABEL_NEARBY
        readings.append(
            RoomReading(
                polygon=polygon,
                name=room.name,
                space_type=room.space_type,
                confidence=confidence,
                method=method,
                measure=space_input.measures[room.index],
                location=space_input.locations[room.index],
            )
        )
    return readings
