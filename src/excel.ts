/**
 * Native Multi-Sheet Excel (.xlsx) Export Engine for ReceiptFlow Infinity.
 * Generates formatted, audit-ready workbooks with formula-injection neutralization.
 */

import ExcelJS from "exceljs";
import type { LedgerState } from "./engine.js";

function safeCell(value: unknown): string | number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const raw = value === null || value === undefined ? "" : String(value);
  return /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
}

function styleHeader(sheet: ExcelJS.Worksheet): void {
  const row = sheet.getRow(1);
  row.font = { bold: true, color: { argb: "FFC8A96B" }, size: 11 };
  row.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF0A0F18" },
  };
  row.alignment = { vertical: "middle", horizontal: "left" };
  row.height = 24;
  sheet.views = [{ state: "frozen", ySplit: 1 }];
}

function autoWidth(sheet: ExcelJS.Worksheet, max = 44): void {
  sheet.columns.forEach((col) => {
    let width = 12;
    if (col.eachCell) {
      col.eachCell({ includeEmpty: false }, (cell) => {
        const len = String(cell.value ?? "").length + 3;
        if (len > width) width = len;
      });
    }
    col.width = Math.min(max, width);
  });
}

export async function generateWorkbookBuffer(state: LedgerState): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "ReceiptFlow Infinity · Cloud Dynasty";
  wb.created = new Date();

  const projMap = new Map(state.projects.map((p) => [p.id, p]));
  const deptMap = new Map(state.departments.map((d) => [d.id, d]));

  // 1. Summary
  const sumSheet = wb.addWorksheet("Summary");
  sumSheet.addRow(["Metric", "Value"]);
  const t = state.analytics.totals;
  const summaryRows: Array<[string, string | number]> = [
    ["Platform", "Cloud Dynasty · ReceiptFlow Infinity"],
    ["Generated At", new Date().toISOString()],
    ["Run ID", state.report.run_id],
    ["Total Expenses Amount", Number(t.total_expenses_amount)],
    ["Total Receipts Amount", Number(t.total_receipts_amount)],
    ["Reconciled Amount", Number(t.reconciled_amount)],
    ["Total Tax Captured", Number(t.total_tax_captured)],
    ["Expense Count", t.expense_count],
    ["Receipt Count", t.receipt_count],
    ["Reconciled Count", t.reconciled_count],
    ["Unmatched Count", t.unmatched_count],
    ["Pending Approvals", t.pending_approvals],
    ["Reconciliation Rate (%)", t.reconciliation_rate_pct],
    ["Open Anomaly Flags", t.open_anomalies],
    ["Average Document Quality (%)", t.avg_document_quality],
    ["Closed Financial Periods", state.periods.filter((p) => p.status === "closed").length],
  ];
  for (const r of summaryRows) sumSheet.addRow([safeCell(r[0]), safeCell(r[1])]);
  styleHeader(sumSheet);
  autoWidth(sumSheet, 50);

  // 2. Audit Ledger (Receipts)
  const recSheet = wb.addWorksheet("Audit Ledger");
  recSheet.addRow([
    "Canonical Filename", "Ledger Folder", "Original Filename", "Channel",
    "Merchant", "Category", "Date", "Subtotal", "Tax", "Total", "Currency",
    "Language", "Refund", "Payment Method", "Ref #", "Quality Score",
    "Status", "Approval", "Confidence", "Match Score", "Expense ID",
    "Project Code", "Duplicate Of", "Extraction Method", "Match Reasons",
  ]);
  for (const r of state.receipts) {
    const proj = r.matched_project_id ? projMap.get(r.matched_project_id) : null;
    recSheet.addRow([
      safeCell(r.canonical_filename),
      safeCell(r.ledger_folder),
      safeCell(r.original_filename ?? ""),
      safeCell(r.source_channel),
      safeCell(r.merchant ?? ""),
      safeCell(r.category ?? ""),
      safeCell(r.transaction_date ?? ""),
      r.subtotal ? Number(r.subtotal.amount) : "",
      r.tax ? Number(r.tax.amount) : "",
      r.total ? Number(r.total.amount) : "",
      safeCell(r.currency),
      safeCell(r.language),
      r.is_refund ? "YES" : "NO",
      safeCell(r.payment_method ?? ""),
      safeCell(r.transaction_ref ?? ""),
      r.document_quality_score,
      safeCell(r.status),
      safeCell(r.approval_status),
      safeCell(r.match_confidence),
      Number(r.match_score.toFixed(4)),
      safeCell(r.matched_expense_id ?? ""),
      safeCell(proj?.code ?? "UNASSIGNED"),
      safeCell(r.duplicate_of ?? ""),
      safeCell(r.extraction_method),
      safeCell(r.match_reasons.join("; ")),
    ]);
  }
  styleHeader(recSheet);
  autoWidth(recSheet);

  // 3. Expenses & Coverage
  const expSheet = wb.addWorksheet("Expenses");
  expSheet.addRow([
    "Expense ID", "Description", "Merchant Hint", "Project", "Department",
    "Date", "Category", "Currency", "Amount", "Linked Receipts", "Linked Total",
    "Coverage Status", "Approval", "Reimbursement", "Recurring", "Ref #",
  ]);
  for (const e of state.expenses) {
    const proj = e.project_id ? projMap.get(e.project_id) : null;
    const dept = e.department_id ? deptMap.get(e.department_id) : null;
    const cov = state.expense_coverage[e.id];
    expSheet.addRow([
      safeCell(e.id),
      safeCell(e.description),
      safeCell(e.merchant_hint ?? ""),
      safeCell(proj?.code ?? "UNASSIGNED"),
      safeCell(dept?.code ?? "—"),
      safeCell(e.expense_date),
      safeCell(e.category ?? "General"),
      safeCell(e.amount.currency),
      Number(e.amount.amount),
      cov?.linked_receipt_count ?? 0,
      cov ? Number(cov.linked_total) : 0,
      safeCell(cov?.coverage_state ?? "missing"),
      safeCell(e.approval_status),
      safeCell(e.reimbursement_status),
      e.is_recurring ? "YES" : "NO",
      safeCell(e.transaction_ref ?? ""),
    ]);
  }
  styleHeader(expSheet);
  autoWidth(expSheet);

  // 4. Tax Summary
  const taxSheet = wb.addWorksheet("Tax Summary");
  taxSheet.addRow(["Currency", "Captured Tax Total", "Receipts with Tax"]);
  for (const row of state.analytics.tax_summary) {
    taxSheet.addRow([safeCell(row.currency), Number(row.tax_total), row.receipt_count]);
  }
  taxSheet.addRow([]);
  taxSheet.addRow(["Date", "Merchant", "Currency", "Subtotal", "Tax", "Total", "Ref #", "Canonical Filename"]);
  for (const r of state.receipts.filter((x) => x.status !== "rejected")) {
    taxSheet.addRow([
      safeCell(r.transaction_date ?? ""),
      safeCell(r.merchant ?? ""),
      safeCell(r.currency),
      r.subtotal ? Number(r.subtotal.amount) : "",
      r.tax ? Number(r.tax.amount) : 0,
      r.total ? Number(r.total.amount) : "",
      safeCell(r.transaction_ref ?? ""),
      safeCell(r.canonical_filename),
    ]);
  }
  styleHeader(taxSheet);
  autoWidth(taxSheet);

  // 5. Exceptions & Anomalies
  const anmSheet = wb.addWorksheet("Exceptions");
  anmSheet.addRow(["ID", "Severity", "Rule Code", "Status", "Title", "Description", "Receipt ID", "Expense ID"]);
  for (const a of state.anomalies) {
    anmSheet.addRow([
      safeCell(a.id),
      safeCell(a.severity),
      safeCell(a.rule_code),
      safeCell(a.status),
      safeCell(a.title),
      safeCell(a.description),
      safeCell(a.receipt_id ?? ""),
      safeCell(a.expense_id ?? ""),
    ]);
  }
  styleHeader(anmSheet);
  autoWidth(anmSheet, 56);

  // 6. Budgets
  const bgtSheet = wb.addWorksheet("Budgets");
  bgtSheet.addRow(["Budget Name", "Scope", "Period", "Spent", "Limit", "Utilization (%)", "Alert Threshold (%)"]);
  for (const b of state.analytics.budget_utilization) {
    bgtSheet.addRow([
      safeCell(b.name),
      safeCell(b.scope_type),
      safeCell(b.period),
      b.spent,
      b.limit,
      b.pct,
      b.alert_threshold_pct,
    ]);
  }
  styleHeader(bgtSheet);
  autoWidth(bgtSheet);

  // 7. Audit Logs
  const logSheet = wb.addWorksheet("Audit Logs");
  logSheet.addRow(["Timestamp", "Actor", "Role", "Action", "Entity Type", "Entity ID", "Summary"]);
  for (const l of state.audit_logs) {
    logSheet.addRow([
      safeCell(l.timestamp),
      safeCell(l.actor),
      safeCell(l.role),
      safeCell(l.action),
      safeCell(l.entity_type),
      safeCell(l.entity_id),
      safeCell(l.summary),
    ]);
  }
  styleHeader(logSheet);
  autoWidth(logSheet, 56);

  const raw = await wb.xlsx.writeBuffer();
  return Buffer.from(raw);
}
