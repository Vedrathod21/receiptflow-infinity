"""
ReceiptFlow Reconcile — orchestration engine.
Cloud Dynasty product.
"""

from __future__ import annotations

import json
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any, Optional

from .matcher import reconcile
from .models import (
    Expense,
    MatchConfidence,
    Money,
    NormalizedReceipt,
    Project,
    ReconciliationReport,
)
from .normalizer import batch_normalize, normalize_receipt


def load_demo_expenses() -> list[Expense]:
    today = date.today()
    return [
        Expense(
            id="exp-001",
            project_id="prj-alpha",
            description="Client lunch – downtown",
            amount=Money(amount=Decimal("48.75")),
            expense_date=today - timedelta(days=2),
            merchant_hint="Olive Garden",
            category="Meals",
        ),
        Expense(
            id="exp-002",
            project_id="prj-alpha",
            description="Uber to airport",
            amount=Money(amount=Decimal("32.40")),
            expense_date=today - timedelta(days=5),
            merchant_hint="Uber",
            category="Travel",
        ),
        Expense(
            id="exp-003",
            project_id="prj-beta",
            description="Office supplies",
            amount=Money(amount=Decimal("112.99")),
            expense_date=today - timedelta(days=1),
            merchant_hint="Staples",
            category="Supplies",
        ),
        Expense(
            id="exp-004",
            project_id="prj-beta",
            description="Coffee meeting",
            amount=Money(amount=Decimal("14.50")),
            expense_date=today - timedelta(days=3),
            merchant_hint="Starbucks",
            category="Meals",
        ),
        Expense(
            id="exp-005",
            project_id="prj-gamma",
            description="Cloud hosting invoice",
            amount=Money(amount=Decimal("249.00")),
            expense_date=today - timedelta(days=7),
            merchant_hint="Amazon Web Services",
            category="Software",
        ),
    ]


def load_demo_projects() -> list[Project]:
    return [
        Project(id="prj-alpha", name="Alpha Consulting Engagement", code="ALPHA"),
        Project(id="prj-beta", name="Beta Internal Ops", code="BETA"),
        Project(id="prj-gamma", name="Gamma Platform", code="GAMMA"),
    ]


def load_demo_receipt_texts() -> list[tuple[str, str]]:
    """(label, raw_text) pairs simulating different capture channels."""
    today = date.today()
    d1 = (today - timedelta(days=2)).strftime("%m/%d/%Y")
    d2 = (today - timedelta(days=5)).strftime("%Y-%m-%d")
    d3 = (today - timedelta(days=1)).strftime("%b %d, %Y")
    d4 = (today - timedelta(days=3)).strftime("%m/%d/%y")
    d5 = (today - timedelta(days=7)).strftime("%d/%m/%Y")

    return [
        (
            "mobile_photo_olive.txt",
            f"""OLIVE GARDEN
123 Main Street
Thank you for dining with us!

{d1}
Server: Maria

Subtotal          $42.50
Tax                $6.25
TOTAL             $48.75

Visa ****1234
""",
        ),
        (
            "scan_uber.txt",
            f"""Uber
Trip receipt

{d2}
From: 100 Market St
To: SFO Terminal 2

Fare               $28.90
Taxes & Fees        $3.50
Total              $32.40

Paid with Visa
""",
        ),
        (
            "pdf_staples.txt",
            f"""STAPLES
Store #4821

Date: {d3}

Item                  Qty    Price
Printer Paper 5pk      2    $24.99
USB-C Hub              1    $49.99
Desk Organizer         1    $13.02

Subtotal                    $112.99
Tax                           $0.00
TOTAL                       $112.99
""",
        ),
        (
            "photo_starbucks.txt",
            f"""Starbucks Coffee
#{'4829'}

{d4}
Grande Latte          $5.75
Croissant             $3.95
Bottled Water         $2.45
Tax                   $2.35
TOTAL                $14.50

Thank you!
""",
        ),
        (
            "email_aws.txt",
            f"""Amazon Web Services, Inc.
Invoice

Invoice Date: {d5}
Account: 1234-5678-9012

Service Period Charges
EC2 Compute               $180.00
S3 Storage                 $45.00
Data Transfer              $24.00

Total Amount Due         $249.00 USD
""",
        ),
        (
            "noise_unmatched.txt",
            f"""RANDOM HARDWARE STORE
{today.strftime('%m/%d/%Y')}
Screwdriver set
TOTAL $19.99
Cash
""",
        ),
    ]


def run_demo(output_dir: Optional[Path] = None) -> dict[str, Any]:
    """
    End-to-end demo: normalize simulated multi-channel receipts,
    match against expenses/projects, produce report.
    """
    output_dir = Path(output_dir or Path(__file__).resolve().parent.parent / "demo")
    output_dir.mkdir(parents=True, exist_ok=True)

    # Write sample receipt text files
    samples_dir = output_dir / "sample_receipts"
    samples_dir.mkdir(exist_ok=True)
    paths = []
    for name, text in load_demo_receipt_texts():
        p = samples_dir / name
        p.write_text(text, encoding="utf-8")
        paths.append(p)

    # Normalize
    receipts = batch_normalize(paths)

    # Load targets
    expenses = load_demo_expenses()
    projects = load_demo_projects()

    # Reconcile
    report = reconcile(receipts, expenses, projects, min_score=0.40)

    # Persist artifacts
    receipts_out = [r.model_dump(mode="json") for r in receipts]
    (output_dir / "normalized_receipts.json").write_text(
        json.dumps(receipts_out, indent=2, default=str), encoding="utf-8"
    )
    (output_dir / "reconciliation_report.json").write_text(
        report.model_dump_json(indent=2), encoding="utf-8"
    )

    summary = {
        "brand": "Cloud Dynasty · ReceiptFlow Reconcile",
        "receipts_processed": report.receipts_processed,
        "matched_high": report.high_confidence,
        "partial": report.partial,
        "unmatched": report.unmatched,
        "run_id": report.run_id,
        "artifacts": {
            "normalized_receipts": str(output_dir / "normalized_receipts.json"),
            "report": str(output_dir / "reconciliation_report.json"),
            "samples": str(samples_dir),
        },
        "per_receipt": [
            {
                "file": r.original_filename,
                "merchant": r.merchant,
                "total": str(r.total.amount) if r.total else None,
                "date": str(r.transaction_date) if r.transaction_date else None,
                "status": r.status.value,
                "score": r.match_score,
                "confidence": r.match_confidence.value,
                "matched_expense": r.matched_expense_id,
                "reasons": r.match_reasons,
            }
            for r in receipts
        ],
    }
    (output_dir / "demo_summary.json").write_text(
        json.dumps(summary, indent=2), encoding="utf-8"
    )
    return summary


def process_file(path: str | Path, expenses: list[Expense], projects: list[Project] | None = None) -> NormalizedReceipt:
    """Normalize a single file and attempt match."""
    rec = normalize_receipt(path)
    report = reconcile([rec], expenses, projects or [])
    return rec


if __name__ == "__main__":
    import pprint
    result = run_demo()
    pprint.pprint(result)