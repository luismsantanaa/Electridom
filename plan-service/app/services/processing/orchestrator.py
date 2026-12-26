"""Processing orchestrator — routes PDF/DXF/PNG plans to the correct pipeline."""

from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Any, cast

from app.services.detection.yolov8_detector import YOLOv8Detector
from app.services.dxf.classifier import SpaceClassifier
from app.services.dxf.room_reading import read_rooms
from app.services.dxf.space_detection import DxfSpaceInput, collect_dxf_space_input
from app.services.geometry.measurement import SpaceMeasurement
from app.services.pdf.mixed_parser import PdfMixedParser
from app.services.pdf.ocr_engine import OcrEngine
from app.services.pdf.raster_parser import PdfRasterParser
from app.services.pdf.scale_estimator import POINTS_TO_METERS, PdfScaleEstimator
from app.services.pdf.type_detector import PdfType, PdfTypeDetector
from app.services.pdf.vector_parser import PdfVectorParser, page_x_offset

logger = logging.getLogger(__name__)


class ProcessingOrchestrator:
    """Routes plans to the correct processing pipeline and returns results."""

    def __init__(self) -> None:
        self.type_detector = PdfTypeDetector()
        self.ocr_engine = OcrEngine()

        # Optional YOLOv8 detector — gracefully disabled if model/deps missing
        from app.core.config import settings

        self.yolov8_detector = YOLOv8Detector(
            model_path=settings.yolov8_model_path if settings.yolov8_enabled else None,
            confidence_threshold=settings.yolov8_confidence_threshold,
            device=settings.yolov8_device,
        )
        if self.yolov8_detector.is_available:
            logger.info("YOLOv8 detector enabled — ML-based space detection active")
        else:
            logger.info(
                "YOLOv8 detector disabled — using heuristic-based detection only"
            )

    def process_pdf(self, file_path: str, scale: float = 1.0) -> dict[str, Any]:
        """Process a PDF file and return detected spaces.

        Args:
            file_path: Path to the PDF file on disk.
            scale: Scale factor to convert drawing units to meters.

        Returns:
            Unified result dictionary with spaces and metadata.
        """
        path = Path(file_path)
        if not path.exists():
            raise FileNotFoundError(f"PDF file not found: {file_path}")

        pdf_type = self.type_detector.detect(file_path)
        logger.info("Detected PDF type for %s: %s", path.name, pdf_type.value)

        # Calibrate real-world scale from dimension annotations (cotas) unless
        # the caller provided an explicit scale.
        effective_scale = scale
        if scale == 1.0:
            estimated = PdfScaleEstimator().estimate(file_path)
            if estimated:
                effective_scale = estimated

        vector_parser = PdfVectorParser(scale=effective_scale)
        # The raster parser converts pixels with (0.0254 / dpi) * scale, which
        # assumes a 1:1 print. Feed it the ratio that lands on the same
        # meters-per-point calibration as the vector parser.
        raster_scale = (
            effective_scale / POINTS_TO_METERS if effective_scale != scale else scale
        )
        raster_parser = PdfRasterParser(scale=raster_scale, dpi=300)
        mixed_parser = PdfMixedParser(vector_parser, raster_parser)

        if pdf_type == PdfType.VECTORIAL:
            polygons = vector_parser.parse(file_path)
        elif pdf_type == PdfType.RASTER:
            polygons = raster_parser.parse(file_path)
        else:
            polygons = mixed_parser.parse(file_path)

        result = self._measure_and_classify(polygons, file_path, effective_scale)

        # YOLOv8 enrichment: if available, add ML detections to metadata
        if self.yolov8_detector.is_available:
            yolo_image_path: str | None = None
            try:
                yolo_image_path = self._render_pdf_page_as_image(file_path)
                if yolo_image_path:
                    yolov8_result = self.yolov8_detector.detect(yolo_image_path)
                    if yolov8_result:
                        result["metadata"]["yolov8_detections"] = (
                            yolov8_result.to_dict()
                        )
                        logger.info(
                            "YOLOv8 detected %d spaces in %s",
                            len(yolov8_result.spaces),
                            path.name,
                        )
            except Exception as e:
                logger.warning("YOLOv8 enrichment failed: %s", e)
            finally:
                # Clean up the temporary PNG rendered for YOLOv8 enrichment.
                if yolo_image_path and os.path.exists(yolo_image_path):
                    try:
                        os.unlink(yolo_image_path)
                    except OSError:
                        logger.debug(
                            "Failed to clean up YOLOv8 temp image: %s",
                            yolo_image_path,
                        )

        return result

    def process_image(self, file_path: str, scale: float = 1.0) -> dict[str, Any]:
        """Process a plan image (PNG) and return detected spaces.

        Uses the OpenCV raster pipeline on the native image pixels, then
        adds the YOLOv8 detections when that detector is available.

        Args:
            file_path: Path to the image file on disk.
            scale: Scale factor applied on top of the assumed pixel DPI.

        Returns:
            Unified result dictionary with spaces and metadata.
        """
        path = Path(file_path)
        if not path.exists():
            raise FileNotFoundError(f"Image file not found: {file_path}")

        # Screen/export PNGs rarely embed print DPI; scale is recovered from
        # room sizes inside parse_image (connected-component segmentation).
        dpi = 150
        raster_parser = PdfRasterParser(scale=scale, dpi=dpi)
        polygons = raster_parser.parse_image(file_path)
        meters_per_pixel = raster_parser.last_meters_per_pixel
        texts = self._extract_image_ocr_texts(
            file_path,
            meters_per_pixel=meters_per_pixel,
            scale=scale,
        )
        result = self._measure_and_classify_image(polygons, scale, texts)
        result["metadata"]["meters_per_pixel"] = round(meters_per_pixel, 8)
        try:
            image = PdfRasterParser._load_image(file_path)
            result["metadata"]["image_width_px"] = int(image.shape[1])
            result["metadata"]["image_height_px"] = int(image.shape[0])
        except Exception:  # noqa: BLE001
            pass

        if self.yolov8_detector.is_available:
            try:
                yolov8_result = self.yolov8_detector.detect(file_path)
                if yolov8_result:
                    result["metadata"]["yolov8_detections"] = yolov8_result.to_dict()
                    logger.info(
                        "YOLOv8 detected %d spaces in image %s",
                        len(yolov8_result.spaces),
                        path.name,
                    )
            except Exception as e:
                logger.warning("YOLOv8 enrichment failed for image: %s", e)

        return result

    def process_dxf(self, file_path: str, scale: float = 1.0) -> dict[str, Any]:
        """Process a DXF file and return detected spaces.

        Args:
            file_path: Path to the DXF file on disk.
            scale: Optional scale override; when omitted, scale is auto-detected.

        Returns:
            Unified result dictionary with spaces and metadata.
        """
        path = Path(file_path)
        if not path.exists():
            raise FileNotFoundError(f"DXF file not found: {file_path}")

        space_input = collect_dxf_space_input(str(path), scale)
        # YOLOv8 enrichment is PDF-only: DXF vector data is classified directly.

        return self._read_dxf_rooms(space_input)

    def _measure_and_classify(
        self,
        polygons: list[Any],
        file_path: str,
        scale: float,
    ) -> dict[str, Any]:
        """Measure and classify PDF polygons, returning a unified result."""
        measurer = SpaceMeasurement()
        classifier = SpaceClassifier()
        texts = self._extract_pdf_texts(file_path)

        spaces: list[dict[str, Any]] = []
        for polygon in polygons:
            # Polygons are already scaled to meters by the builder; scaling
            # again here would square the factor.
            dimensions = measurer.calculate(polygon, scale=1.0)
            classification = classifier.classify(polygon, texts, scale=scale)
            if classification["space_type"] == "descartado":
                continue
            spaces.append(
                {
                    "name": str(classification["suggested_name"]),
                    "space_type": str(classification["space_type"]),
                    "area_m2": round(dimensions.area_m2, 4),
                    "perimeter_m": round(dimensions.perimeter_m, 4),
                    "width_m": round(dimensions.width_m, 4),
                    "length_m": round(dimensions.length_m, 4),
                    "vertices": [
                        {"x": round(x, 6), "y": round(y, 6)} for x, y in dimensions.vertices
                    ],
                    "confidence": round(float(cast("Any", classification["confidence"])), 4),
                    "classification_method": str(classification["method"]),
                },
            )

        return self._build_result("pdf", spaces, scale)

    def _measure_and_classify_image(
        self,
        polygons: list[Any],
        scale: float,
        texts: list[Any] | None = None,
    ) -> dict[str, Any]:
        """Measure and classify image polygons using OCR labels when available."""
        measurer = SpaceMeasurement()
        classifier = SpaceClassifier()
        label_texts = texts or []

        spaces: list[dict[str, Any]] = []
        for polygon in polygons:
            dimensions = measurer.calculate(polygon, scale=1.0)
            # OCR / polygon coords are already in meters — do not re-scale.
            classification = classifier.classify(polygon, label_texts, scale=1.0)
            if classification["space_type"] == "descartado":
                continue
            spaces.append(
                {
                    "name": str(classification["suggested_name"]),
                    "space_type": str(classification["space_type"]),
                    "area_m2": round(dimensions.area_m2, 4),
                    "perimeter_m": round(dimensions.perimeter_m, 4),
                    "width_m": round(dimensions.width_m, 4),
                    "length_m": round(dimensions.length_m, 4),
                    "vertices": [
                        {"x": round(x, 6), "y": round(y, 6)} for x, y in dimensions.vertices
                    ],
                    "confidence": round(float(cast("Any", classification["confidence"])), 4),
                    "classification_method": str(classification["method"]),
                },
            )

        return self._build_result("png", spaces, scale)

    def _extract_image_ocr_texts(
        self,
        file_path: str,
        meters_per_pixel: float,
        scale: float = 1.0,
    ) -> list[Any]:
        """Run OCR on a plan image and return TextEntity positions in meters."""
        if not self.ocr_engine.is_available:
            logger.info("OCR unavailable; image labels will use shape heuristics")
            return []

        try:
            image = PdfRasterParser._load_image(file_path)
        except Exception as exc:  # noqa: BLE001
            logger.warning("Could not load image for OCR: %s", exc)
            return []

        words = self.ocr_engine.extract_words(image)
        if not words:
            return []

        from app.services.dxf.parser import TextEntity

        factor = meters_per_pixel * scale
        texts = [
            TextEntity(
                content=word.text,
                position=(word.cx * factor, word.cy * factor),
                text_type="OCR",
            )
            for word in words
        ]
        logger.info(
            "OCR produced %d text entities for %s (mpp=%.6f)",
            len(texts),
            Path(file_path).name,
            meters_per_pixel,
        )
        return texts

    def _read_dxf_rooms(self, space_input: DxfSpaceInput) -> dict[str, Any]:
        """Name and measure the rooms of a DXF, returning a unified result."""
        measurer = SpaceMeasurement()
        spaces: list[dict[str, Any]] = []
        for room in read_rooms(space_input):
            dimensions = measurer.calculate(room.polygon, scale=1.0)
            spaces.append(
                {
                    "name": room.name,
                    "space_type": room.space_type,
                    "area_m2": round(dimensions.area_m2, 4),
                    "perimeter_m": round(dimensions.perimeter_m, 4),
                    "width_m": round(room.measure.width.value, 4),
                    "length_m": round(room.measure.length.value, 4),
                    "vertices": [
                        {"x": round(x, 6), "y": round(y, 6)} for x, y in dimensions.vertices
                    ],
                    "confidence": round(room.confidence, 4),
                    "classification_method": room.method,
                    "measurements": room.measure.as_dict(),
                },
            )

        result = self._build_result("dxf", spaces, space_input.scale)
        metadata = space_input.entities.metadata
        result["metadata"].update(
            {
                "dxf_version": metadata.dxf_version,
                "units": metadata.units,
                "extents_min": metadata.extents_min,
                "extents_max": metadata.extents_max,
            },
        )
        return result

    @staticmethod
    def _build_result(
        file_type: str,
        spaces: list[dict[str, Any]],
        scale: float,
    ) -> dict[str, Any]:
        """Build a unified result dictionary."""
        total_area = sum(space["area_m2"] for space in spaces)
        classified = sum(
            1 for space in spaces if space["space_type"] and space["space_type"] != "otro"
        )
        confidences = [space["confidence"] for space in spaces]
        average_confidence = sum(confidences) / len(confidences) if confidences else 0.0

        return {
            "file_type": file_type,
            "scale": scale,
            "spaces": spaces,
            "metadata": {
                "total_spaces": len(spaces),
                "total_area_m2": round(total_area, 4),
                "classified_spaces": classified,
                "unclassified_spaces": len(spaces) - classified,
                "average_confidence": round(average_confidence, 4),
            },
        }

    def _extract_pdf_texts(self, file_path: str) -> list[Any]:
        """Extract text entities from a PDF for classification."""
        try:
            import pymupdf
        except ImportError:  # pragma: no cover - fallback import
            import fitz as pymupdf

        from app.services.dxf.parser import TextEntity

        texts: list[TextEntity] = []
        doc = pymupdf.open(file_path)
        try:
            for page_index, page in enumerate(doc):
                # Keep text positions consistent with the page layout used by
                # the vector parser (pages laid out side by side).
                x_offset = page_x_offset(page_index, float(page.rect.width))
                for block in page.get_text("blocks"):
                    if len(block) < 5:
                        continue
                    content = block[4]
                    if not isinstance(content, str) or not content.strip():
                        continue
                    texts.append(
                        TextEntity(
                            content=content.strip(),
                            position=(
                                float((block[0] + block[2]) / 2.0) + x_offset,
                                float((block[1] + block[3]) / 2.0),
                            ),
                            text_type="PDF_TEXT",
                        ),
                    )
        finally:
            doc.close()

        return texts

    @staticmethod
    def _render_pdf_page_as_image(file_path: str) -> str | None:
        """Render the first page of a PDF as a PNG image for Vision API.

        Returns the path to the temporary image file, or None on failure.
        """
        try:
            import tempfile

            import pymupdf
        except ImportError:
            return None

        try:
            doc = pymupdf.open(file_path)
            page = doc[0]
            pix = page.get_pixmap(dpi=150)

            tmp = tempfile.NamedTemporaryFile(suffix=".png", delete=False)
            pix.save(tmp.name)
            doc.close()
            return tmp.name
        except Exception:
            return None
