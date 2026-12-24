"""What the user marks on the picture of a plan, in pixels of the corrected image."""

from __future__ import annotations

from typing import Self

from pydantic import BaseModel, Field, model_validator

from app.schemas.space import Point


class PhotoLine(BaseModel):
    """A line between two points of the picture."""

    start: Point
    end: Point

    @model_validator(mode="after")
    def has_length(self) -> Self:
        if self.start == self.end:
            raise ValueError("The two points must be different")
        return self


class PhotoReference(PhotoLine):
    """A distance the user knows. It gives the scale of the picture."""

    meters: float = Field(gt=0.1, le=200)


class PhotoArea(BaseModel):
    """Rectangle around a floor plan. The rest of the sheet is not read."""

    left: float
    top: float
    right: float
    bottom: float

    @model_validator(mode="after")
    def has_size(self) -> Self:
        if self.right <= self.left or self.bottom <= self.top:
            raise ValueError("The area must have width and height")
        return self


class PhotoSettings(BaseModel):
    """Help of the user to read a picture. The floors are the areas, in order."""

    quarter_turns: int = Field(default=0, ge=0, le=3)
    reference: PhotoReference | None = None
    areas: list[PhotoArea] = Field(default_factory=list, max_length=10)
    dividers: list[PhotoLine] = Field(default_factory=list, max_length=200)

    @property
    def is_complete(self) -> bool:
        return self.reference is not None and bool(self.areas)
