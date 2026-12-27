"""Changes the user makes on a plan that was read: spaces, openings and the picture."""

import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from starlette.concurrency import run_in_threadpool

from app.api.deps import get_db, get_storage
from app.api.routes.plans import _delete_quietly, _find_idle_picture, _read_again
from app.core.storage import StorageService
from app.models.detected_space import DetectedSpace
from app.models.plan import Plan
from app.schemas.openings import MergeRequest, OpeningEdits, SheetCorners, SplitRequest
from app.schemas.processing import ProcessingStatusResponse
from app.schemas.space import DetectedSpaceResponse
from app.services.geometry.space_edits import (
    SpaceEditError,
    as_vertices,
    divide,
    merge,
    outline,
)
from app.services.photo.correction import straighten_by_corners

router = APIRouter(prefix="/api/plans", tags=["edits"])


async def _find_plan(plan_id: uuid.UUID, db: AsyncSession) -> Plan:
    result = await db.execute(
        select(Plan).options(selectinload(Plan.detected_spaces)).where(Plan.id == plan_id),
    )
    plan = result.scalar_one_or_none()
    if not plan:
        raise HTTPException(status_code=404, detail="Plan not found")
    return plan


def _new_space(source: DetectedSpace, polygon: Any, scale: float, name: str | None) -> Any:
    """A space with another outline. The user drew it, so it counts as reviewed."""
    return DetectedSpace(
        id=uuid.uuid4(),
        plan_id=source.plan_id,
        name=name,
        space_type=source.space_type,
        area_m2=round(polygon.area * scale**2, 4),
        perimeter_m=round(polygon.length * scale, 4),
        vertices=as_vertices(polygon),
        confidence=source.confidence,
        classification_method="user_edit",
        location=source.location,
        is_verified=True,
    )


@router.post("/{plan_id}/spaces/merge", response_model=DetectedSpaceResponse)
async def merge_spaces(
    plan_id: uuid.UUID, request: MergeRequest, db: AsyncSession = Depends(get_db)
) -> DetectedSpaceResponse:
    """Join spaces that are one room. The first one gives the name and the type."""
    plan = await _find_plan(plan_id, db)
    by_id = {space.id: space for space in plan.detected_spaces if space.vertices}
    spaces = [by_id.get(space_id) for space_id in dict.fromkeys(request.space_ids)]
    chosen = [space for space in spaces if space]
    if len(chosen) != len(spaces):
        raise HTTPException(status_code=404, detail="Space not found")
    if len({(space.location or {}).get("level") for space in chosen}) > 1:
        raise HTTPException(status_code=400, detail="Los espacios son de pisos distintos")
    try:
        outlines = [outline(space.vertices) for space in chosen]
        joined = merge(outlines)
    except SpaceEditError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error

    drawn = sum(o.area for o in outlines)
    scale = (sum(space.area_m2 or 0.0 for space in chosen) / drawn) ** 0.5
    space = _new_space(chosen[0], joined, scale, request.name or chosen[0].name)
    for old in chosen:
        await db.delete(old)
    db.add(space)
    await db.flush()
    await db.refresh(space)
    return DetectedSpaceResponse.model_validate(space)


@router.post("/{plan_id}/spaces/{space_id}/split", response_model=list[DetectedSpaceResponse])
async def split_space(
    plan_id: uuid.UUID,
    space_id: uuid.UUID,
    request: SplitRequest,
    db: AsyncSession = Depends(get_db),
) -> list[DetectedSpaceResponse]:
    """Divide a space in two along a line, in the coordinates of its outline."""
    plan = await _find_plan(plan_id, db)
    space = next((s for s in plan.detected_spaces if s.id == space_id and s.vertices), None)
    if not space:
        raise HTTPException(status_code=404, detail="Space not found")
    try:
        polygon = outline(space.vertices)
        parts = divide(polygon, request.start, request.end)
    except SpaceEditError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error

    scale = ((space.area_m2 or 0.0) / polygon.area) ** 0.5
    base = space.name or "Espacio"
    names = [*(request.names or (f"{base} A", f"{base} B"))]
    names += [f"{base} {number}" for number in range(3, len(parts) + 1)]
    new = [_new_space(space, part, scale, name) for part, name in zip(parts, names, strict=True)]
    await db.delete(space)
    db.add_all(new)
    await db.flush()
    for part in new:
        await db.refresh(part)
    return [DetectedSpaceResponse.model_validate(part) for part in new]


@router.get("/{plan_id}/openings", response_model=OpeningEdits)
async def get_openings(plan_id: uuid.UUID, db: AsyncSession = Depends(get_db)) -> OpeningEdits:
    """Doors and windows the user changed on the 3D model."""
    plan = await _find_plan(plan_id, db)
    return OpeningEdits.model_validate((plan.processing_result or {}).get("openings") or {})


@router.put("/{plan_id}/openings", response_model=OpeningEdits)
async def save_openings(
    plan_id: uuid.UUID, edits: OpeningEdits, db: AsyncSession = Depends(get_db)
) -> OpeningEdits:
    """Replace the changes of the user on doors and windows."""
    plan = await _find_plan(plan_id, db)
    plan.processing_result = (plan.processing_result or {}) | {
        "openings": edits.model_dump(mode="json")
    }
    await db.flush()
    return edits


@router.put("/{plan_id}/straighten", response_model=ProcessingStatusResponse)
async def straighten_picture(
    plan_id: uuid.UUID,
    request: SheetCorners,
    db: AsyncSession = Depends(get_db),
    storage_service: StorageService = Depends(get_storage),
) -> ProcessingStatusResponse:
    """Straighten a photo taken at an angle with four corners the user marked."""
    plan = await _find_idle_picture(plan_id, db)
    result = plan.processing_result or {}
    original = result.get("original_key") or plan.storage_key
    data = await run_in_threadpool(storage_service.download_file, original)
    try:
        straight = await run_in_threadpool(straighten_by_corners, data, list(request.corners))
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error

    previous = plan.storage_key
    key = f"plans/{plan_id}/{uuid.uuid4()}/straight.jpg"
    await run_in_threadpool(storage_service.upload_file, key, straight, "image/jpeg")
    plan.storage_key = key
    # Every other mark was made on the crooked picture
    kept = {name: result[name] for name in ("second_sheet",) if name in result}
    plan.processing_result = kept | {"original_key": original}
    response = await _read_again(plan, db)
    if previous != original:
        _delete_quietly(storage_service, previous)
    return response


@router.delete("/{plan_id}/straighten", response_model=ProcessingStatusResponse)
async def restore_picture(
    plan_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    storage_service: StorageService = Depends(get_storage),
) -> ProcessingStatusResponse:
    """Go back to the photo as it was uploaded."""
    plan = await _find_idle_picture(plan_id, db)
    result = plan.processing_result or {}
    original = result.get("original_key")
    if not original:
        raise HTTPException(status_code=404, detail="The photo was not straightened")
    previous, plan.storage_key = plan.storage_key, original
    plan.processing_result = {k: result[k] for k in ("second_sheet",) if k in result}
    response = await _read_again(plan, db)
    _delete_quietly(storage_service, previous)
    return response
