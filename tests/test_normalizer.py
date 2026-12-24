"""Unit tests for receipt normalization."""

from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest

from src.models import CaptureChannel, ReceiptStatus
from src.normalizer import (
    extract_merchant,
    normalize_merchant,
    normalize_receipt,
    parse_amount,
    parse_date,
)


SAMPLE_RECEIPT = """
STARBUCKS COFFEE
Store #1234

03/15/2025
Grande Latte          $5.75
TOTAL                $14.50
Thank you!
"""


def test_parse_amount_total():
    money = parse_amount("Subtotal $40.00\nTax $3.20\nTOTAL $43.20")
    assert money is not None
    assert money.amount == Decimal("43.20")


def test_parse_amount_fallback():
    money = parse_amount("Something $12.50 and another $99.99")
    assert money is not None
    assert money.amount == Decimal("99.99")


def test_parse_date_us():
    d = parse_date("Date: 03/15/2025\nMore text")
    assert d == date(2025, 3, 15)


def test_parse_date_iso():
    d = parse_date("2025-03-15 receipt")
    assert d == date(2025, 3, 15)


def test_extract_merchant():
    m = extract_merchant(SAMPLE_RECEIPT)
    assert m is not None
    assert "Starbucks" in m


def test_normalize_merchant_alias():
    assert normalize_merchant("Starbucks Coffee") == "starbucks"
    assert normalize_merchant("Uber Technologies") == "uber"


def test_normalize_receipt_from_text(tmp_path: Path):
    p = tmp_path / "starbucks.txt"
    p.write_text(SAMPLE_RECEIPT)
    rec = normalize_receipt(p)
    assert rec.status in (ReceiptStatus.NORMALIZED, ReceiptStatus.RAW)
    assert rec.merchant is not None
    assert rec.total is not None
    assert rec.total.amount == Decimal("14.50")
    assert rec.transaction_date is not None
    assert rec.source_channel == CaptureChannel.UNKNOWN  # .txt
    assert "Cloud Dynasty" in rec.brand


def test_empty_text(tmp_path: Path):
    p = tmp_path / "empty.txt"
    p.write_text("")
    rec = normalize_receipt(p)
    assert rec.extraction_confidence <= 0.2 or rec.raw_text == ""