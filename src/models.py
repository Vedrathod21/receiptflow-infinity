"""
Data models for ReceiptFlow Reconcile.
Cloud Dynasty design tokens applied conceptually in metadata.
"""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from enum import Enum
from typing import Any, Optional
from uuid import uuid4

from pydantic import BaseModel, Field, field_validator


class CaptureChannel(str, Enum):
    PAPER_SCAN = "paper_scan"
    MOBILE_PHOTO = "mobile_photo"
    PDF_UPLOAD = "pdf_upload"
    EMAIL_ATTACHMENT = "email_attachment"
    CLOUD_DRIVE = "cloud_drive"
    API_INGEST = "api_ingest"
    UNKNOWN = "unknown"


class ReceiptStatus(str, Enum):
    RAW = "raw"
    NORMALIZED = "normalized"
    MATCHED = "matched"
    PARTIAL = "partial"
    UNMATCHED = "unmatched"
    VERIFIED = "verified"
    REJECTED = "rejected"


class MatchConfidence(str, Enum):
    HIGH = "high"       # >= 0.85
    MEDIUM = "medium"   # 0.60 - 0.84
    LOW = "low"         # 0.40 - 0.59
    NONE = "none"       # < 0.40


class Money(BaseModel):
    amount: Decimal
    currency: str = "USD"

    @field_validator("amount", mode="before")
    @classmethod
    def coerce_decimal(cls, v: Any) -> Decimal:
        if isinstance(v, Decimal):
            return v
        return Decimal(str(v))


class NormalizedReceipt(BaseModel):
    """Canonical receipt after multi-channel normalization."""

    id: str = Field(default_factory=lambda: str(uuid4()))
    source_channel: CaptureChannel = CaptureChannel.UNKNOWN
    original_filename: Optional[str] = None
    original_path: Optional[str] = None

    # Core extracted fields
    merchant: Optional[str] = None
    merchant_normalized: Optional[str] = None
    transaction_date: Optional[date] = None
    total: Optional[Money] = None
    tax: Optional[Money] = None
    subtotal: Optional[Money] = None
    currency: str = "USD"

    # Line items (simplified)
    line_items: list[dict[str, Any]] = Field(default_factory=list)

    # Raw OCR / extraction artifacts
    raw_text: Optional[str] = None
    extraction_confidence: float = 0.0
    extraction_method: str = "heuristic"

    # Matching
    status: ReceiptStatus = ReceiptStatus.RAW
    matched_expense_id: Optional[str] = None
    matched_project_id: Optional[str] = None
    match_score: float = 0.0
    match_confidence: MatchConfidence = MatchConfidence.NONE
    match_reasons: list[str] = Field(default_factory=list)

    # Metadata
    created_at: datetime = Field(default_factory=datetime.utcnow)
    updated_at: datetime = Field(default_factory=datetime.utcnow)
    tags: list[str] = Field(default_factory=list)
    notes: Optional[str] = None

    # Cloud Dynasty brand marker
    brand: str = "Cloud Dynasty · ReceiptFlow Reconcile"

    class Config:
        json_encoders = {
            Decimal: str,
            date: lambda d: d.isoformat(),
            datetime: lambda d: d.isoformat(),
        }


class Expense(BaseModel):
    """Target expense record for matching."""

    id: str = Field(default_factory=lambda: str(uuid4()))
    project_id: Optional[str] = None
    description: str
    amount: Money
    expense_date: date
    merchant_hint: Optional[str] = None
    category: Optional[str] = None
    status: str = "open"
    created_at: datetime = Field(default_factory=datetime.utcnow)


class Project(BaseModel):
    """Project / cost center for grouping."""

    id: str = Field(default_factory=lambda: str(uuid4()))
    name: str
    code: Optional[str] = None
    budget: Optional[Money] = None
    owner: Optional[str] = None
    status: str = "active"


class MatchResult(BaseModel):
    receipt_id: str
    expense_id: Optional[str] = None
    project_id: Optional[str] = None
    score: float
    confidence: MatchConfidence
    reasons: list[str] = Field(default_factory=list)
    suggested_action: str = "review"


class ReconciliationReport(BaseModel):
    """Summary of a reconciliation run."""

    run_id: str = Field(default_factory=lambda: str(uuid4()))
    started_at: datetime = Field(default_factory=datetime.utcnow)
    finished_at: Optional[datetime] = None
    receipts_processed: int = 0
    matched: int = 0
    partial: int = 0
    unmatched: int = 0
    high_confidence: int = 0
    medium_confidence: int = 0
    low_confidence: int = 0
    results: list[MatchResult] = Field(default_factory=list)
    brand: str = "Cloud Dynasty · ReceiptFlow Reconcile"