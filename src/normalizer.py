"""
Cross-channel receipt normalization engine.
Handles PDF, image (photo/scan), and text extraction into a canonical NormalizedReceipt.
"""

from __future__ import annotations

import re
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Optional

from dateutil import parser as date_parser

from .models import (
    CaptureChannel,
    Money,
    NormalizedReceipt,
    ReceiptStatus,
)


# Common merchant noise patterns
MERCHANT_NOISE = re.compile(
    r"\b(receipt|invoice|tax|total|subtotal|change|cash|card|visa|mastercard|"
    r"thank you|please come again|store|www\.|http|tel:|phone)\b",
    re.I,
)

amount_re = re.compile(
    r"(?:total|amount|balance|due|grand\s*total|sum)[:\s]*\$?\s*([\d,]+\.?\d{0,2})",
    re.I,
)
simple_amount_re = re.compile(r"\$\s*([\d,]+\.\d{2})")
date_re = re.compile(
    r"(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})|"
    r"(\d{4}[/-]\d{1,2}[/-]\d{1,2})|"
    r"((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+\d{2,4})",
    re.I,
)


def detect_channel(path: Path) -> CaptureChannel:
    suffix = path.suffix.lower()
    name = path.name.lower()
    if suffix == ".pdf":
        return CaptureChannel.PDF_UPLOAD
    if suffix in {".jpg", ".jpeg", ".png", ".webp", ".heic", ".tiff", ".tif"}:
        if any(k in name for k in ("scan", "scanner", "camscanner")):
            return CaptureChannel.PAPER_SCAN
        return CaptureChannel.MOBILE_PHOTO
    if suffix in {".eml", ".msg"}:
        return CaptureChannel.EMAIL_ATTACHMENT
    return CaptureChannel.UNKNOWN


def extract_text_from_pdf(path: Path) -> tuple[str, float]:
    """Extract text from PDF using pdfplumber. Returns (text, confidence proxy)."""
    try:
        import pdfplumber

        texts = []
        with pdfplumber.open(path) as pdf:
            for page in pdf.pages:
                t = page.extract_text() or ""
                texts.append(t)
        full = "\n".join(texts).strip()
        conf = 0.85 if full else 0.1
        return full, conf
    except Exception as e:
        return f"[PDF extraction error: {e}]", 0.0


def extract_text_from_image(path: Path) -> tuple[str, float]:
    """OCR image using pytesseract if available, else stub."""
    try:
        from PIL import Image
        import pytesseract

        img = Image.open(path)
        # Simple preprocessing: convert to RGB
        if img.mode not in ("RGB", "L"):
            img = img.convert("RGB")
        text = pytesseract.image_to_string(img)
        conf = 0.70 if text.strip() else 0.15
        return text.strip(), conf
    except Exception as e:
        return f"[OCR unavailable or failed: {e}]", 0.0


def extract_text(path: Path) -> tuple[str, float, str]:
    """Dispatch extraction by file type. Returns (text, confidence, method)."""
    suffix = path.suffix.lower()
    if suffix == ".pdf":
        text, conf = extract_text_from_pdf(path)
        return text, conf, "pdfplumber"
    if suffix in {".jpg", ".jpeg", ".png", ".webp", ".tiff", ".tif", ".bmp"}:
        text, conf = extract_text_from_image(path)
        return text, conf, "pytesseract"
    if suffix in {".txt", ".csv"}:
        try:
            text = path.read_text(encoding="utf-8", errors="ignore")
            conf = 0.95 if text.strip() else 0.05
            return text, conf, "plaintext"
        except Exception as e:
            return str(e), 0.0, "error"
    return "", 0.0, "unsupported"


