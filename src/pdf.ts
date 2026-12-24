/**
 * Native Binary PDF Executive Reconciliation Statement Generator for ReceiptFlow Infinity.
 * Cloud Dynasty · Beyond Boundaries. Beyond Time.
 * Uses pure-JS pdf-lib so no native binaries or external font files are required.
 */

import { PDFDocument, PDFPage, StandardFonts, rgb } from "pdf-lib";
import type { LedgerState } from "./engine.js";

const PAGE_W = 612; // Letter width (pt)
const PAGE_H = 792; // Letter height (pt)
const MARGIN = 44;
const CONTENT_W = PAGE_W - MARGIN * 2;

const C_BLACK = rgb(0.012, 0.02, 0.035); // #030509 Infinite Black
const C_NAVY = rgb(0.05, 0.085, 0.145);
const C_GOLD = rgb(0.784, 0.663, 0.42); // #C8A96B Dynasty Gold
const C_BLUE = rgb(0.192, 0.365, 0.569); // #315D91 Cosmic Blue
const C_SILVER = rgb(0.851, 0.878, 0.91); // #D9E0E8 Cloud Silver
const C_LIGHT = rgb(0.955, 0.96, 0.975);
const C_TEXT = rgb(0.11, 0.13, 0.17);
const C_MUTED = rgb(0.39, 0.44, 0.52);
const C_BORDER = rgb(0.82, 0.85, 0.89);
const C_RED = rgb(0.72, 0.18, 0.18);
const C_AMBER = rgb(0.7, 0.46, 0.06);
const C_GREEN = rgb(0.11, 0.49, 0.28);

/**
 * Standard Helvetica/WinAnsi in pdf-lib throws on unsupported Unicode characters (e.g., INR symbol, smart quotes, em-dash edge cases).
 * Normalize common typography & currency glyphs safely so PDF generation never fails on international receipts.
 */
function pdfSafe(value: unknown, maxLen?: number): string {
  const raw = value === null || value === undefined ? "" : String(value);
  let out = raw
    .replace(/\r?\n/g, " ")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, "...")
    .replace(/\u00B7/g, "|")
    .replace(/\u2022/g, "*")
    .replace(/\u20B9/g, "INR ")
    .replace(/\u20AC/g, "EUR ")
    .replace(/\u00A3/g, "GBP ")
    .replace(/\u00A5/g, "JPY ")
    .replace(/[^\x20-\x7E]/g, "");
  out = out.replace(/\s+/g, " ").trim();
  if (maxLen && out.length > maxLen) {
    return out.slice(0, Math.max(1, maxLen - 3)) + "...";
  }
  return out;
}

