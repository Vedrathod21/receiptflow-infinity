"""
Automatic matching of normalized receipts to expenses and projects.
Uses multi-signal scoring: amount, date proximity, merchant similarity, project hints.
"""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal
from typing import Optional

from rapidfuzz import fuzz

from .models import (
    Expense,
    MatchConfidence,
    MatchResult,
    NormalizedReceipt,
    Project,
    ReceiptStatus,
    ReconciliationReport,
)


def amount_score(receipt_amount: Optional[Decimal], expense_amount: Decimal, tolerance: Decimal = Decimal("0.05")) -> float:
    if receipt_amount is None:
        return 0.0
    if expense_amount == 0:
        return 0.0
    diff = abs(receipt_amount - expense_amount)
    if diff <= tolerance:
        return 1.0
    # Soft decay
    ratio = float(diff / expense_amount)
    if ratio > 0.25:
        return 0.0
    return max(0.0, 1.0 - ratio * 4)


def date_score(receipt_date: Optional[date], expense_date: date, window_days: int = 7) -> float:
    if receipt_date is None:
        return 0.3  # neutral when missing
    delta = abs((receipt_date - expense_date).days)
    if delta == 0:
        return 1.0
    if delta <= 1:
        return 0.9
    if delta <= 3:
        return 0.75
    if delta <= window_days:
        return 0.55
    if delta <= 14:
        return 0.25
    return 0.0


def merchant_score(receipt_merchant: Optional[str], expense_hint: Optional[str]) -> float:
    if not receipt_merchant or not expense_hint:
        return 0.2
    a = receipt_merchant.lower().strip()
    b = expense_hint.lower().strip()
    if a == b:
        return 1.0
    # Token set ratio is robust for "Starbucks Coffee #1234" vs "Starbucks"
    score = fuzz.token_set_ratio(a, b) / 100.0
    partial = fuzz.partial_ratio(a, b) / 100.0
    return max(score, partial * 0.95)


def project_affinity(receipt: NormalizedReceipt, project: Optional[Project], expense: Expense) -> float:
    """Light boost when expense already belongs to a project and receipt tags align."""
    if not project:
        return 0.0
    score = 0.1
    if expense.project_id == project.id:
        score += 0.2
    # Keyword overlap from project name / code
    hay = (receipt.merchant or "") + " " + (receipt.raw_text or "")[:400]
    hay = hay.lower()
    for token in (project.name or "").lower().split() + [(project.code or "").lower()]:
        if token and len(token) > 2 and token in hay:
            score += 0.15
    return min(score, 0.4)


def compute_match_score(
    receipt: NormalizedReceipt,
    expense: Expense,
    project: Optional[Project] = None,
    weights: Optional[dict[str, float]] = None,
) -> tuple[float, list[str]]:
    w = weights or {"amount": 0.45, "date": 0.25, "merchant": 0.25, "project": 0.05}
    reasons: list[str] = []

    amt = amount_score(receipt.total.amount if receipt.total else None, expense.amount.amount)
    dt = date_score(receipt.transaction_date, expense.expense_date)
    mer = merchant_score(receipt.merchant_normalized or receipt.merchant, expense.merchant_hint)
    proj = project_affinity(receipt, project, expense)

    if amt >= 0.9:
        reasons.append(f"amount exact/near (${expense.amount.amount})")
    elif amt >= 0.6:
        reasons.append("amount within tolerance")
    if dt >= 0.9:
        reasons.append("same or adjacent date")
    elif dt >= 0.55:
        reasons.append("date within window")
    if mer >= 0.8:
        reasons.append(f"merchant match ({expense.merchant_hint})")
    elif mer >= 0.55:
        reasons.append("merchant partial similarity")
    if proj > 0.15:
        reasons.append("project affinity")

    total = (
        w["amount"] * amt
        + w["date"] * dt
        + w["merchant"] * mer
        + w["project"] * proj
    )
    return min(1.0, total), reasons


def confidence_from_score(score: float) -> MatchConfidence:
    if score >= 0.85:
        return MatchConfidence.HIGH
    if score >= 0.60:
        return MatchConfidence.MEDIUM
    if score >= 0.40:
        return MatchConfidence.LOW
    return MatchConfidence.NONE


def match_receipt_to_expenses(
    receipt: NormalizedReceipt,
    expenses: list[Expense],
    projects: Optional[dict[str, Project]] = None,
    min_score: float = 0.40,
) -> MatchResult:
    """Find best expense match for a single receipt."""
    projects = projects or {}
    best: Optional[MatchResult] = None
    best_score = -1.0

    for exp in expenses:
        if exp.status not in ("open", "pending", "submitted"):
            continue
        proj = projects.get(exp.project_id) if exp.project_id else None
        score, reasons = compute_match_score(receipt, exp, proj)
        if score > best_score:
            best_score = score
            conf = confidence_from_score(score)
            action = "auto_accept" if conf == MatchConfidence.HIGH else "review"
            if score < min_score:
                action = "no_match"
            best = MatchResult(
                receipt_id=receipt.id,
                expense_id=exp.id if score >= min_score else None,
                project_id=exp.project_id if score >= min_score else None,
                score=round(score, 4),
                confidence=conf,
                reasons=reasons,
                suggested_action=action,
            )

    if best is None:
        return MatchResult(
            receipt_id=receipt.id,
            score=0.0,
            confidence=MatchConfidence.NONE,
            reasons=["no candidate expenses"],
            suggested_action="no_match",
        )
    return best


def apply_match(receipt: NormalizedReceipt, result: MatchResult) -> NormalizedReceipt:
    """Mutate receipt status from a MatchResult."""
    receipt.match_score = result.score
    receipt.match_confidence = result.confidence
    receipt.match_reasons = result.reasons
    if result.expense_id:
        receipt.matched_expense_id = result.expense_id
        receipt.matched_project_id = result.project_id
        if result.confidence == MatchConfidence.HIGH:
            receipt.status = ReceiptStatus.MATCHED
        else:
            receipt.status = ReceiptStatus.PARTIAL
    else:
        receipt.status = ReceiptStatus.UNMATCHED
    receipt.updated_at = receipt.updated_at  # trigger
    return receipt


def reconcile(
    receipts: list[NormalizedReceipt],
    expenses: list[Expense],
    projects: Optional[list[Project]] = None,
    min_score: float = 0.40,
) -> ReconciliationReport:
    """Run full reconciliation batch."""
    proj_map = {p.id: p for p in (projects or [])}
    report = ReconciliationReport()
    report.receipts_processed = len(receipts)

    for rec in receipts:
        result = match_receipt_to_expenses(rec, expenses, proj_map, min_score=min_score)
        apply_match(rec, result)
        report.results.append(result)

        if result.confidence == MatchConfidence.HIGH:
            report.matched += 1
            report.high_confidence += 1
        elif result.confidence == MatchConfidence.MEDIUM:
            report.partial += 1
            report.medium_confidence += 1
        elif result.confidence == MatchConfidence.LOW:
            report.partial += 1
            report.low_confidence += 1
        else:
            report.unmatched += 1

    from datetime import datetime
    report.finished_at = datetime.utcnow()
    return report