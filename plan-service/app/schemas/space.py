"""Pydantic schemas for DetectedSpace entity."""

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field


class Point(BaseModel):
    """2D coordinate point."""

    x: float
    y: float


class SpaceMeasurements(BaseModel):
    """Clear width and length of a room.

    A side comes from a dimension drawn on the plan or from the geometry of the walls.
    """

    width_m: float
    length_m: float
    width_source: Literal["dimension", "geometry"]
    length_source: Literal["dimension", "geometry"]
    confidence: float


class SpaceLocation(BaseModel):
    """Floor of a room and the origin of its sheet, in the coordinates of ``vertices``."""

    level: int
    origin_x: float
    origin_y: float


class DetectedSpaceResponse(BaseModel):
    """Detected space information."""

    id: uuid.UUID
    plan_id: uuid.UUID
    name: str | None = None
    space_type: str | None = None
    area_m2: float | None = None
    perimeter_m: float | None = None
    vertices: list[Point]
    confidence: float | None = None
    classification_method: str | None = None
    measurements: SpaceMeasurements | None = None
    location: SpaceLocation | None = None
    is_verified: bool = False
    created_at: datetime

    model_config = {"from_attributes": True}


class SpaceUpdateRequest(BaseModel):
    """Request to update/verify a detected space."""

    name: str | None = None
    space_type: str | None = None
    vertices: list[Point] | None = None
    is_verified: bool | None = None


class SpaceStatistics(BaseModel):
    """Statistics about detected spaces in a plan."""

    total_spaces: int
    total_area_m2: float
    classified_spaces: int
    unclassified_spaces: int
    average_confidence: float


class ProcessingResult(BaseModel):
    """Full processing result for a plan."""

    plan_id: uuid.UUID
    file_type: str
    processing_status: str
    metadata: dict[str, Any] = Field(default_factory=dict)
    spaces: list[DetectedSpaceResponse] = Field(default_factory=list)
    statistics: SpaceStatistics | None = None
