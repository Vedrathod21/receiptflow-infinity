import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeAnalytics } from "../src/analytics.js";
import { detectAnomalies } from "../src/anomalies.js";
import {
  exportAuditCsv,
  exportExceptionsCsv,
  exportNamingManifest,
  exportPrintableReportHtml,
  exportTaxCsv,
  runDemo,
} from "../src/engine.js";
import {
  DEFAULT_WEIGHTS,
  amountScore,
  computeMatchScore,
  confidenceFromScore,
  dateScore,
  detectDuplicates,
  matchReceiptToExpenses,
  merchantScore,
} from "../src/matcher.js";
import {
  ApprovalStatus,
  Budget,
  CaptureChannel,
  Department,
  Expense,
  ExpensePolicy,
  MatchConfidence,
  Project,
  ReceiptStatus,
  makeMoney,
} from "../src/models.js";
import {
  buildCanonicalNaming,
  detectChannel,
  normalizeReceipt,
} from "../src/normalizer.js";

function makeExpense(overrides: Partial<Expense> & Pick<Expense, "id" | "description" | "amount" | "expense_date">): Expense {
  return {
    project_id: null,
    department_id: null,
    tax_amount: null,
    merchant_hint: null,
    transaction_ref: null,
    category: "General",
    status: "open",
    approval_status: ApprovalStatus.PENDING,
    reimbursement_status: "none",
    is_recurring: false,
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

describe("Normalizer", () => {
  it("extracts core fields from US receipt text", () => {
    const rec = normalizeReceipt(
      "mobile_photo_olive.txt",
      undefined,
      `OLIVE GARDEN
12/20/2026
Subtotal          $42.50
Tax                $6.25
TOTAL             $48.75
Visa ****1234
Invoice #OG-4412`
    );
    assert.equal(rec.source_channel, CaptureChannel.MOBILE_PHOTO);
    assert.equal(rec.merchant, "Olive Garden");
    assert.equal(rec.transaction_date, "2026-12-20");
    assert.equal(rec.subtotal?.amount, "42.50");
    assert.equal(rec.tax?.amount, "6.25");
    assert.equal(rec.total?.amount, "48.75");
    assert.equal(rec.currency, "USD");
    assert.equal(rec.is_refund, false);
    assert.equal(rec.payment_method?.toLowerCase().includes("visa"), true);
    assert.ok(rec.document_quality_score >= 70);
    assert.equal(rec.version_history.length, 1);
  });

  it("handles French EUR invoice terms (Sous-total / TVA / Facture)", () => {
    const rec = normalizeReceipt(
      "email_eu_hotel_facture.txt",
      undefined,
      `Hotel Lumiere Paris
Facture #FR-2091
Date: 15/12/2026
Sous-total            €165.00
TVA                    €16.50
Total                 €181.50 EUR`
    );
    assert.equal(rec.source_channel, CaptureChannel.EMAIL_ATTACHMENT);
    assert.equal(rec.currency, "EUR");
    assert.equal(rec.language, "fr");
    assert.equal(rec.subtotal?.amount, "165.00");
    assert.equal(rec.tax?.amount, "16.50");
    assert.equal(rec.total?.amount, "181.50");
    assert.equal(rec.transaction_ref, "FR-2091");
  });

  it("detects refund / credit memos", () => {
    const rec = normalizeReceipt(
      "pdf_refund_delta.txt",
      CaptureChannel.PDF_UPLOAD,
      `Delta Air Lines
Credit Memo / Refund
Confirmation #DL-7741
Date: 2026-12-18
Total Refund          $85.00`
    );
    assert.equal(rec.is_refund, true);
    assert.equal(rec.total?.amount, "85.00");
    assert.equal(rec.currency, "USD");
  });

  it("builds canonical audit naming paths", () => {
    const rec = normalizeReceipt(
      "photo_starbucks.txt",
      CaptureChannel.MOBILE_PHOTO,
      `Starbucks Coffee\n2026-12-19\nTOTAL $14.50`
    );
    const naming = buildCanonicalNaming(rec, "BETA");
    assert.equal(naming.ledger_folder, "ledger/2026/12/BETA");
    assert.match(naming.canonical_filename, /^2026-12-19_starbucks_14\.50_mobile-photo_BETA\.txt$/);
  });

  it("detects capture channel from filename hints", () => {
    assert.equal(detectChannel("scan_uber.pdf"), CaptureChannel.PDF_UPLOAD);
    assert.equal(detectChannel("email_aws.txt"), CaptureChannel.EMAIL_ATTACHMENT);
    assert.equal(detectChannel("scan_receipt.txt"), CaptureChannel.PAPER_SCAN);
    assert.equal(detectChannel("mobile_photo_lunch.jpg"), CaptureChannel.MOBILE_PHOTO);
  });
});

describe("Matcher", () => {
  it("scores exact and near amounts within tolerance", () => {
    assert.equal(amountScore("48.75", "48.75"), 1.0);
    assert.equal(amountScore("48.78", "48.75", 0.05), 1.0);
    assert.equal(amountScore("10.00", "100.00"), 0.0);
  });

  it("scores date proximity across exact, adjacent, and distant dates", () => {
    assert.equal(dateScore("2026-12-20", "2026-12-20"), 1.0);
    assert.equal(dateScore("2026-12-19", "2026-12-20"), 0.9);
    assert.equal(dateScore("2026-11-01", "2026-12-20"), 0.0);
  });

  it("handles AWS alias and fuzzy merchant names", () => {
    assert.equal(merchantScore("AWS", "Amazon Web Services"), 1.0);
    assert.ok(merchantScore("Starbucks Coffee", "Starbucks") >= 0.85);
  });

  it("penalizes currency mismatches and never auto-accepts refunds", () => {
    const project: Project = {
      id: "prj-1",
      name: "Global Travel",
      code: "TRV",
      department_id: "dept-1",
      budget: makeMoney("5000.00"),
      owner: "Test",
      status: "active",
    };

    const eurRec = normalizeReceipt(
      "eu.txt",
      CaptureChannel.EMAIL_ATTACHMENT,
      `Hotel Lumiere\n2026-12-18\nTOTAL €100.00 EUR`
    );
    const usdExp = makeExpense({
      id: "exp-eur-check",
      project_id: "prj-1",
      description: "Hotel stay",
      merchant_hint: "Hotel Lumiere",
      amount: makeMoney("100.00", "USD"),
      expense_date: "2026-12-18",
    });

    const [score, reasons] = computeMatchScore(eurRec, usdExp, project, DEFAULT_WEIGHTS);
    assert.ok(reasons.some((r) => r.includes("currency mismatch")));
    assert.ok(score < 0.85);

    const refundRec = normalizeReceipt(
      "refund.txt",
      CaptureChannel.PDF_UPLOAD,
      `Delta Air Lines\nCredit Memo / Refund\nConfirmation #DL-7741\nDate: 2026-12-18\nTotal Refund $85.00`
    );
    const deltaExp = makeExpense({
      id: "exp-delta",
      project_id: "prj-1",
      description: "Delta ticket",
      merchant_hint: "Delta Air Lines",
      transaction_ref: "DL-7741",
      amount: makeMoney("85.00", "USD"),
      expense_date: "2026-12-18",
    });
    const match = matchReceiptToExpenses(refundRec, [deltaExp], { "prj-1": project });
    assert.equal(match.confidence, MatchConfidence.HIGH);
    assert.equal(match.suggested_action, "review");
    assert.equal(confidenceFromScore(0.9), MatchConfidence.HIGH);
    assert.equal(confidenceFromScore(0.7), MatchConfidence.MEDIUM);
    assert.equal(confidenceFromScore(0.45), MatchConfidence.LOW);
    assert.equal(confidenceFromScore(0.2), MatchConfidence.NONE);
  });

  it("applies transaction reference bonus", () => {
    const rec = normalizeReceipt(
      "staples.txt",
      CaptureChannel.PDF_UPLOAD,
      `STAPLES\nInvoice #INV-4821\n2026-12-19\nTOTAL $112.99`
    );
    const expNoRef = makeExpense({
      id: "e1",
      description: "Supplies",
      merchant_hint: "Staples",
      amount: makeMoney("112.99"),
      expense_date: "2026-12-16",
    });
    const expWithRef = makeExpense({
      ...expNoRef,
      id: "e2",
      transaction_ref: "INV-4821",
    });
    const [scoreNoRef] = computeMatchScore(rec, expNoRef);
    const [scoreWithRef, reasons] = computeMatchScore(rec, expWithRef);
    assert.ok(scoreWithRef > scoreNoRef);
    assert.ok(reasons.some((r) => r.includes("reference match")));
  });

  it("detects duplicates chronologically (older receipt stays original)", () => {
    const older = normalizeReceipt("r1.txt", CaptureChannel.MOBILE_PHOTO, "Uber\n2026-12-10\nTOTAL $32.40");
    const newer = normalizeReceipt("r2.txt", CaptureChannel.PAPER_SCAN, "Uber\n2026-12-10\nTOTAL $32.40");
    older.created_at = "2026-12-10T10:00:00.000Z";
    newer.created_at = "2026-12-10T12:00:00.000Z";

    // Pass newer first (simulating unshift into queue)
    const count = detectDuplicates([newer, older]);
    assert.equal(count, 1);
    assert.equal(older.duplicate_of, null);
    assert.equal(newer.duplicate_of, older.id);
  });
});

describe("Anomalies & Policies", () => {
  it("flags duplicate, math variance, refund, currency, policy limit, split, missing receipt, and budget overrun", () => {
    const rOrig = normalizeReceipt("s1.txt", CaptureChannel.MOBILE_PHOTO, "Acme Corp\n2026-12-15\nSubtotal $180.00\nTax $20.00\nTOTAL $200.00");
    const rDup = normalizeReceipt("s2.txt", CaptureChannel.MOBILE_PHOTO, "Acme Corp\n2026-12-15\nSubtotal $180.00\nTax $20.00\nTOTAL $200.00");
    rOrig.created_at = "2026-12-15T08:00:00.000Z";
    rDup.created_at = "2026-12-15T09:00:00.000Z";

    const rSplit = normalizeReceipt("s3.txt", CaptureChannel.MOBILE_PHOTO, "Acme Corp\n2026-12-16\nTOTAL $190.00");
    const rVariance = normalizeReceipt("v1.txt", CaptureChannel.PAPER_SCAN, "Bad Math Co\n2026-12-15\nSubtotal $100.00\nTax $10.00\nTOTAL $140.00");
    const rRefund = normalizeReceipt("ref.txt", CaptureChannel.PDF_UPLOAD, "Airlines\nRefund\n2026-12-15\nTOTAL $75.00");
    const rEur = normalizeReceipt("eu.txt", CaptureChannel.EMAIL_ATTACHMENT, "Hotel Paris\n2026-12-15\nTOTAL €420.00 EUR");

    const receipts = [rOrig, rDup, rSplit, rVariance, rRefund, rEur];
    detectDuplicates(receipts);

    const expenses: Expense[] = [
      makeExpense({
        id: "e-missing",
        project_id: "prj-a",
        description: "Uncovered expense",
        merchant_hint: "Big Vendor",
        amount: makeMoney("450.00"),
        expense_date: "2026-12-15",
      }),
    ];

    const policies: ExpensePolicy[] = [
      {
        id: "pol-test",
        name: "Test Policy",
        max_amount: makeMoney("350.00"),
        require_receipt_above: makeMoney("50.00"),
        allowed_currencies: ["USD"],
        auto_approve_high_confidence_below: makeMoney("100.00"),
        active: true,
      },
    ];

    const budgets: Budget[] = [
      {
        id: "bgt-test",
        name: "December Global",
        scope_type: "global",
        scope_id: null,
        period: "2026-12",
        limit_amount: makeMoney("400.00"),
        alert_threshold_pct: 80,
        created_at: new Date().toISOString(),
      },
    ];

    const alerts = detectAnomalies({ receipts, expenses, policies, budgets });
    const codes = new Set(alerts.map((a) => a.rule_code));
    assert.ok(codes.has("DUPLICATE_RECEIPT"));
    assert.ok(codes.has("INCONSISTENT_TOTAL"));
    assert.ok(codes.has("REFUND_OR_REVERSAL"));
    assert.ok(codes.has("UNEXPECTED_CURRENCY"));
    assert.ok(codes.has("POLICY_MAX_AMOUNT"));
    assert.ok(codes.has("MISSING_RECEIPT"));
    assert.ok(codes.has("POSSIBLE_SPLIT_TRANSACTION"));
    assert.ok(codes.has("BUDGET_THRESHOLD_EXCEEDED"));
  });
});

describe("Analytics & Exports", () => {
  it("computes consistent analytics totals and neutralizes CSV/HTML exports", () => {
    const state = runDemo();
    const departments: Department[] = state.departments;
    const analytics = computeAnalytics({
      receipts: state.receipts,
      expenses: state.expenses,
      projects: state.projects,
      departments,
      budgets: state.budgets,
      anomalies: state.anomalies,
    });

    assert.equal(analytics.totals.receipt_count, 9);
    assert.equal(analytics.totals.expense_count, 7);
    assert.ok(analytics.monthly_trend.length >= 2);
    assert.ok(analytics.tax_summary.length >= 1);
    assert.ok(analytics.reconciliation_funnel.some((s) => s.stage === "Processed" && s.count === 9));

    // Inject formula and HTML payloads on a cloned receipt to verify sanitization
    const injected = {
      ...state,
      receipts: [
        {
          ...state.receipts[0],
          merchant: '=SUM(1+1)<script>alert("x")</script>',
          status: ReceiptStatus.MATCHED,
        },
        ...state.receipts.slice(1),
      ],
    };

    const csv = exportAuditCsv(injected);
    assert.ok(csv.startsWith("\uFEFF"));
    assert.ok(csv.includes(`"'=SUM(1+1)<script>alert(""x"")</script>"`));

    const taxCsv = exportTaxCsv(injected);
    assert.ok(taxCsv.includes("Subtotal"));

    const excCsv = exportExceptionsCsv(state);
    assert.ok(excCsv.includes("Rule Code"));

    const manifest = exportNamingManifest(state);
    assert.equal(manifest.total_files, 9);

    const html = exportPrintableReportHtml(injected);
    assert.ok(!html.includes('<script>alert("x")</script>'));
    assert.ok(html.includes("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;"));
  });
});
