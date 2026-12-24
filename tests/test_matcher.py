"""Unit tests for matching engine."""

from datetime import date, timedelta
from decimal import Decimal

from src.matcher import (
    amount_score,
    compute_match_score,
    confidence_from_score,
    date_score,
    match_receipt_to_expenses,
    merchant_score,
    reconcile,
)
from src.models import (
    Expense,
    MatchConfidence,
    Money,
    NormalizedReceipt,
    Project,
    ReceiptStatus,
)


def _expense(amount: str, days_ago: int, merchant: str, pid: str = "p1") -> Expense:
    return Expense(
        id=f"e-{merchant[:4]}",
        project_id=pid,
        description=f"Test {merchant}",
        amount=Money(amount=Decimal(amount)),
        expense_date=date.today() - timedelta(days=days_ago),
        merchant_hint=merchant,
    )


def _receipt(amount: str, days_ago: int, merchant: str) -> NormalizedReceipt:
    return NormalizedReceipt(
        merchant=merchant,
        merchant_normalized=merchant.lower(),
        transaction_date=date.today() - timedelta(days=days_ago),
        total=Money(amount=Decimal(amount)),
        status=ReceiptStatus.NORMALIZED,
    )


def test_amount_score_exact():
    assert amount_score(Decimal("10.00"), Decimal("10.00")) == 1.0


def test_amount_score_tolerance():
    s = amount_score(Decimal("10.03"), Decimal("10.00"))
    assert s >= 0.9


def test_date_score_same_day():
    d = date.today()
    assert date_score(d, d) == 1.0


def test_merchant_score_fuzzy():
    s = merchant_score("Starbucks Coffee #99", "Starbucks")
    assert s >= 0.85


def test_high_confidence_match():
    rec = _receipt("48.75", 2, "Olive Garden")
    exp = _expense("48.75", 2, "Olive Garden")
    result = match_receipt_to_expenses(rec, [exp])
    assert result.confidence == MatchConfidence.HIGH
    assert result.expense_id == exp.id
    assert result.suggested_action == "auto_accept"


def test_unmatched_low_score():
    rec = _receipt("19.99", 0, "Random Store")
    exp = _expense("249.00", 7, "Amazon Web Services")
    result = match_receipt_to_expenses(rec, [exp])
    assert result.confidence in (MatchConfidence.NONE, MatchConfidence.LOW)
    assert result.expense_id is None or result.score < 0.5


def test_reconcile_batch():
    receipts = [
        _receipt("48.75", 2, "Olive Garden"),
        _receipt("14.50", 3, "Starbucks"),
        _receipt("9.99", 0, "Unknown Shop"),
    ]
    expenses = [
        _expense("48.75", 2, "Olive Garden"),
        _expense("14.50", 3, "Starbucks"),
    ]
    projects = [Project(id="p1", name="Alpha", code="ALPHA")]
    report = reconcile(receipts, expenses, projects)
    assert report.receipts_processed == 3
    assert report.high_confidence >= 2
    assert report.unmatched >= 1
    assert "Cloud Dynasty" in report.brand


def test_confidence_bands():
    assert confidence_from_score(0.90) == MatchConfidence.HIGH
    assert confidence_from_score(0.70) == MatchConfidence.MEDIUM
    assert confidence_from_score(0.50) == MatchConfidence.LOW
    assert confidence_from_score(0.20) == MatchConfidence.NONE