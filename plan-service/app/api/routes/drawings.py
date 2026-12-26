"""Drawing visualization endpoints — parse DXF/DWG/PDF and return JSON for Canvas 2D rendering.

These endpoints complement the existing plan processing pipeline by providing
raw geometry data for the frontend DrawingViewer component.
"""

from __future__ import annotations

import asyncio
import tempfile
import uuid
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_db, get_storage
from app.core.storage import StorageService
from app.models.detected_space import DetectedSpace
from app.models.plan import Plan
from app.services.dxf.cad_render import render_cad_cached
from app.services.dxf.model_3d import cached_model
from app.services.dxf.parser import DxfParser
from app.services.dxf.visualization import (
    convert_dxf_to_drawing_data,
    convert_pdf_to_drawing_data,
)
from app.services.photo.model_3d import build_photo_model
from app.tasks.process_pdf import IMAGE_EXTENSIONS

router = APIRouter(prefix="/api/drawings", tags=["drawings"])

ALLOWED_EXTENSIONS = {".dxf", ".dwg", ".pdf"}


@router.post("/parse")
async def parse_drawing_for_view(
    file: UploadFile,
) -> dict[str, Any]:
    """Parse an uploaded DXF/DWG/PDF file and return drawing data for visualization.

    This endpoint accepts a file upload, parses it using the existing DXF/PDF
    parsers, and returns a normalized JSON structure that the frontend
    DrawingViewer component can render directly with Canvas 2D.

    The response contains:
    - layers: list of named layers with display colors
    - entities: list of drawable entities (LINE, POLYLINE, ARC, CIRCLE, TEXT, etc.)
    - extents: bounding box {min: [x,y], max: [x,y]}
    - units: detected unit system
    - dxf_version: file format version
    - entity_count: total number of entities
    """
    if not file.filename:
        raise HTTPException(status_code=400, detail="File name is required")

    ext = Path(file.filename).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid file type '{ext}'. Allowed: {', '.join(sorted(ALLOWED_EXTENSIONS))}",
        )

    # Save uploaded file to temp directory
    content = await file.read()
    with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as tmp:
        tmp.write(content)
        tmp_path = tmp.name

    try:
        if ext in (".dxf", ".dwg"):
            parser = DxfParser()
            entities = parser.parse(tmp_path, expand_blocks=True)
            drawing_data = convert_dxf_to_drawing_data(entities)
        else:  # .pdf
            drawing_data = convert_pdf_to_drawing_data(tmp_path)

        return drawing_data.__dict__

    except Exception as exc:
        raise HTTPException(
            status_code=422,
            detail=f"Failed to parse {ext.upper()} file: {str(exc)}",
        )
    finally:
        Path(tmp_path).unlink(missing_ok=True)


@router.get("/{plan_id}/geometry")
async def get_plan_geometry(
    plan_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    storage_service: StorageService = Depends(get_storage),
) -> dict[str, Any]:
    """Get the parsed geometry of an existing plan for visualization.

    This endpoint retrieves a previously uploaded plan from storage,
    parses it, and returns the drawing data for the frontend renderer.

    Use this when you already have a plan_id from the upload flow and want
    to visualize its contents without re-uploading.
    """
    query = select(Plan).where(Plan.id == plan_id)
    result = await db.execute(query)
    plan = result.scalar_one_or_none()

    if not plan:
        raise HTTPException(status_code=404, detail="Plan not found")

    if plan.file_type not in ("dxf", "dwg", "pdf"):
        raise HTTPException(
            status_code=400,
            detail=(
                f"Visualization not supported for file type '{plan.file_type}'. "
                "Supported: dxf, dwg, pdf"
            ),
        )

    # Download file from storage to temp
    try:
        file_data = storage_service.download_file(plan.storage_key)
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to retrieve file from storage: {str(exc)}",
        )

    ext = f".{plan.file_type}"
    with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as tmp:
        tmp.write(file_data)
        tmp_path = tmp.name

    try:
        if plan.file_type in ("dxf", "dwg"):
            parser = DxfParser()
            entities = parser.parse(tmp_path, expand_blocks=True)
            drawing_data = convert_dxf_to_drawing_data(entities)
        else:  # pdf
            drawing_data = convert_pdf_to_drawing_data(tmp_path)

        return drawing_data.__dict__

    except Exception as exc:
        raise HTTPException(
            status_code=422,
            detail=f"Failed to parse plan geometry: {str(exc)}",
        )
    finally:
        Path(tmp_path).unlink(missing_ok=True)


