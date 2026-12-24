const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell,
        Header, Footer, AlignmentType, HeadingLevel, BorderStyle, WidthType,
        ShadingType, PageNumber, LevelFormat } = require('docx');
const fs = require('fs');

const GOLD = "C8A96B";
const BLACK = "030509";
const NAVY = "080F1D";
const IVORY = "F4F3EF";
const SILVER = "D9E0E8";
const PLATINUM = "AAB7C8";
const BLUE = "315D91";
const BORDER = "252F3D";

const thinBorder = { style: BorderStyle.SINGLE, size: 4, color: BORDER };
const noBorder = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
const borders = { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder };
const noBorders = { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder };

function cell(text, opts = {}) {
  const { bold = false, fill = null, width = 2340, color = BLACK, align = AlignmentType.LEFT, fontSize = 18 } = opts;
  return new TableCell({
    borders: fill ? noBorders : borders,
    width: { size: width, type: WidthType.DXA },
    shading: fill ? { type: ShadingType.CLEAR, fill } : undefined,
    children: [new Paragraph({
      alignment: align,
      children: [new TextRun({ text, bold, color, font: "Arial", size: fontSize })]
    })]
  });
}

const doc = new Document({
  styles: {
    default: { document: { run: { font: "Arial", size: 22 } } },
    paragraphStyles: [
      { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", quickStyle: true,
        paragraph: { spacing: { before: 360, after: 200 }, outlineLevel: 0 },
        run: { font: "Arial", size: 32, bold: true, color: NAVY } },
      { id: "Heading2", name: "Heading 2", basedOn: "Normal", next: "Normal", quickStyle: true,
        paragraph: { spacing: { before: 280, after: 140 }, outlineLevel: 1 },
        run: { font: "Arial", size: 26, bold: true, color: BLUE } },
      { id: "Heading3", name: "Heading 3", basedOn: "Normal", next: "Normal", quickStyle: true,
        paragraph: { spacing: { before: 200, after: 100 }, outlineLevel: 2 },
        run: { font: "Arial", size: 22, bold: true, color: "315D91" } },
    ]
  },
  numbering: {
    config: [
      { reference: "bullets",
        levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT,
          style: { paragraph: { indent: { left: 720, hanging: 360 } } } }] },
      { reference: "numbers",
        levels: [{ level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.LEFT,
          style: { paragraph: { indent: { left: 720, hanging: 360 } } } }] },
    ]
  },
  sections: [{
    properties: {
      page: {
        size: { width: 12240, height: 15840 },
        margin: { top: 1080, right: 1080, bottom: 1080, left: 1080 }
      }
    },
    headers: {
      default: new Header({
        children: [new Paragraph({
          children: [
            new TextRun({ text: "CLOUD DYNASTY", bold: true, color: GOLD, font: "Arial", size: 18 }),
            new TextRun({ text: "  ·  ReceiptFlow Reconcile  ·  Confidential", color: PLATINUM, font: "Arial", size: 16 }),
          ]
        })]
      })
    },
    footers: {
      default: new Footer({
        children: [new Paragraph({
          alignment: AlignmentType.CENTER,
          children: [
            new TextRun({ text: "Beyond Boundaries. Beyond Time.  |  Page ", color: PLATINUM, size: 16 }),
            new TextRun({ children: [PageNumber.CURRENT], color: PLATINUM, size: 16 }),
          ]
        })]
      })
    },
    children: [
      // COVER
      new Paragraph({ spacing: { before: 1200 }, children: [] }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [new TextRun({ text: "CLOUD DYNASTY", bold: true, color: GOLD, font: "Arial", size: 48 })]
      }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 100 },
        children: [new TextRun({ text: "Beyond Boundaries. Beyond Time.", italics: true, color: BLUE, size: 24 })]
      }),
      new Paragraph({ spacing: { before: 600 }, children: [] }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [new TextRun({ text: "RECEIPTFLOW RECONCILE", bold: true, color: NAVY, font: "Arial", size: 40 })]
      }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 120 },
        children: [new TextRun({ text: "Cross-Channel Receipt Normalization & Automatic Matching", color: "333333", size: 24 })]
      }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 80 },
        children: [new TextRun({ text: "to Expenses & Projects", color: "333333", size: 24 })]
      }),
      new Paragraph({ spacing: { before: 800 }, children: [] }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [new TextRun({ text: "Technical Product Specification & Verification Report", bold: true, size: 22 })]
      }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 200 },
        children: [new TextRun({ text: "Version 1.0.0  ·  December 2026", color: "666666", size: 20 })]
      }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 60 },
        children: [new TextRun({ text: "Built on Vision. United by Purpose. Defined by Infinity.", italics: true, color: GOLD, size: 18 })]
      }),

      // 1. EXECUTIVE SUMMARY
      new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun("1. Executive Summary")] }),
      new Paragraph({
        spacing: { after: 120 },
        children: [new TextRun("ReceiptFlow Reconcile is a Cloud Dynasty product that solves the persistent gap in end-to-end receipt-to-ledger hygiene. Organizations continue to lose time organizing mixed-format receipts (paper, scans, mobile photos, PDFs, email attachments) and matching them to expenses or projects. Even where OCR exists, users rely on manual foldering and naming conventions — indicating a structural gap in normalization and reconciliation across capture channels.")]
      }),
      new Paragraph({
        spacing: { after: 120 },
        children: [new TextRun("This release delivers a verified, tested Python implementation that:")]
      }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("Ingests multi-channel receipt artifacts into a canonical NormalizedReceipt model")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("Extracts merchant, date, total, and confidence using channel-aware pipelines")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("Automatically matches receipts to open expenses/projects via multi-signal scoring")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("Produces confidence-banded results (High / Medium / Low / None) and a reconciliation report")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("Includes unit + integration tests (17/17 passed) and a runnable demo with sample data")] }),

      // 2. PROBLEM & EVIDENCE
      new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun("2. Problem Statement & Evidence")] }),
      new Paragraph({
        spacing: { after: 120 },
        children: [new TextRun("Evidence base: Receipt handling remains repetitive in small-business and traveling-worker contexts. Paper + scans + photos + inconsistent naming/uploading create friction. OCR alone does not close the loop to expense/project ledgers. Manual conventions persist for audit readiness.")]
      }),
      new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun("2.1 Core Gap")] }),
      new Paragraph({ children: [new TextRun("Lack of reliable cross-channel normalization + automatic matching that produces audit-ready, confidence-scored links between raw captures and expense/project records.")] }),

      // 3. SOLUTION ARCHITECTURE
      new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun("3. Solution Architecture")] }),
      new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun("3.1 Logical Pipeline")] }),
      new Paragraph({ numbering: { reference: "numbers", level: 0 }, children: [new TextRun({ text: "Ingest — ", bold: true }), new TextRun("Detect channel (PDF, mobile photo, paper scan, text, email artifact)")] }),
      new Paragraph({ numbering: { reference: "numbers", level: 0 }, children: [new TextRun({ text: "Extract — ", bold: true }), new TextRun("pdfplumber for PDF text; pytesseract OCR for images; plaintext for .txt")] }),
      new Paragraph({ numbering: { reference: "numbers", level: 0 }, children: [new TextRun({ text: "Normalize — ", bold: true }), new TextRun("Merchant, date, total, currency → NormalizedReceipt with confidence")] }),
      new Paragraph({ numbering: { reference: "numbers", level: 0 }, children: [new TextRun({ text: "Match — ", bold: true }), new TextRun("Multi-signal score: amount (45%), date (25%), merchant fuzzy (25%), project affinity (5%)")] }),
      new Paragraph({ numbering: { reference: "numbers", level: 0 }, children: [new TextRun({ text: "Classify — ", bold: true }), new TextRun("High ≥0.85 auto-accept; Medium/Low → review; None → unmatched")] }),
      new Paragraph({ numbering: { reference: "numbers", level: 0 }, children: [new TextRun({ text: "Report — ", bold: true }), new TextRun("ReconciliationReport + per-receipt JSON artifacts")] }),

      new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun("3.2 Domain Model (key entities)")] }),
      new Paragraph({ children: [new TextRun("NormalizedReceipt, Expense, Project, MatchResult, ReconciliationReport — implemented as Pydantic v2 models with Cloud Dynasty brand markers.")] }),

      new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun("3.3 Matching Signals")] }),
      new Table({
        width: { size: 10080, type: WidthType.DXA },
        columnWidths: [2400, 2400, 5280],
        rows: [
          new TableRow({ children: [
            cell("Signal", { bold: true, fill: NAVY, color: IVORY, width: 2400 }),
            cell("Weight", { bold: true, fill: NAVY, color: IVORY, width: 2400 }),
            cell("Logic", { bold: true, fill: NAVY, color: IVORY, width: 5280 }),
          ]}),
          new TableRow({ children: [
            cell("Amount", { width: 2400 }), cell("0.45", { width: 2400 }),
            cell("Exact / soft tolerance decay", { width: 5280 }),
          ]}),
          new TableRow({ children: [
            cell("Date", { width: 2400 }), cell("0.25", { width: 2400 }),
            cell("Same day → 14-day window decay", { width: 5280 }),
          ]}),
          new TableRow({ children: [
            cell("Merchant", { width: 2400 }), cell("0.25", { width: 2400 }),
            cell("rapidfuzz token_set + partial ratio", { width: 5280 }),
          ]}),
          new TableRow({ children: [
            cell("Project", { width: 2400 }), cell("0.05", { width: 2400 }),
            cell("Affinity boost from name/code tokens", { width: 5280 }),
          ]}),
        ]
      }),

      // 4. BRAND
      new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun("4. Cloud Dynasty Brand Application")] }),
      new Paragraph({ children: [new TextRun("All product surfaces and documentation follow the Celestial Sovereignty palette and design constitution:")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("Infinite Black #030509 · Midnight Navy #080F1D · Dynasty Gold #C8A96B")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("Cloud Silver #D9E0E8 · Cosmic Blue #315D91 · Nebula Violet #6550A0")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("Principles: Eternal · Celestial · Sovereign · Intelligent")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("Tagline: Beyond Boundaries. Beyond Time.")] }),
      new Paragraph({ spacing: { before: 120 }, children: [new TextRun({ text: "Signature line applied in model brand fields and documentation: ", size: 20 }), new TextRun({ text: "Cloud Dynasty · ReceiptFlow Reconcile", bold: true, size: 20 })] }),

      // 5. IMPLEMENTATION
      new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun("5. Implementation & Verification")] }),
      new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun("5.1 Source Modules")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun({ text: "src/models.py — ", bold: true }), new TextRun("Pydantic domain models")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun({ text: "src/normalizer.py — ", bold: true }), new TextRun("Channel detection, extraction, field parsing, normalization")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun({ text: "src/matcher.py — ", bold: true }), new TextRun("Scoring, confidence, reconcile batch")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun({ text: "src/engine.py — ", bold: true }), new TextRun("Demo data, orchestration, artifact export")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun({ text: "src/cli.py — ", bold: true }), new TextRun("demo / normalize / match commands")] }),

      new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun("5.2 Test Results")] }),
      new Paragraph({ children: [new TextRun({ text: "pytest tests/ -v → 17 passed, 0 failed", bold: true })] }),
      new Paragraph({ spacing: { before: 80 }, children: [new TextRun("Coverage areas: amount/date/merchant parsing, fuzzy merchant match, high-confidence auto-match, unmatched low-score path, full reconcile batch, end-to-end demo artifact generation.")] }),

      new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun("5.3 Demo Outcome (verified run)")] }),
      new Paragraph({ children: [new TextRun("6 multi-channel sample receipts processed:")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("5 High-confidence matches (Olive Garden, Uber, Staples, Starbucks, AWS)")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("1 Unmatched noise receipt (Random Hardware Store)")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("Artifacts: normalized_receipts.json, reconciliation_report.json, demo_summary.json, sample_receipts/")] }),

      // 6. LIBRARY MAPPING
      new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun("6. Aero Nexus / Infinity Dynasty Library Utilization")] }),
      new Paragraph({ children: [new TextRun("Selected operations and combinations applied to this assignment:")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("O01 Discover / O03 Analyze — problem & gap analysis")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("O04 Architect / O05 Design — system & decision design")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("O08 Build / O09 Evaluate — prototype + testing")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("O16 Manage Data — normalization & field lineage")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("O20 Decide / O21 Execute — confidence-banded matching actions")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("Process P03 System Architecture / P10 Evaluation")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("Combinations: multi-signal decision + channel integration patterns")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("Advanced: Intent → Capability → System (receipt-to-ledger hygiene as executable system)")] }),

      // 7. LIMITATIONS
      new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun("7. Limitations & Next Steps")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("OCR quality depends on Tesseract installation and image quality; production should add preprocessing and confidence calibration.")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("Matching is rule + fuzzy (no trained embedding/ML model in v1.0).")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("Demo expenses are synthetic; production requires ERP / expense-system connectors.")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("Recommended roadmap: email ingestion connector, embedding-based merchant matching, human-in-the-loop review UI under Cloud Dynasty design system, multi-currency support.")] }),

      // 8. DELIVERABLES
      new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun("8. Deliverables Package")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("Source code (src/) — production-ready modules")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("Tests (tests/) — 17 verified pytest cases")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("Demo artifacts (demo/) — generated by verified run")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("ZIP archive — ReceiptFlow-Reconcile-Demo.zip")] }),
      new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun("This specification (DOCX + PDF)")] }),

      // CLOSING
      new Paragraph({ spacing: { before: 400 }, children: [] }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [new TextRun({ text: "CLOUD DYNASTY", bold: true, color: GOLD, size: 28 })]
      }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [new TextRun({ text: "Beyond Boundaries. Beyond Time.", italics: true, color: BLUE, size: 20 })]
      }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 80 },
        children: [new TextRun({ text: "Built on Vision. United by Purpose. Defined by Infinity.", color: "666666", size: 18 })]
      }),
    ]
  }]
});

Packer.toBuffer(doc).then(buffer => {
  fs.writeFileSync("/home/workdir/artifacts/ReceiptFlow-Reconcile/docs/ReceiptFlow_Reconcile_Specification.docx", buffer);
  console.log("DOCX written");
});
