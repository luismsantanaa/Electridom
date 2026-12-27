"""Plan endpoints — upload, list, detail, delete, spaces, download."""

import logging
import uuid
from io import BytesIO
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, UploadFile
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from starlette.concurrency import run_in_threadpool
from starlette.responses import Response, StreamingResponse

from app.api.deps import current_user_id, get_db, get_storage, visible_to
from app.core.config import settings
from app.core.storage import StorageService
from app.models.plan import Plan
from app.schemas.photo import PhotoSettings, PhotoSheet
from app.schemas.plan import PlanDetail, PlanListItem, PlanListResponse, PlanUploadResponse
from app.schemas.processing import ProcessingStatusResponse
from app.schemas.space import DetectedSpaceResponse, SpaceUpdateRequest
from app.services.photo.correction import correct
from app.services.photo.reading import encode
from app.tasks.process_dxf import process_dxf_task
from app.tasks.process_pdf import IMAGE_EXTENSIONS, process_pdf_task

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/plans", tags=["plans"])

ALLOWED_EXTENSIONS = {".pdf", ".dxf", ".dwg", ".png", ".jpg", ".jpeg", ".webp", ".tiff"}
MAX_FILE_SIZE = settings.max_file_size_mb * 1024 * 1024  # Convert MB to bytes

_CONTENT_TYPES: dict[str, str] = {
    "pdf": "application/pdf",
    "dxf": "application/dxf",
    "dwg": "application/acad",
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "webp": "image/webp",
    "tiff": "image/tiff",
}


def _validate_file(filename: str, content_length: int) -> tuple[str, str]:
    """Validate uploaded file extension and size. Returns (file_type, extension)."""
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid file type '{ext}'. Allowed: {', '.join(sorted(ALLOWED_EXTENSIONS))}",
        )
    if content_length > MAX_FILE_SIZE:
        raise HTTPException(
            status_code=413,
            detail=f"File too large. Maximum size: {settings.max_file_size_mb}MB",
        )
    file_type = ext[1:]  # Remove the dot
    return file_type, ext


@router.post("/upload", response_model=PlanUploadResponse, status_code=201)
async def upload_plan(
    file: UploadFile,
    project_id: uuid.UUID | None = None,
    user_id: uuid.UUID = Depends(current_user_id),
    db: AsyncSession = Depends(get_db),
    storage_service: StorageService = Depends(get_storage),
) -> PlanUploadResponse:
    """Upload a PDF, DXF, DWG, PNG, JPG, WEBP or TIFF plan file for processing.

    The file is stored in MinIO and a Celery task is queued for processing.
    """
    if not file.filename:
        raise HTTPException(status_code=400, detail="File name is required")

    # Read file content
    content = await file.read()
    content_length = len(content)

    # Validate
    file_type, ext = _validate_file(file.filename, content_length)

    # Generate storage key
    plan_id = uuid.uuid4()
    storage_key = f"plans/{plan_id}/{file.filename}"

    # Upload to MinIO
    content_type = _CONTENT_TYPES.get(file_type, "application/octet-stream")
    storage_service.upload_file(storage_key, content, content_type)

    # Create plan record in database
    plan = Plan(
        id=plan_id,
        project_id=project_id,
        owner_id=user_id,
        file_type=file_type,
        storage_key=storage_key,
        original_filename=file.filename,
        processing_status="pending",
    )
    db.add(plan)
    await db.flush()

    # Queue Celery task for processing. DWG files go through the DXF
    # pipeline: the parser converts them with ODA File Converter.
    # PNG images use the same Celery task as PDF (raster/image branch).
    if file_type in ("dxf", "dwg"):
        task = process_dxf_task.delay(str(plan_id))
    else:
        task = process_pdf_task.delay(str(plan_id))

    plan.processing_result = {"celery_task_id": task.id}
    await db.flush()

    return PlanUploadResponse(
        plan_id=plan.id,
        storage_key=storage_key,
        original_filename=file.filename,
        file_type=file_type,
        processing_status="pending",
    )