def parse_amount(text: str) -> Optional[Money]:
    """Best-effort total extraction. Prefer last explicit TOTAL-style match."""
    explicit = []
    for m in amount_re.finditer(text):
        try:
            val = Decimal(m.group(1).replace(",", ""))
            if val > 0:
                explicit.append(val)
        except (InvalidOperation, ValueError):
            continue
    if explicit:
        return Money(amount=explicit[-1])  # last TOTAL wins
    # Fallback: largest $x.xx looking number
    candidates = []
    for m in simple_amount_re.finditer(text):
        try:
            val = Decimal(m.group(1).replace(",", ""))
            candidates.append(val)
        except (InvalidOperation, ValueError):
            pass
    if candidates:
        return Money(amount=max(candidates))
    return None


def parse_date(text: str) -> Optional[date]:
    for m in date_re.finditer(text):
        raw = next(g for g in m.groups() if g)
        try:
            dt = date_parser.parse(raw, fuzzy=True, dayfirst=False)
            # Reasonable receipt date window
            if 2000 <= dt.year <= datetime.utcnow().year + 1:
                return dt.date()
        except (ValueError, OverflowError):
            continue
    return None


def extract_merchant(text: str) -> Optional[str]:
    """Heuristic: first non-noise line that looks like a name."""
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    for ln in lines[:12]:
        if len(ln) < 3 or len(ln) > 60:
            continue
        if MERCHANT_NOISE.search(ln):
            continue
        if re.search(r"\d{2,}[/-]\d", ln):  # likely a date line
            continue
        if re.match(r"^[\d\s\$\.,]+$", ln):  # pure numbers
            continue
        # Clean
        cleaned = re.sub(r"[^\w\s&\-\.']", " ", ln).strip()
        cleaned = re.sub(r"\s+", " ", cleaned)
        if cleaned and not cleaned.lower().startswith(("http", "www")):
            return cleaned.title()
    return None


def normalize_merchant(name: Optional[str]) -> Optional[str]:
    if not name:
        return None
    # Simple normalization for matching
    n = name.lower()
    n = re.sub(r"[^\w\s]", "", n)
    n = re.sub(r"\s+", " ", n).strip()
    # Common chain aliases
    aliases = {
        "starbucks coffee": "starbucks",
        "mcdonalds": "mcdonald's",
        "mcdonald s": "mcdonald's",
        "uber technologies": "uber",
        "uber trip": "uber",
        "amazon com": "amazon",
        "amazon.com": "amazon",
        "walmart supercenter": "walmart",
        "target corporation": "target",
    }
    for k, v in aliases.items():
        if k in n:
            return v
    return n


def normalize_receipt(
    path: str | Path,
    channel: Optional[CaptureChannel] = None,
    raw_text_override: Optional[str] = None,
) -> NormalizedReceipt:
    """
    Main entry: turn any supported receipt file (or provided text) into a NormalizedReceipt.
    """
    path = Path(path) if path else Path("virtual.txt")
    channel = channel or (detect_channel(path) if path.exists() else CaptureChannel.UNKNOWN)

    if raw_text_override is not None:
        text, conf, method = raw_text_override, 0.9, "override"
    else:
        text, conf, method = extract_text(path)

    merchant = extract_merchant(text)
    merchant_norm = normalize_merchant(merchant)
    tx_date = parse_date(text)
    total = parse_amount(text)

    status = ReceiptStatus.NORMALIZED if (merchant or total or tx_date) else ReceiptStatus.RAW

    return NormalizedReceipt(
        source_channel=channel,
        original_filename=path.name if path else None,
        original_path=str(path) if path.exists() else None,
        merchant=merchant,
        merchant_normalized=merchant_norm,
        transaction_date=tx_date,
        total=total,
        currency=(total.currency if total else "USD"),
        raw_text=text[:8000] if text else None,  # truncate for storage
        extraction_confidence=conf,
        extraction_method=method,
        status=status,
        tags=["normalized", f"channel:{channel.value}"],
    )


def batch_normalize(paths: list[str | Path]) -> list[NormalizedReceipt]:
    return [normalize_receipt(p) for p in paths]