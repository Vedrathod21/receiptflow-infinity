# ReceiptFlow Reconcile

**Cloud Dynasty** · Beyond Boundaries. Beyond Time.

Cross-channel receipt normalization and automatic matching to expenses / projects.

## Problem

Teams still lose time organizing mixed-format receipts (paper, scans, photos, PDFs) and matching them to expenses or projects. Existing tools often stop at OCR; users still rely on manual foldering and naming for audit-ready ledgers.

## Solution

ReceiptFlow Reconcile provides:

1. **Multi-channel ingestion** — PDF, mobile photo, paper scan, plain text, email-style artifacts.
2. **Normalization** — Canonical `NormalizedReceipt` with merchant, date, total, confidence, and source channel.
3. **Automatic matching** — Multi-signal scoring (amount, date proximity, merchant fuzzy match, project affinity).
4. **Confidence bands** — High (auto-accept), Medium/Low (review), None (unmatched).
5. **Reconciliation report** — Batch summary ready for audit or downstream ledger systems.

## Brand

Designed under the **Cloud Dynasty** architecture:

- Eternal · Celestial · Sovereign · Intelligent
- Palette: Infinite Black `#030509`, Dynasty Gold `#C8A96B`, Cosmic Blue `#315D91`, Cloud Silver `#D9E0E8`
- Typography spirit: Cormorant Garamond / Manrope / IBM Plex Mono (documentation & UI guidance)

## Quick Start

```bash
# Install dependencies
pip install -r requirements.txt

# Run the full demo (writes artifacts under ./demo)
python -m src.cli demo

# Normalize a single file
python -m src.cli normalize path/to/receipt.pdf

# Normalize + match against demo expense set
python -m src.cli match path/to/receipt.jpg
```

## Tests

```bash
pytest tests/ -v
```

## Architecture (Aero Nexus / Infinity Dynasty mapping)

| Library Division | Applied Capability |
|------------------|--------------------|
| O01 Discover / O03 Analyze | Problem & gap analysis of receipt hygiene |
| O04 Architect / O05 Design | Canonical receipt model + matching architecture |
| O06 Integrate | Channel adapters (PDF, image, text) |
| O08 Build / O09 Evaluate | Working prototype + pytest verification |
| O16 Manage Data | Normalization & lineage of extracted fields |
| C36 / C50 style combinations | Multi-signal decision + confidence routing |
| Advanced: Intent → Capability → System | Receipt-to-ledger hygiene as executable system |

## Project Layout

```
ReceiptFlow-Reconcile/
├── src/
│   ├── models.py          # Pydantic domain models
│   ├── normalizer.py      # Cross-channel extraction & normalization
│   ├── matcher.py         # Scoring & reconciliation
│   ├── engine.py          # Orchestration + demo data
│   └── cli.py             # Command-line interface
├── tests/                 # pytest suite
├── demo/                  # Generated artifacts from `demo` command
├── docs/                  # Formal documentation (DOCX / PDF)
├── requirements.txt
└── README.md
```

## Limitations (honest)

- OCR quality depends on pytesseract + Tesseract installation and image quality.
- Matching is rule + fuzzy-based (no trained ML model in this release).
- Demo expenses are synthetic; production use requires live ERP / expense API integration.
- Currency is treated as single-currency for scoring simplicity.

## License / Ownership

Prototype delivered under Cloud Dynasty brand guidelines for evaluation and extension.

---

**CLOUD DYNASTY**  
Beyond Boundaries. Beyond Time.  
Built on Vision. United by Purpose. Defined by Infinity.
