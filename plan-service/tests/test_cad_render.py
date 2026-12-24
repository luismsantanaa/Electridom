"""CAD rendering: geometry with layers and sheets, drawn by the viewer in the browser."""

from __future__ import annotations

import re
import threading
from pathlib import Path
from typing import Any

import ezdxf
import pytest

from app.services.dxf import cad_render
from app.services.dxf.cad_render import render_cad, render_cad_cached


def _frame(msp: Any, x: float, y: float, title: str | None = None) -> None:
    """A 20 x 15 sheet with a room in it."""
    msp.add_lwpolyline([(x, y), (x + 20, y), (x + 20, y + 15), (x, y + 15)], close=True)
    msp.add_lwpolyline([(x + 5, y + 5), (x + 9, y + 5), (x + 9, y + 8), (x + 5, y + 8)], close=True)
    if title:
        msp.add_text(title, height=0.6).set_placement((x + 1, y + 0.5))


def _save(doc: Any, tmp_path: Path) -> Path:
    path = tmp_path / "drawing.dxf"
    doc.saveas(path)
    return path


def _numbers(d: str) -> list[int]:
    return [int(n) for n in re.findall(r"-?\d+", d)]


def _to_drawing(result: dict[str, Any], x: float, y: float) -> tuple[float, float]:
    ox, oy = result["origin"]
    return (ox + x * result["unit"], oy - y * result["unit"])


def test_every_item_has_its_layer_color_and_position(tmp_path) -> None:
    doc = ezdxf.new(units=6)
    doc.layers.add("WALLS", color=1)
    doc.layers.add("DOORS", color=3)
    msp = doc.modelspace()
    msp.add_line((2, 3), (12, 3), dxfattribs={"layer": "WALLS"})
    msp.add_line((2, 3), (2, 9), dxfattribs={"layer": "DOORS"})

    result = render_cad(_save(doc, tmp_path))

    found = {}
    for layer, color, filled, d, *box in result["items"]:
        numbers = _numbers(d)
        ends = (_to_drawing(result, *numbers[:2]), _to_drawing(result, *numbers[2:4]))
        found[result["layers"][layer]["name"]] = (result["colors"][color], filled, ends)
        assert box == [
            min(numbers[0::2]), min(numbers[1::2]), max(numbers[0::2]), max(numbers[1::2])
        ]  # fmt: skip
    color, filled, ends = found["WALLS"]
    assert (color, filled) == ("#ff0000", 0)
    assert ends[0] == pytest.approx((2, 3), abs=1e-4)
    assert ends[1] == pytest.approx((12, 3), abs=1e-4)
    assert found["DOORS"][0] == "#00ff00"
    assert found["DOORS"][2][1] == pytest.approx((2, 9), abs=1e-4)


def test_hidden_layers_are_sent_so_the_viewer_can_show_them(tmp_path) -> None:
    doc = ezdxf.new(units=6)
    for name in ("ON", "OFF", "FROZEN", "UNUSED"):
        doc.layers.add(name)
    doc.layers.get("OFF").off()
    doc.layers.get("FROZEN").freeze()
    for i, name in enumerate(("ON", "OFF", "FROZEN")):
        doc.modelspace().add_line((0, i), (10, i), dxfattribs={"layer": name})

    result = render_cad(_save(doc, tmp_path))

    # Layers without geometry are left out: hiding them would do nothing.
    assert {layer["name"]: layer["visible"] for layer in result["layers"]} == {
        "ON": True,
        "OFF": False,
        "FROZEN": False,
    }
    assert len(result["items"]) == 3


def test_black_lines_are_drawn_white_on_the_black_background(tmp_path) -> None:
    doc = ezdxf.new(units=6)
    doc.modelspace().add_line((0, 0), (10, 0), dxfattribs={"true_color": 0x050505})

    assert render_cad(_save(doc, tmp_path))["colors"] == ["#ffffff"]


def test_each_sheet_is_a_view_with_its_title(tmp_path) -> None:
    doc = ezdxf.new(units=6)
    msp = doc.modelspace()
    _frame(msp, 0, 20, "PL. ARQUITECTONICA  NIVEL 1")
    _frame(msp, 24, 20, "PL. ARQUITECTONICA NIVEL 2")
    _frame(msp, 0, 0)
    _frame(msp, 24, 0, "PL. ARQUITECTONICA NIVEL 1")
    msp.add_text("cocina", height=0.3).set_placement((650, 1490))  # stray label

    result = render_cad(_save(doc, tmp_path))

    assert [sheet["name"] for sheet in result["sheets"]] == [
        "PL. ARQUITECTONICA NIVEL 1",
        "PL. ARQUITECTONICA NIVEL 2",
        "Hoja 3",
        "PL. ARQUITECTONICA NIVEL 1 (2)",
    ]
    x0, y0, x1, y1 = result["sheets"][1]["box"]
    left_top, right_bottom = _to_drawing(result, x0, y0), _to_drawing(result, x1, y1)
    assert left_top == pytest.approx((24, 35), abs=0.01)
    assert right_bottom == pytest.approx((44, 20), abs=0.01)
    # The whole drawing does not reach the stray label.
    x0, y0, x1, y1 = result["box"]
    assert _to_drawing(result, x1, y0) == pytest.approx((44, 35), abs=0.01)


def test_two_requests_at_once_render_once(tmp_path, monkeypatch) -> None:
    """The browser may ask twice; both used to write the same cache file."""
    monkeypatch.setattr(cad_render, "CACHE_DIR", tmp_path / "cache")
    doc = ezdxf.new(units=6)
    doc.modelspace().add_line((0, 0), (10, 0))
    content = _save(doc, tmp_path).read_bytes()
    calls: list[Path] = []
    real = cad_render.render_cad

    def counting(path: Path) -> dict[str, Any]:
        calls.append(path)
        return real(path)

    monkeypatch.setattr(cad_render, "render_cad", counting)
    results: list[dict[str, Any]] = []
    threads = [
        threading.Thread(target=lambda: results.append(render_cad_cached(content, ".dxf")))
        for _ in range(4)
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()

    assert len(calls) == 1
    assert len(results) == 4
    assert all(result == results[0] for result in results)
