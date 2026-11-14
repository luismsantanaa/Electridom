"""Drawing visualization endpoints — parse DXF/DWG/PDF and return JSON for Canvas 2D rendering.

These endpoints complement the existing plan processing pipeline by providing
raw geometry data for the frontend DrawingViewer component.
"""

from __future__ import annotations

import tempfile
import uuid
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import get_db, get_storage
from app.core.storage import StorageService
from app.models.plan import Plan
from app.services.dxf.parser import DxfParser
from app.services.dxf.visualization import (
    DrawingData,
    convert_dxf_to_drawing_data,
    convert_pdf_to_drawing_data,
)

router = APIRouter(prefix="/api/drawings", tags=["drawings"])

ALLOWED_EXTENSIONS = {".dxf", ".dwg", ".pdf"}


@router.post("/parse")  # type: ignore[untyped-decorator]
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


@router.get("/{plan_id}/geometry")  # type: ignore[untyped-decorator]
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
            detail=f"Visualization not supported for file type '{plan.file_type}'. Supported: dxf, dwg, pdf",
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