export async function generateExecutivePdfBuffer(state: LedgerState): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle("ReceiptFlow Infinity - Executive Reconciliation Statement");
  pdfDoc.setAuthor("Cloud Dynasty - ReceiptFlow Infinity");
  pdfDoc.setSubject("Automated cross-channel receipt reconciliation and audit statement");
  pdfDoc.setCreator("ReceiptFlow Infinity PDF Engine");

  const fontReg = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontOblique = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

  const pages: PDFPage[] = [];
  let page: PDFPage;
  let y = PAGE_H - MARGIN;

  const drawRunningHeader = (p: PDFPage, isFirst: boolean) => {
    if (isFirst) return;
    p.drawRectangle({ x: 0, y: PAGE_H - 34, width: PAGE_W, height: 34, color: C_BLACK });
    p.drawRectangle({ x: 0, y: PAGE_H - 36, width: PAGE_W, height: 2, color: C_GOLD });
    p.drawText("CLOUD DYNASTY", { x: MARGIN, y: PAGE_H - 22, size: 9, font: fontBold, color: C_GOLD });
    p.drawText("ReceiptFlow Infinity  |  Executive Reconciliation Statement", {
      x: MARGIN + 92,
      y: PAGE_H - 22,
      size: 8.5,
      font: fontReg,
      color: C_SILVER,
    });
  };

  const addPage = (isFirst = false): PDFPage => {
    const p = pdfDoc.addPage([PAGE_W, PAGE_H]);
    pages.push(p);
    drawRunningHeader(p, isFirst);
    y = isFirst ? PAGE_H : PAGE_H - 58;
    return p;
  };

  const ensureSpace = (needed: number) => {
    if (y - needed < 54) {
      page = addPage(false);
    }
  };

  const drawSectionHeading = (title: string, subtitle?: string) => {
    ensureSpace(36);
    y -= 10;
    page.drawRectangle({ x: MARGIN, y: y - 2, width: 3.5, height: 15, color: C_GOLD });
    page.drawText(pdfSafe(title), {
      x: MARGIN + 10,
      y,
      size: 12,
      font: fontBold,
      color: C_NAVY,
    });
    if (subtitle) {
      page.drawText(pdfSafe(subtitle), {
        x: MARGIN + 10,
        y: y - 12,
        size: 7.5,
        font: fontReg,
        color: C_MUTED,
      });
      y -= 26;
    } else {
      y -= 18;
    }
  };

  // --- PAGE 1 HEADER BANNER ---
  page = addPage(true);
  page.drawRectangle({ x: 0, y: PAGE_H - 126, width: PAGE_W, height: 126, color: C_BLACK });
  page.drawRectangle({ x: 0, y: PAGE_H - 129, width: PAGE_W, height: 3, color: C_GOLD });

  page.drawText("CLOUD DYNASTY", {
    x: MARGIN,
    y: PAGE_H - 36,
    size: 11,
    font: fontBold,
    color: C_GOLD,
  });
  page.drawText("Beyond Boundaries. Beyond Time.", {
    x: MARGIN + 108,
    y: PAGE_H - 36,
    size: 8.5,
    font: fontOblique,
    color: C_SILVER,
  });
  page.drawText("Executive Reconciliation Statement", {
    x: MARGIN,
    y: PAGE_H - 68,
    size: 21,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  page.drawText("ReceiptFlow Infinity  |  Cross-Channel Financial Intelligence & Audit Report", {
    x: MARGIN,
    y: PAGE_H - 86,
    size: 9.5,
    font: fontReg,
    color: C_SILVER,
  });

  const generatedAt = new Date().toISOString().replace("T", " ").slice(0, 19) + " UTC";
  page.drawText(
    pdfSafe(`Run ID: ${state.report.run_id}   |   Org: ${state.org_id}   |   Generated: ${generatedAt}`),
    { x: MARGIN, y: PAGE_H - 109, size: 7.5, font: fontReg, color: C_GOLD }
  );

  y = PAGE_H - 148;

  // --- KPI SUMMARY GRID (2 rows x 4 cards) ---
  const t = state.analytics.totals;
  const closedPeriods = state.periods.filter((p) => p.status === "closed").length;
  const kpis = [
    { label: "TOTAL EXPENSES", value: `$${t.total_expenses_amount}`, sub: `${t.expense_count} records` },
    { label: "RECEIPTS CAPTURED", value: `$${t.total_receipts_amount}`, sub: `${t.receipt_count} documents` },
    { label: "RECONCILED AMOUNT", value: `$${t.reconciled_amount}`, sub: `${t.reconciliation_rate_pct}% match rate` },
    { label: "TAX CAPTURED", value: `$${t.total_tax_captured}`, sub: `${state.analytics.tax_summary.length} currencies` },
    { label: "UNMATCHED RECEIPTS", value: String(t.unmatched_count), sub: "Requires review" },
    { label: "PENDING APPROVALS", value: String(t.pending_approvals), sub: "Human-in-the-loop" },
    { label: "OPEN REVIEW FLAGS", value: String(t.open_anomalies), sub: `${t.high_anomalies} high severity` },
    { label: "AVG DOC QUALITY", value: `${t.avg_document_quality}%`, sub: `${closedPeriods} period(s) closed` },
  ];

  const cardGap = 8;
  const cardW = (CONTENT_W - cardGap * 3) / 4;
  const cardH = 52;

  for (let i = 0; i < kpis.length; i++) {
    const col = i % 4;
    const row = Math.floor(i / 4);
    const cx = MARGIN + col * (cardW + cardGap);
    const cy = y - row * (cardH + cardGap) - cardH;

    page.drawRectangle({
      x: cx,
      y: cy,
      width: cardW,
      height: cardH,
      color: C_LIGHT,
      borderColor: C_BORDER,
      borderWidth: 0.75,
    });
    page.drawRectangle({ x: cx, y: cy + cardH - 2.5, width: cardW, height: 2.5, color: row === 0 ? C_BLUE : C_GOLD });

    page.drawText(kpis[i].label, { x: cx + 9, y: cy + cardH - 15, size: 6.3, font: fontBold, color: C_MUTED });
    page.drawText(pdfSafe(kpis[i].value, 18), { x: cx + 9, y: cy + 19, size: 13.5, font: fontBold, color: C_NAVY });
    page.drawText(pdfSafe(kpis[i].sub, 26), { x: cx + 9, y: cy + 7, size: 6.8, font: fontReg, color: C_MUTED });
  }
  y -= cardH * 2 + cardGap + 18;

  // --- TABLE HELPER ---
  const drawTable = (
    headers: Array<{ label: string; width: number; align?: "left" | "right" }>,
    rows: string[][],
    opts?: { fontSize?: number; rowHeight?: number }
  ) => {
    const fontSize = opts?.fontSize ?? 7.2;
    const rowH = opts?.rowHeight ?? 16;

    const renderHeader = () => {
      ensureSpace(rowH * 2 + 8);
      page.drawRectangle({ x: MARGIN, y: y - rowH, width: CONTENT_W, height: rowH, color: C_NAVY });
      let tx = MARGIN;
      for (const h of headers) {
        const text = pdfSafe(h.label);
        const tw = fontBold.widthOfTextAtSize(text, fontSize - 0.3);
        const px = h.align === "right" ? tx + h.width - tw - 5 : tx + 5;
        page.drawText(text, { x: px, y: y - rowH + 5, size: fontSize - 0.3, font: fontBold, color: C_GOLD });
        tx += h.width;
      }
      y -= rowH;
    };

    renderHeader();

    if (rows.length === 0) {
      page.drawRectangle({
        x: MARGIN,
        y: y - rowH,
        width: CONTENT_W,
        height: rowH,
        color: C_LIGHT,
        borderColor: C_BORDER,
        borderWidth: 0.4,
      });
      page.drawText("No records recorded.", { x: MARGIN + 6, y: y - rowH + 5, size: fontSize, font: fontOblique, color: C_MUTED });
      y -= rowH;
      return;
    }

    for (let rIdx = 0; rIdx < rows.length; rIdx++) {
      if (y - rowH < 52) {
        page = addPage(false);
        renderHeader();
      }
      const bg = rIdx % 2 === 1 ? C_LIGHT : rgb(1, 1, 1);
      page.drawRectangle({
        x: MARGIN,
        y: y - rowH,
        width: CONTENT_W,
        height: rowH,
        color: bg,
        borderColor: C_BORDER,
        borderWidth: 0.35,
      });
      let tx = MARGIN;
      for (let c = 0; c < headers.length; c++) {
        const col = headers[c];
        const approxChars = Math.max(4, Math.floor((col.width - 8) / (fontSize * 0.52)));
        const val = pdfSafe(rows[rIdx][c] ?? "", approxChars);
        const tw = fontReg.widthOfTextAtSize(val, fontSize);
        const px = col.align === "right" ? tx + col.width - tw - 5 : tx + 5;

        let color = C_TEXT;
        if (val === "high" || val === "unmatched" || val === "closed") color = C_RED;
        else if (val === "medium" || val === "partial" || val === "pending") color = C_AMBER;
        else if (val === "matched" || val === "verified" || val === "covered") color = C_GREEN;

        page.drawText(val, { x: px, y: y - rowH + 5, size: fontSize, font: fontReg, color });
        tx += col.width;
      }
      y -= rowH;
    }
    y -= 10;
  };

  // --- SECTION 1: TAX SUMMARY ---
  drawSectionHeading("Tax Summary by Currency", "Extracted tax/VAT/TVA/GST totals from active receipts.");
  drawTable(
    [
      { label: "Currency", width: 130 },
      { label: "Tax Captured", width: 194, align: "right" },
      { label: "Receipts with Tax", width: 200, align: "right" },
    ],
    state.analytics.tax_summary.map((ts) => [ts.currency, ts.tax_total, String(ts.receipt_count)])
  );

  // --- SECTION 2: BUDGET UTILIZATION ---
  drawSectionHeading("Budget Utilization", "Spend tracked against active project, department, category, and global budgets.");
  drawTable(
    [
      { label: "Budget Name", width: 170 },
      { label: "Scope", width: 78 },
      { label: "Period", width: 62 },
      { label: "Spent", width: 72, align: "right" },
      { label: "Limit", width: 72, align: "right" },
      { label: "Used %", width: 70, align: "right" },
    ],
    state.analytics.budget_utilization.map((b) => [
      b.name,
      b.scope_type,
      b.period,
      b.spent.toFixed(2),
      b.limit.toFixed(2),
      `${b.pct}%`,
    ])
  );

  // --- SECTION 3: FINANCIAL PERIODS ---
  drawSectionHeading("Financial Period Governance", "Closed periods prevent retrospective edits and deletions (HTTP 409 lock).");
  drawTable(
    [
      { label: "Period (YYYY-MM)", width: 140 },
      { label: "Status", width: 90 },
      { label: "Closed By", width: 140 },
      { label: "Closed At", width: 154 },
    ],
    state.periods.map((p) => [
      p.period,
      p.status,
      p.closed_by ?? "-",
      p.closed_at ? p.closed_at.slice(0, 19).replace("T", " ") : "-",
    ])
  );

  // --- SECTION 4: AUDIT LEDGER ---
  const projMap = new Map(state.projects.map((p) => [p.id, p]));
  drawSectionHeading("Traceable Audit Ledger", "Normalized receipts linked to canonical naming paths, match scores, and status.");
  drawTable(
    [
      { label: "Merchant", width: 120 },
      { label: "Date", width: 64 },
      { label: "Channel", width: 74 },
      { label: "Total", width: 68, align: "right" },
      { label: "Project", width: 64 },
      { label: "Score", width: 42, align: "right" },
      { label: "Status", width: 92 },
    ],
    state.receipts.map((r) => [
      r.merchant || r.original_filename || "Unknown",
      r.transaction_date || "-",
      r.source_channel.replace(/_/g, " "),
      r.total ? `${r.currency} ${r.total.amount}` : "-",
      r.matched_project_id ? projMap.get(r.matched_project_id)?.code || r.matched_project_id : "-",
      `${Math.round(r.match_score * 100)}%`,
      r.status,
    ]),
    { fontSize: 6.9, rowHeight: 15.5 }
  );

  // --- SECTION 5: EXCEPTIONS & ANOMALY REVIEW FLAGS ---
  drawSectionHeading(
    "Exceptions & Review Flags",
    "Explainable anomalies treated as human review prompts, never automatic fraud accusations."
  );
  drawTable(
    [
      { label: "Severity", width: 52 },
      { label: "Rule Code", width: 132 },
      { label: "Title", width: 136 },
      { label: "Details", width: 146 },
      { label: "Status", width: 58 },
    ],
    state.anomalies.map((a) => [a.severity, a.rule_code, a.title, a.description, a.status]),
    { fontSize: 6.5, rowHeight: 15.5 }
  );

  // --- SECTION 6: EXPENSE COVERAGE ---
  drawSectionHeading("Expense Ledger & Receipt Coverage", "Supports multi-receipt partial, covered, and overpaid matching.");
  drawTable(
    [
      { label: "Expense", width: 154 },
      { label: "Date", width: 64 },
      { label: "Amount", width: 70, align: "right" },
      { label: "Approval", width: 68 },
      { label: "Reimb.", width: 64 },
      { label: "Coverage", width: 104 },
    ],
    state.expenses.map((e) => {
      const cov = state.expense_coverage[e.id];
      const covText = cov
        ? `${cov.coverage_state} (${cov.linked_total}/${cov.expected_amount})`
        : "missing";
      return [
        e.description,
        e.expense_date,
        `${e.amount.currency} ${e.amount.amount}`,
        e.approval_status,
        e.reimbursement_status,
        covText,
      ];
    }),
    { fontSize: 6.8, rowHeight: 15.5 }
  );

  // --- FOOTER PAGE NUMBERS ---
  const totalPages = pages.length;
  for (let i = 0; i < totalPages; i++) {
    const p = pages[i];
    p.drawLine({
      start: { x: MARGIN, y: 38 },
      end: { x: PAGE_W - MARGIN, y: 38 },
      thickness: 0.6,
      color: C_BORDER,
    });
    p.drawText("ReceiptFlow Infinity by Cloud Dynasty  |  Generated from live ledger records", {
      x: MARGIN,
      y: 25,
      size: 7.2,
      font: fontReg,
      color: C_MUTED,
    });
    const pgLabel = `Page ${i + 1} of ${totalPages}`;
    const pw = fontBold.widthOfTextAtSize(pgLabel, 7.2);
    p.drawText(pgLabel, { x: PAGE_W - MARGIN - pw, y: 25, size: 7.2, font: fontBold, color: C_BLUE });
  }

  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}
