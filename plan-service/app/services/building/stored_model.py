"""The 3D model of a drawing takes minutes to build, so it is kept next to its file."""

from __future__ import annotations

import gzip
import hashlib
import json
import logging
import tempfile
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from app.core.storage import StorageService
from app.services.dxf.model_3d import build_model
from app.services.dxf.parser import DxfParser

logger = logging.getLogger(__name__)

# Another number whenever the same drawing may give another model.
MODEL_VERSION = 2
# Types that change the walls or the stairs; any other type only changes a color.
_SHAPING_TYPES = ("garaje", "garage", "escalera", "bano", "baño", "bathroom")

Space = dict[str, Any]


def _key(plan_id: str) -> str:
    return f"plans/{plan_id}/model3d.json.gz"


def fingerprint(spaces: Sequence[Space]) -> str:
    """What the geometry depends on. Renaming a space must not build it again."""
    shape = sorted(
        json.dumps(
            [
                s["space_type"] if s["space_type"] in _SHAPING_TYPES else None,
                [[round(float(v["x"]), 4), round(float(v["y"]), 4)] for v in s["vertices"]],
            ]
        )
        for s in spaces
    )
    return hashlib.sha256(json.dumps([MODEL_VERSION, shape]).encode()).hexdigest()


def store(storage: StorageService, plan_id: str, spaces: Sequence[Space], model: Any) -> None:
    data = gzip.compress(json.dumps({"of": fingerprint(spaces), "model": model}).encode())
    storage.upload_file(_key(plan_id), data, "application/gzip")


def load(storage: StorageService, plan_id: str, spaces: Sequence[Space]) -> dict[str, Any] | None:
    """The stored model, with the current names, or None when it is of other spaces."""
    try:
        stored = json.loads(gzip.decompress(storage.download_file(_key(plan_id))))
    except Exception:  # noqa: BLE001  any problem only means building it again
        return None
    if stored.get("of") != fingerprint(spaces) or not stored["model"]["levels"]:
        return None
    model: dict[str, Any] = stored["model"]
    _rename(model, spaces)
    return model


def _rename(model: dict[str, Any], spaces: Sequence[Space]) -> None:
    def shape(points: Sequence[Sequence[float]]) -> tuple[tuple[float, float], ...]:
        """Outline from its lowest corner: the model moves each sheet to its own origin."""
        x0, y0 = min(p[0] for p in points), min(p[1] for p in points)
        return tuple((round(p[0] - x0, 1), round(p[1] - y0, 1)) for p in points)

    current: dict[Any, list[Space]] = {}
    for space in spaces:
        points = [(float(v["x"]), float(v["y"])) for v in space["vertices"]]
        current.setdefault(shape(points), []).append(space)
    for level in model["levels"]:
        for room in level["spaces"]:
            same = current.get(shape(room["points"]))
            # Two rooms with the same shape cannot be told apart: they keep their names
            if same and len(same) == 1:
                room["name"] = str(same[0]["name"] or same[0]["space_type"] or "Espacio")
                room["space_type"] = str(same[0]["space_type"] or "otro")


def build(file_data: bytes, suffix: str, spaces: Sequence[Space]) -> dict[str, Any]:
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
        tmp.write(file_data)
        path = Path(tmp.name)
    try:
        return build_model(DxfParser().parse(str(path), expand_blocks=True), list(spaces))
    finally:
        path.unlink(missing_ok=True)


def model_of(
    storage: StorageService,
    plan_id: str,
    storage_key: str,
    file_type: str,
    spaces: Sequence[Space],
) -> dict[str, Any]:
    """The model of a drawing, built only when there is no stored one."""
    model = load(storage, plan_id, spaces)
    if model is None:
        model = build(storage.download_file(storage_key), f".{file_type}", spaces)
        try:
            store(storage, plan_id, spaces, model)
        except Exception:  # noqa: BLE001
            logger.warning("Could not store the 3D model of plan %s", plan_id)
    return model
