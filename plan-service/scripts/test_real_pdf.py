"""End-to-end test of the PDF pipeline on a real plan file.

Usage: python scripts/test_real_pdf.py <path.pdf>
"""

from __future__ import annotations

import sys

sys.path.insert(0, ".")

from app.services.processing.orchestrator import ProcessingOrchestrator  # noqa: E402


def main(path: str) -> None:
    result = ProcessingOrchestrator().process_pdf(path)
    meta = result["metadata"]
    print(
        f"scale={result['scale']:.6f} spaces={meta['total_spaces']} "
        f"total_area={meta['total_area_m2']:.1f} m2 avg_conf={meta['average_confidence']}"
    )
    for space in sorted(result["spaces"], key=lambda s: -s["area_m2"])[:40]:
        print(
            f"  {space['name'][:28]:28s} type={space['space_type']:12s} "
            f"area={space['area_m2']:7.2f} m2  ({space['classification_method']})"
        )


if __name__ == "__main__":
    main(sys.argv[1])