@router.post("/cad")
async def render_uploaded_cad(file: UploadFile) -> dict[str, Any]:
    """Resolve an uploaded DXF/DWG to the geometry, layers and sheets the viewer draws."""
    suffix = Path(file.filename or "").suffix.lower()
    if suffix not in (".dxf", ".dwg"):
        raise HTTPException(status_code=400, detail="Only DXF or DWG files can be rendered")
    content = await file.read()
    try:
        return await asyncio.to_thread(render_cad_cached, content, suffix)
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Failed to render drawing: {exc}") from exc


@router.get("/{plan_id}/cad")
async def render_plan_cad(
    plan_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    storage_service: StorageService = Depends(get_storage),
) -> dict[str, Any]:
    """Resolve a stored plan's DXF/DWG to drawable geometry (see render_uploaded_cad)."""
    result = await db.execute(select(Plan).where(Plan.id == plan_id))
    plan = result.scalar_one_or_none()
    if not plan:
        raise HTTPException(status_code=404, detail="Plan not found")
    if plan.file_type not in ("dxf", "dwg"):
        raise HTTPException(
            status_code=400,
            detail=f"CAD rendering not supported for file type '{plan.file_type}'",
        )
    try:
        file_data = await asyncio.to_thread(storage_service.download_file, plan.storage_key)
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to retrieve file from storage: {str(exc)}",
        ) from exc
    try:
        return await asyncio.to_thread(render_cad_cached, file_data, f".{plan.file_type}")
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Failed to render drawing: {exc}") from exc


@router.get("/{plan_id}/model3d")
async def get_plan_model_3d(
    plan_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    storage_service: StorageService = Depends(get_storage),
) -> dict[str, Any]:
    """3D building model (levels, walls, spaces) built from the plan's DXF/DWG."""
    plan = (await db.execute(select(Plan).where(Plan.id == plan_id))).scalar_one_or_none()
    if not plan:
        raise HTTPException(status_code=404, detail="Plan not found")
    building = (plan.processing_result or {}).get("building")
    if plan.file_type in IMAGE_EXTENSIONS and building:
        rooms = await db.execute(select(DetectedSpace).where(DetectedSpace.plan_id == plan_id))
        return build_photo_model(
            building,
            [
                {
                    "name": space.name,
                    "space_type": space.space_type,
                    "vertices": space.vertices,
                    "location": space.location,
                }
                for space in rooms.scalars().all()
            ],
        )
    if plan.file_type not in ("dxf", "dwg"):
        raise HTTPException(
            status_code=400,
            detail=f"3D model not supported for file type '{plan.file_type}'",
        )
    try:
        file_data = storage_service.download_file(plan.storage_key)
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to retrieve file from storage: {str(exc)}",
        ) from exc

    spaces_result = await db.execute(select(DetectedSpace).where(DetectedSpace.plan_id == plan_id))
    spaces = [
        {"name": space.name, "space_type": space.space_type, "vertices": space.vertices}
        for space in spaces_result.scalars().all()
        if isinstance(space.vertices, list) and space.vertices
    ]

    def build() -> dict[str, Any]:
        with tempfile.NamedTemporaryFile(suffix=f".{plan.file_type}", delete=False) as tmp:
            tmp.write(file_data)
            tmp_path = tmp.name
        try:
            return cached_model(
                file_data,
                spaces,
                lambda: DxfParser().parse(tmp_path, expand_blocks=True),
            )
        finally:
            Path(tmp_path).unlink(missing_ok=True)

    try:
        return await asyncio.to_thread(build)
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Failed to build 3D model: {exc}") from exc
