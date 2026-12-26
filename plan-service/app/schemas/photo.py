"""What the user marks on the picture of a plan, in pixels of the corrected image."""

from __future__ import annotations

from typing import Literal, Self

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


class PhotoSheet(BaseModel):
    """A second photo of the same floors, such as the one with the dimensions."""

    storage_key: str
    filename: str
    file_type: str
    kind: Literal["spaces", "dimensions", "other"] | None = None


class PhotoDimension(BaseModel):
    """Value the user typed for a number written on the picture. It always wins."""

    axis: Literal["horizontal", "vertical"]
    x: float
    y: float
    value_m: float = Field(gt=0.04, le=200)


class PhotoSettings(BaseModel):
    """Help of the user to read a picture. The floors are the areas, in order."""

    quarter_turns: int = Field(default=0, ge=0, le=3)
    reference: PhotoReference | None = None
    areas: list[PhotoArea] = Field(default_factory=list, max_length=10)
    dividers: list[PhotoLine] = Field(default_factory=list, max_length=200)
    dimensions: list[PhotoDimension] = Field(default_factory=list, max_length=500)
    # Pictures of the numbers may be sent to an external service only if the user says so
    read_dimensions: bool = False

    def resized(self, factor_x: float, factor_y: float) -> Self:
        """The same marks on a picture of another size."""

        def move(point: Point) -> Point:
            return Point(x=point.x * factor_x, y=point.y * factor_y)

        reference = self.reference
        return self.model_copy(
            update={
                "reference": reference
                and reference.model_copy(
                    update={"start": move(reference.start), "end": move(reference.end)}
                ),
                "areas": [
                    PhotoArea(
                        left=a.left * factor_x,
                        top=a.top * factor_y,
                        right=a.right * factor_x,
                        bottom=a.bottom * factor_y,
                    )
                    for a in self.areas
                ],
                "dimensions": [
                    d.model_copy(update={"x": d.x * factor_x, "y": d.y * factor_y})
                    for d in self.dimensions
                ],
                "dividers": [
                    PhotoLine(start=move(line.start), end=move(line.end)) for line in self.dividers
                ],
            }
        )

    @property
    def is_marked(self) -> bool:
        """The floors are known. The scale may come from the dimensions."""
        return bool(self.areas)
