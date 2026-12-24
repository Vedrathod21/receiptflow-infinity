"""Integration / demo tests."""

from pathlib import Path

from src.engine import run_demo


def test_run_demo(tmp_path: Path):
    summary = run_demo(output_dir=tmp_path)
    assert summary["receipts_processed"] == 6
    assert summary["matched_high"] >= 4
    assert summary["unmatched"] >= 1
    assert (tmp_path / "normalized_receipts.json").exists()
    assert (tmp_path / "reconciliation_report.json").exists()
    assert (tmp_path / "demo_summary.json").exists()
    assert "Cloud Dynasty" in summary["brand"]

    # Spot-check one high match
    olive = next(r for r in summary["per_receipt"] if "olive" in (r["file"] or "").lower())
    assert olive["status"] in ("matched", "partial")
    assert olive["score"] >= 0.6