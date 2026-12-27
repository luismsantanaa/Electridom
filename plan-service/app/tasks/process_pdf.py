"""PDF/PNG/JPG/WEBP/TIFF processing Celery task."""

from __future__ import annotations

import asyncio
import logging
import os
import tempfile
import uuid
from pathlib import Path
from typing import Any, cast

from sqlalchemy import delete, select
from sqlalchemy.orm import selectinload

from app.core.celery_app import celery_app
from app.core.database import task_session_factory as async_session_factory
from app.core.storage import storage
from app.models.detected_space import DetectedSpace
from app.models.plan import Plan
from app.schemas.photo import PhotoSettings, PhotoSheet
from app.services.pdf.ocr_engine import OcrEngine
from app.services.photo.correction import CorrectedPhoto, correct
from app.services.photo.labels import find_sheet_kind
from app.services.photo.reading import (
    DimensionSheet,
    PictureFrame,
    ReviewedSpace,
    keep_reviewed,
    read_photo,
    was_named,
)
from app.services.processing.orchestrator import ProcessingOrchestrator

logger = logging.getLogger(__name__)

IMAGE_EXTENSIONS = {"png", "jpg", "jpeg", "webp", "tiff"}


def _reviewed_spaces(plan: Plan) -> list[ReviewedSpace]:
    return [
        ReviewedSpace(space.name, space.space_type, space.is_verified, cast("Any", space.vertices))
        for space in plan.detected_spaces
        if space.is_verified or was_named(space.name, space.classification_method)
    ]


def _previous_frame(metadata: dict[str, Any]) -> PictureFrame | None:
    """Picture on which the saved spaces were read, or None when they had no scale."""
    if not metadata.get("meters_per_pixel") or "quarter_turns" not in metadata:
        return None
    return PictureFrame(
        metadata["meters_per_pixel"],
        metadata["quarter_turns"],
        metadata["image_width_px"],
        metadata["image_height_px"],
    )


def _read_sheets(
    plan: Plan, main: bytes, turns: int | None, ocr: OcrEngine
) -> tuple[CorrectedPhoto, CorrectedPhoto | None, dict[str, Any]]:
    """Correct the sheets of a plan and tell which one shows the spaces.

    The rooms are read on the sheet that shows them. When the user sent the one with the
    dimensions first, the two sheets change places.
    """
    previous = plan.processing_result or {}
    kind = previous.get("sheet_kind")
    stored = previous.get("second_sheet")
    photo = correct(main, turns)
    if not photo.is_photo and not stored:
        return photo, None, {}
    kind = kind or find_sheet_kind(photo.image, ocr)
    if not stored:
        return photo, None, {"sheet_kind": kind}

    second = PhotoSheet.model_validate(stored)
    data = storage.download_file(second.storage_key)
    upright = correct(data)
    # Both sheets lie the same way on the table: a turn of the user is for both
    extra = photo.quarter_turns - correct(main).quarter_turns
    other = correct(data, (upright.quarter_turns + extra) % 4)
    second.kind = second.kind or find_sheet_kind(upright.image, ocr)
    if kind != "spaces" and second.kind == "spaces":
        first = PhotoSheet(
            storage_key=plan.storage_key,
            filename=plan.original_filename,
            file_type=plan.file_type,
            kind=kind,
        )
        plan.storage_key = second.storage_key
        plan.original_filename = second.filename
        plan.file_type = second.file_type
        photo, other, kind, second = other, photo, second.kind, first
    return photo, other, {"sheet_kind": kind, "second_sheet": second.model_dump()}


def _dimension_sheet(
    photo: CorrectedPhoto, other: CorrectedPhoto | None, sheets: dict[str, Any]
) -> DimensionSheet:
    """The sheet where the dimensions are written."""
    second = (sheets.get("second_sheet") or {}).get("kind") == "dimensions"
    if other is not None and second:
        return DimensionSheet(other.image, is_second=True)
    return DimensionSheet(photo.image, is_second=False)


def _process_image(
    orchestrator: ProcessingOrchestrator, plan: Plan, path: Path
) -> dict[str, Any]:
    """Read a plan picture with what the user marked on it, once it is marked."""
    previous = plan.processing_result or {}
    before = previous.get("metadata") or {}
    stored = previous.get("photo")
    settings = PhotoSettings.model_validate(stored) if stored else None
    storage_key = plan.storage_key
    ocr = orchestrator.ocr_engine
    photo, other, sheets = _read_sheets(
        plan, path.read_bytes(), settings.quarter_turns if settings else None, ocr
    )
    height, width = photo.image.shape[:2]
    if settings is None:
        settings = PhotoSettings(quarter_turns=photo.quarter_turns)
    elif plan.storage_key != storage_key and other is not None:
        # The marks were made on the sheet that is now the second one
        old_height, old_width = other.image.shape[:2]
        settings = settings.resized(width / old_width, height / old_height).model_copy(
            update={"quarter_turns": photo.quarter_turns}
        )

    result: dict[str, Any]
    read: dict[str, Any] = {}
    if settings.is_marked:
        read = read_photo(
            photo,
            settings,
            ocr,
            other.image if other else None,
            _dimension_sheet(photo, other, sheets),
        )
    if read.get("scale"):
        result = read
        frame = PictureFrame(result["scale"], settings.quarter_turns, width, height)
        old = _previous_frame(before)
        if old:
            keep_reviewed(result["spaces"], frame, _reviewed_spaces(plan), old)
        result["metadata"] = {
            "meters_per_pixel": frame.scale,
            "scale_source": result["scale_source"],
            "sheets_match": result["confirmed"] if other else None,
        }
    elif photo.is_photo or stored or other:
        # Without a known distance there is no way to tell the size of a room
        result = {"spaces": [], "scale": None, "metadata": {}}
    else:
        result = orchestrator.process_image(str(path))

    result["metadata"].update(
        image_width_px=width,
        image_height_px=height,
        is_photo=photo.is_photo,
        quarter_turns=settings.quarter_turns,
    )
    result["kept"] = {
        "photo": settings.model_dump(),
        **sheets,
        "dimensions": read.get("dimensions"),
        "building": read.get("building"),
    }
    return result


