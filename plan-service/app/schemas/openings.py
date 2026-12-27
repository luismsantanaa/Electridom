"""Doors and windows the user edits on the 3D model, in meters of its floor."""

from __future__ import annotations

import math
import uuid
from typing import Literal, Self

from pydantic import BaseModel, Field, model_validator

Coordinate = tuple[float, float]


class AddedOpening(BaseModel):
    id: str = Field(default_factory=lambda: f"user-{uuid.uuid4()}", max_length=80)
    kind: Literal["door", "window"]
    level: int
    start: Coordinate
    end: Coordinate
    sill: float = Field(default=0.9, ge=0, le=5)
    height: float = Field(default=1.2, gt=0.1, le=5)

    @model_validator(mode="after")
    def has_a_usual_width(self) -> Self:
        if not 0.3 <= math.dist(self.start, self.end) <= 8:
            raise ValueError("The width must be between 0.3 and 8 m")
        return self


class OpeningEdits(BaseModel):
    added: list[AddedOpening] = Field(default_factory=list, max_length=300)
    #: Openings read from the plan that do not exist, by their identifier.
    removed: list[str] = Field(default_factory=list, max_length=500)


class MergeRequest(BaseModel):
    space_ids: list[uuid.UUID] = Field(min_length=2, max_length=20)
    name: str | None = Field(default=None, max_length=255)


class SplitRequest(BaseModel):
    start: Coordinate
    end: Coordinate
    names: tuple[str, str] | None = None


class SheetCorners(BaseModel):
    """Corners of a rectangle of the sheet, in fractions of the original photo."""

    corners: tuple[Coordinate, Coordinate, Coordinate, Coordinate]

    @model_validator(mode="after")
    def inside_the_photo(self) -> Self:
        if not all(0 <= value <= 1 for corner in self.corners for value in corner):
            raise ValueError("The corners must be inside the photo")
        return self