@router.get("", response_model=PlanListResponse)
async def list_plans(
    page: int = 1,
    page_size: int = 20,
    project_id: uuid.UUID | None = None,
    status: str | None = None,
    user_id: uuid.UUID = Depends(current_user_id),
    db: AsyncSession = Depends(get_db),
) -> PlanListResponse:
    """List plans with pagination and optional filters."""
    query = select(Plan).where(visible_to(user_id))

    if project_id:
        query = query.where(Plan.project_id == project_id)
    if status:
        query = query.where(Plan.processing_status == status)

    # Count total
    count_query = select(func.count()).select_from(query.subquery())
    total_result = await db.execute(count_query)
    total = total_result.scalar() or 0

    # Paginate
    query = query.options(selectinload(Plan.detected_spaces))
    query = query.order_by(Plan.created_at.desc())
    query = query.offset((page - 1) * page_size).limit(page_size)

    result = await db.execute(query)
    plans = result.scalars().all()

    items = [
        PlanListItem(
            id=plan.id,
            project_id=plan.project_id,
            file_type=plan.file_type,
            original_filename=plan.original_filename,
            processing_status=plan.processing_status,
            space_count=len(plan.detected_spaces) if plan.detected_spaces else 0,
            created_at=plan.created_at,
        )
        for plan in plans
    ]

    return PlanListResponse(
        items=items,
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/{plan_id}", response_model=PlanDetail)
async def get_plan(
    plan_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
) -> PlanDetail:
    """Get detailed information about a specific plan."""
    query = (
        select(Plan)
        .options(selectinload(Plan.detected_spaces))
        .where(Plan.id == plan_id)
    )
    result = await db.execute(query)
    plan = result.scalar_one_or_none()

    if not plan:
        raise HTTPException(status_code=404, detail="Plan not found")

    return PlanDetail(
        id=plan.id,
        project_id=plan.project_id,
        file_type=plan.file_type,
        storage_key=plan.storage_key,
        original_filename=plan.original_filename,
        processing_status=plan.processing_status,
        processing_error=plan.processing_error,
        created_at=plan.created_at,
        updated_at=plan.updated_at,
        space_count=len(plan.detected_spaces) if plan.detected_spaces else 0,
    )


@router.get("/{plan_id}/status", response_model=ProcessingStatusResponse)
async def get_plan_status(
    plan_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
) -> ProcessingStatusResponse:
    """Get the current processing status of a plan."""
    query = (
        select(Plan)
        .options(selectinload(Plan.detected_spaces))
        .where(Plan.id == plan_id)
    )
    result = await db.execute(query)
    plan = result.scalar_one_or_none()

    if not plan:
        raise HTTPException(status_code=404, detail="Plan not found")

    celery_task_id = None
    if isinstance(plan.processing_result, dict):
        raw_id = plan.processing_result.get("celery_task_id")
        if isinstance(raw_id, str) and raw_id:
            celery_task_id = raw_id

    return ProcessingStatusResponse(
        plan_id=plan.id,
        processing_status=plan.processing_status,
        celery_task_id=celery_task_id,
        error_message=plan.processing_error,
        spaces_detected=len(plan.detected_spaces) if plan.detected_spaces else None,
    )


@router.get("/{plan_id}/result")
async def get_plan_result(
    plan_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Get the processing result (detected spaces) for a plan."""
    query = (
        select(Plan)
        .options(selectinload(Plan.detected_spaces))
        .where(Plan.id == plan_id)
    )
    result = await db.execute(query)
    plan = result.scalar_one_or_none()

    if not plan:
        raise HTTPException(status_code=404, detail="Plan not found")

    if plan.processing_status != "completed":
        return {
            "plan_id": str(plan.id),
            "processing_status": plan.processing_status,
            "message": "Plan processing not yet completed.",
            "spaces": [],
        }

    spaces: list[dict[str, Any]] = [
        {
            "id": str(space.id),
            "name": space.name,
            "space_type": space.space_type,
            "area_m2": space.area_m2,
            "perimeter_m": space.perimeter_m,
            "vertices": space.vertices,
            "confidence": space.confidence,
            "classification_method": space.classification_method,
            "measurements": space.measurements,
            "location": space.location,
            "is_verified": space.is_verified,
        }
        for space in (plan.detected_spaces or [])
        if space.vertices  # a space without outline was deleted by the user
    ]

    processing_meta: dict[str, Any] = {}
    if isinstance(plan.processing_result, dict):
        processing_meta = plan.processing_result.get("metadata") or {}

    return {
        "plan_id": str(plan.id),
        "file_type": plan.file_type,
        "processing_status": plan.processing_status,
        "spaces": spaces,
        "statistics": {
            "total_spaces": len(spaces),
            "total_area_m2": sum(s.get("area_m2", 0) or 0 for s in spaces),
            "classified_spaces": sum(1 for s in spaces if s.get("space_type")),
            "unclassified_spaces": sum(1 for s in spaces if not s.get("space_type")),
            "average_confidence": (
                sum(s.get("confidence", 0) or 0 for s in spaces) / len(spaces)
                if spaces
                else 0
            ),
        },
        "photo": _photo_settings(plan),
        "sheets": _describe_sheets(plan),
        "dimensions": (plan.processing_result or {}).get("dimensions"),
        "straightened": bool((plan.processing_result or {}).get("original_key")),
        "has_model_3d": bool((plan.processing_result or {}).get("building")),
        "metadata": {
            "is_photo": processing_meta.get("is_photo"),
            "scale_source": processing_meta.get("scale_source"),
            "meters_per_pixel": processing_meta.get("meters_per_pixel"),
            "image_width_px": processing_meta.get("image_width_px"),
            "image_height_px": processing_meta.get("image_height_px"),
        },
    }


def _photo_settings(plan: Plan) -> dict[str, Any] | None:
    """Marks of the user. Plans saved before a mark existed get its default."""
    stored = (plan.processing_result or {}).get("photo")
    return PhotoSettings.model_validate(stored).model_dump() if stored else None


def _describe_sheets(plan: Plan) -> dict[str, Any] | None:
    """What each sheet of a picture plan shows, as the user needs to know it."""
    result = plan.processing_result or {}
    if "sheet_kind" not in result:
        return None
    second = _second_sheet(plan)
    return {
        "kind": result["sheet_kind"],
        "filename": plan.original_filename,
        "second": second and {"kind": second.kind, "filename": second.filename},
        "match": (result.get("metadata") or {}).get("sheets_match"),
    }


@router.delete("/{plan_id}", status_code=204)
async def delete_plan(
    plan_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    storage_service: StorageService = Depends(get_storage),
) -> None:
    """Delete a plan and its associated file from storage."""
    query = select(Plan).where(Plan.id == plan_id)
    result = await db.execute(query)
    plan = result.scalar_one_or_none()

    if not plan:
        raise HTTPException(status_code=404, detail="Plan not found")

    # Delete file from MinIO
    try:
        storage_service.delete_file(plan.storage_key)
    except Exception:
        pass  # File might already be deleted
    second = _second_sheet(plan)
    if second:
        _delete_quietly(storage_service, second.storage_key)
    original = (plan.processing_result or {}).get("original_key")
    if original:
        _delete_quietly(storage_service, original)
    _delete_quietly(storage_service, f"plans/{plan_id}/model3d.json.gz")

    # Delete from database (cascades to detected_spaces)
    await db.delete(plan)


@router.patch("/{plan_id}/spaces/{space_id}", response_model=DetectedSpaceResponse)
async def update_detected_space(
    plan_id: uuid.UUID,
    space_id: uuid.UUID,
    update: SpaceUpdateRequest,
    db: AsyncSession = Depends(get_db),
) -> DetectedSpaceResponse:
    """Update/verify a detected space within a plan."""
    result = await db.execute(
        select(Plan)
        .options(selectinload(Plan.detected_spaces))
        .where(Plan.id == plan_id),
    )
    plan = result.scalar_one_or_none()

    if not plan:
        raise HTTPException(status_code=404, detail="Plan not found")

    space = next(
        (s for s in (plan.detected_spaces or []) if s.id == space_id),
        None,
    )
    if not space:
        raise HTTPException(status_code=404, detail="Space not found")

    update_data = update.model_dump(exclude_unset=True)

    # Vertices changes reset verification status
    if "vertices" in update_data:
        update_data["is_verified"] = False

    for field, value in update_data.items():
        setattr(space, field, value)

    await db.flush()

    return DetectedSpaceResponse.model_validate(space)


async def _find_picture(plan_id: uuid.UUID, db: AsyncSession) -> Plan:
    result = await db.execute(
        select(Plan).options(selectinload(Plan.detected_spaces)).where(Plan.id == plan_id),
    )
    plan = result.scalar_one_or_none()
    if not plan:
        raise HTTPException(status_code=404, detail="Plan not found")
    if plan.file_type not in IMAGE_EXTENSIONS:
        raise HTTPException(status_code=400, detail="The plan is not a picture")
    return plan


async def _find_idle_picture(plan_id: uuid.UUID, db: AsyncSession) -> Plan:
    plan = await _find_picture(plan_id, db)
    if plan.processing_status in ("pending", "processing"):
        raise HTTPException(status_code=409, detail="Plan is already being processed")
    return plan


def _second_sheet(plan: Plan) -> PhotoSheet | None:
    stored = (plan.processing_result or {}).get("second_sheet")
    return PhotoSheet.model_validate(stored) if stored else None


def _delete_quietly(storage_service: StorageService, key: str) -> None:
    try:
        storage_service.delete_file(key)
    except Exception:  # noqa: BLE001
        logger.warning("Could not delete %s from storage", key)


async def _read_again(plan: Plan, db: AsyncSession) -> ProcessingStatusResponse:
    """Queue a plan picture whose marks or sheets changed."""
    plan.processing_status = "pending"
    plan.processing_error = None
    # The task reads the changes from the database: they must be there before it starts
    await db.commit()
    task = process_pdf_task.delay(str(plan.id))
    return ProcessingStatusResponse(
        plan_id=plan.id,
        processing_status="pending",
        celery_task_id=task.id,
        error_message=None,
        spaces_detected=None,
    )


@router.put("/{plan_id}/photo", response_model=ProcessingStatusResponse)
async def update_photo_settings(
    plan_id: uuid.UUID,
    photo: PhotoSettings,
    db: AsyncSession = Depends(get_db),
) -> ProcessingStatusResponse:
    """Save what the user marked on a plan picture and read it again."""
    plan = await _find_idle_picture(plan_id, db)
    plan.processing_result = (plan.processing_result or {}) | {"photo": photo.model_dump()}
    return await _read_again(plan, db)


@router.post("/{plan_id}/sheet", response_model=ProcessingStatusResponse)
async def add_second_sheet(
    plan_id: uuid.UUID,
    file: UploadFile,
    db: AsyncSession = Depends(get_db),
    storage_service: StorageService = Depends(get_storage),
) -> ProcessingStatusResponse:
    """Add another photo of the same floors, such as the one with the dimensions."""
    plan = await _find_idle_picture(plan_id, db)
    content = await file.read()
    file_type, _ = _validate_file(file.filename or "", len(content))
    if file_type not in IMAGE_EXTENSIONS:
        raise HTTPException(status_code=400, detail="The second sheet must be a picture")

    replaced = _second_sheet(plan)
    sheet = PhotoSheet(
        # A new name each time: the first sheet may have come from here and not be replaced
        storage_key=f"plans/{plan_id}/{uuid.uuid4()}/{file.filename}",
        filename=file.filename or "",
        file_type=file_type,
    )
    await run_in_threadpool(
        storage_service.upload_file, sheet.storage_key, content, _CONTENT_TYPES[file_type]
    )
    plan.processing_result = (plan.processing_result or {}) | {"second_sheet": sheet.model_dump()}
    response = await _read_again(plan, db)
    if replaced:
        _delete_quietly(storage_service, replaced.storage_key)
    return response


@router.delete("/{plan_id}/sheet", response_model=ProcessingStatusResponse)
async def remove_second_sheet(
    plan_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    storage_service: StorageService = Depends(get_storage),
) -> ProcessingStatusResponse:
    """Forget the second photo of a plan and read the first one alone."""
    plan = await _find_idle_picture(plan_id, db)
    removed = _second_sheet(plan)
    if not removed:
        raise HTTPException(status_code=404, detail="The plan has no second sheet")
    plan.processing_result = {
        key: value
        for key, value in (plan.processing_result or {}).items()
        if key != "second_sheet"
    }
    response = await _read_again(plan, db)
    _delete_quietly(storage_service, removed.storage_key)
    return response


@router.get("/{plan_id}/image")
async def get_plan_image(
    plan_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    storage_service: StorageService = Depends(get_storage),
) -> Response:
    """Return the corrected picture of a plan, on which its spaces are placed."""
    plan = await _find_picture(plan_id, db)
    stored = (plan.processing_result or {}).get("photo")
    turns = PhotoSettings.model_validate(stored).quarter_turns if stored else None

    def render() -> tuple[bytes, str]:
        return encode(correct(storage_service.download_file(plan.storage_key), turns))

    data, media_type = await run_in_threadpool(render)
    # The same address shows another picture after a turn
    return Response(data, media_type=media_type, headers={"Cache-Control": "no-store"})


@router.get("/{plan_id}/sheet/image")
async def get_second_sheet_image(
    plan_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    storage_service: StorageService = Depends(get_storage),
) -> Response:
    """Return the second sheet with the turn and the size of the first one."""
    plan = await _find_picture(plan_id, db)
    sheet = _second_sheet(plan)
    if not sheet:
        raise HTTPException(status_code=404, detail="The plan has no second sheet")
    result = plan.processing_result or {}
    metadata = result.get("metadata") or {}

    def render() -> tuple[bytes, str]:
        turns = PhotoSettings.model_validate(result.get("photo") or {}).quarter_turns
        first = correct(storage_service.download_file(plan.storage_key))
        data = storage_service.download_file(sheet.storage_key)
        extra = turns - first.quarter_turns
        second = correct(data, (correct(data).quarter_turns + extra) % 4)
        width, height = metadata.get("image_width_px"), metadata.get("image_height_px")
        return encode(second, (width, height) if width and height else None)

    content, media_type = await run_in_threadpool(render)
    return Response(content, media_type=media_type, headers={"Cache-Control": "no-store"})


@router.get("/{plan_id}/download")
async def download_plan(
    plan_id: uuid.UUID,
    original: bool = False,
    db: AsyncSession = Depends(get_db),
    storage_service: StorageService = Depends(get_storage),
) -> StreamingResponse:
    """Download the original plan file from storage."""
    result = await db.execute(select(Plan).where(Plan.id == plan_id))
    plan = result.scalar_one_or_none()

    if not plan:
        raise HTTPException(status_code=404, detail="Plan not found")

    # A photo the user straightened keeps the one that was uploaded
    uploaded = (plan.processing_result or {}).get("original_key")
    data = storage_service.download_file(uploaded if original and uploaded else plan.storage_key)
    media_type = _CONTENT_TYPES.get(plan.file_type, "application/octet-stream")

    return StreamingResponse(
        BytesIO(data),
        media_type=media_type,
        headers={
            # inline so the 2D viewer can use the blob as a background image
            "Content-Disposition": f'inline; filename="{plan.original_filename}"',
        },
    )