@celery_app.task(name="process_pdf", bind=True)  # type: ignore[untyped-decorator]
def process_pdf_task(self: Any, plan_id: str) -> dict[str, Any]:
    """Process an uploaded PDF or PNG plan file to detect spaces."""
    return asyncio.run(_process_pdf_async(plan_id))


async def _process_pdf_async(plan_id: str) -> dict[str, Any]:
    """Async implementation of the PDF/PNG processing pipeline."""
    plan_uuid = uuid.UUID(plan_id)
    temp_path: Path | None = None

    try:
        async with async_session_factory() as session:
            result = await session.execute(
                select(Plan)
                .options(selectinload(Plan.detected_spaces))
                .where(Plan.id == plan_uuid),
            )
            plan = result.scalar_one_or_none()

            if not plan:
                logger.error("Plan %s not found for PDF/PNG processing", plan_id)
                return {
                    "plan_id": plan_id,
                    "status": "failed",
                    "error": "Plan not found",
                }

            plan.processing_status = "processing"
            plan.processing_error = None
            await session.flush()

            file_data = storage.download_file(plan.storage_key)
            suffix = Path(plan.original_filename).suffix or (
                f".{plan.file_type}" if plan.file_type in IMAGE_EXTENSIONS else ".pdf"
            )
            with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
                tmp.write(file_data)
                temp_path = Path(tmp.name)

            logger.info(
                "Downloaded %s for plan %s to %s",
                plan.file_type.upper(),
                plan_id,
                temp_path,
            )

            orchestrator = ProcessingOrchestrator()
            if plan.file_type in IMAGE_EXTENSIONS:
                processing_result = _process_image(orchestrator, plan, temp_path)
            else:
                processing_result = orchestrator.process_pdf(str(temp_path))

            # Replace previous spaces so reprocessing does not duplicate rows.
            await session.execute(
                delete(DetectedSpace).where(DetectedSpace.plan_id == plan_uuid),
            )

            detected_spaces: list[DetectedSpace] = []
            for space_data in processing_result.get("spaces", []):
                space_type = space_data.get("space_type")
                if space_type == "descartado":
                    continue
                detected_spaces.append(
                    DetectedSpace(
                        id=uuid.uuid4(),
                        plan_id=plan_uuid,
                        name=space_data.get("name"),
                        space_type=space_type,
                        area_m2=space_data.get("area_m2"),
                        perimeter_m=space_data.get("perimeter_m"),
                        vertices=space_data.get("vertices") or [],
                        confidence=space_data.get("confidence"),
                        classification_method=space_data.get("classification_method"),
                        measurements=space_data.get("measurements"),
                        location=space_data.get("location"),
                        is_verified=space_data.get("is_verified", False),
                    ),
                )

            session.add_all(detected_spaces)

            metadata = dict(processing_result.get("metadata") or {})
            # Keep DB statistics aligned with persisted rows.
            metadata["total_spaces"] = len(detected_spaces)
            metadata["total_area_m2"] = round(
                sum(s.area_m2 or 0.0 for s in detected_spaces),
                4,
            )

            # What the user did on the model and on the picture outlives a new reading
            own = {
                key: value
                for key, value in (plan.processing_result or {}).items()
                if key in ("openings", "original_key")
            }
            plan.processing_status = "completed"
            plan.processing_result = own | {
                "metadata": metadata,
                "scale": processing_result.get("scale"),
                "statistics": {
                    "total_spaces": len(detected_spaces),
                    "total_area_m2": metadata["total_area_m2"],
                    "classified_spaces": metadata.get("classified_spaces"),
                    "unclassified_spaces": metadata.get("unclassified_spaces"),
                    "average_confidence": metadata.get("average_confidence"),
                },
            }
            plan.processing_result.update(processing_result.get("kept", {}))
            plan.processing_error = None
            await session.commit()

            logger.info(
                "Processed %s for plan %s: %d spaces detected",
                plan.file_type.upper(),
                plan_id,
                len(detected_spaces),
            )

            return {
                "plan_id": plan_id,
                "status": "completed",
                "spaces_detected": len(detected_spaces),
                "statistics": plan.processing_result["statistics"],
            }

    except Exception as exc:  # noqa: BLE001
        logger.exception("PDF processing failed for plan %s: %s", plan_id, exc)
        try:
            async with async_session_factory() as session:
                result = await session.execute(select(Plan).where(Plan.id == plan_uuid))
                plan = result.scalar_one_or_none()
                if plan:
                    plan.processing_status = "failed"
                    plan.processing_error = str(exc)
                    await session.commit()
        except Exception as cleanup_exc:  # noqa: BLE001
            logger.exception(
                "Failed to update plan %s status after error: %s",
                plan_id,
                cleanup_exc,
            )

        return {
            "plan_id": plan_id,
            "status": "failed",
            "error": str(exc),
        }

    finally:
        if temp_path and temp_path.exists():
            try:
                os.remove(temp_path)
            except OSError as cleanup_exc:
                logger.warning(
                    "Could not remove temporary PDF file %s: %s",
                    temp_path,
                    cleanup_exc,
                )
