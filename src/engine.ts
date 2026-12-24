/**
 * ReceiptFlow Infinity — orchestration engine & enterprise ledger state manager.
 * Preserves all existing ReceiptFlow Reconcile functions and extends them with
 * departments, budgets, policies, anomalies, automation rules, notifications,
 * audit logs, document version tracking, run history, and full reporting.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isGeminiConfigured } from "./ai.js";
import { AnalyticsSnapshot, computeAnalytics } from "./analytics.js";
import { detectAnomalies } from "./anomalies.js";
import {
  DEFAULT_WEIGHTS,
  computeMatchScore,
  confidenceFromScore,
  detectDuplicates,
  reconcile,
} from "./matcher.js";
import {
  AnomalyAlert,
  ApprovalStatus,
  AuditLogEntry,
  AutomationRule,
  BRAND_LABEL,
  Budget,
  CaptureChannel,
  Department,
  Expense,
  ExpenseCoverage,
  ExpensePolicy,
  FinancialPeriod,
  IntegrationConnector,
  MatchConfidence,
  MatchWeights,
  NormalizedReceipt,
  NotificationItem,
  Project,
  ReceiptStatus,
  ReconciliationReport,
  ReconciliationRunRecord,
  makeMoney,
} from "./models.js";
import { DEFAULT_ORG_ID } from "./auth.js";
import {
  assessDocumentQuality,
  batchNormalize,
  buildCanonicalNaming,
  detectChannel,
  extractPdfTextFromBase64,
  normalizeMerchant,
  normalizeReceipt,
} from "./normalizer.js";

function dateDaysAgo(days: number): Date {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d;
}

function formatIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function formatUsDate(d: Date, shortYear = false): string {
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const yyyy = shortYear ? String(d.getUTCFullYear()).slice(-2) : String(d.getUTCFullYear());
  return `${mm}/${dd}/${yyyy}`;
}

function formatDmyDate(d: Date): string {
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${d.getUTCFullYear()}`;
}

function formatMonthDate(d: Date): string {
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, "0")}, ${d.getUTCFullYear()}`;
}

export function loadDemoDepartments(): Department[] {
  return [
    { id: "dept-consulting", name: "Client Consulting", code: "CONS", budget: makeMoney("3500.00"), lead: "Elena Vance" },
    { id: "dept-ops", name: "Internal Operations", code: "OPS", budget: makeMoney("2000.00"), lead: "Marcus Reid" },
    { id: "dept-eng", name: "Platform Engineering", code: "ENG", budget: makeMoney("4000.00"), lead: "Priya Nair" },
  ];
}

export function loadDemoProjects(): Project[] {
  return [
    { id: "prj-alpha", name: "Alpha Consulting Engagement", code: "ALPHA", department_id: "dept-consulting", budget: makeMoney("2500.00"), owner: "Elena Vance", status: "active" },
    { id: "prj-beta", name: "Beta Internal Ops", code: "BETA", department_id: "dept-ops", budget: makeMoney("1200.00"), owner: "Marcus Reid", status: "active" },
    { id: "prj-gamma", name: "Gamma Platform", code: "GAMMA", department_id: "dept-eng", budget: makeMoney("1800.00"), owner: "Priya Nair", status: "active" },
  ];
}

export function loadDemoExpenses(): Expense[] {
  const now = new Date().toISOString();
  return [
    {
      id: "exp-001",
      project_id: "prj-alpha",
      department_id: "dept-consulting",
      description: "Client lunch – downtown",
      amount: makeMoney("48.75"),
      tax_amount: makeMoney("6.25"),
      expense_date: formatIsoDate(dateDaysAgo(2)),
      merchant_hint: "Olive Garden",
      transaction_ref: null,
      category: "Meals",
      status: "open",
      approval_status: ApprovalStatus.PENDING,
      reimbursement_status: "pending",
      is_recurring: false,
      created_at: now,
    },
    {
      id: "exp-002",
      project_id: "prj-alpha",
      department_id: "dept-consulting",
      description: "Uber to airport",
      amount: makeMoney("32.40"),
      tax_amount: makeMoney("3.50"),
      expense_date: formatIsoDate(dateDaysAgo(5)),
      merchant_hint: "Uber",
      transaction_ref: null,
      category: "Travel",
      status: "open",
      approval_status: ApprovalStatus.PENDING,
      reimbursement_status: "pending",
      is_recurring: false,
      created_at: now,
    },
    {
      id: "exp-003",
      project_id: "prj-beta",
      department_id: "dept-ops",
      description: "Office supplies",
      amount: makeMoney("112.99"),
      tax_amount: makeMoney("0.00"),
      expense_date: formatIsoDate(dateDaysAgo(1)),
      merchant_hint: "Staples",
      transaction_ref: "INV-4821",
      category: "Supplies",
      status: "open",
      approval_status: ApprovalStatus.PENDING,
      reimbursement_status: "none",
      is_recurring: false,
      created_at: now,
    },
    {
      id: "exp-004",
      project_id: "prj-beta",
      department_id: "dept-ops",
      description: "Coffee meeting",
      amount: makeMoney("14.50"),
      tax_amount: makeMoney("2.35"),
      expense_date: formatIsoDate(dateDaysAgo(3)),
      merchant_hint: "Starbucks",
      transaction_ref: null,
      category: "Meals",
      status: "open",
      approval_status: ApprovalStatus.PENDING,
      reimbursement_status: "pending",
      is_recurring: false,
      created_at: now,
    },
    {
      id: "exp-005",
      project_id: "prj-gamma",
      department_id: "dept-eng",
      description: "Cloud hosting invoice",
      amount: makeMoney("249.00"),
      tax_amount: makeMoney("0.00"),
      expense_date: formatIsoDate(dateDaysAgo(7)),
      merchant_hint: "Amazon Web Services",
      transaction_ref: "1234-5678-9012",
      category: "Software",
      status: "open",
      approval_status: ApprovalStatus.PENDING,
      reimbursement_status: "none",
      is_recurring: true,
      created_at: now,
    },
    {
      id: "exp-006",
      project_id: "prj-alpha",
      department_id: "dept-consulting",
      description: "Executive hotel stay — NYC summit",
      amount: makeMoney("420.00"),
      tax_amount: makeMoney("48.00"),
      expense_date: formatIsoDate(dateDaysAgo(9)),
      merchant_hint: "Marriott",
      transaction_ref: "CONF-88412",
      category: "Lodging",
      status: "open",
      approval_status: ApprovalStatus.PENDING,
      reimbursement_status: "pending",
      is_recurring: false,
      created_at: now,
    },
    {
      id: "exp-007",
      project_id: "prj-gamma",
      department_id: "dept-eng",
      description: "Prior month CI/CD compute",
      amount: makeMoney("310.00"),
      tax_amount: makeMoney("0.00"),
      expense_date: formatIsoDate(dateDaysAgo(34)),
      merchant_hint: "Amazon Web Services",
      transaction_ref: "INV-99021",
      category: "Software",
      status: "open",
      approval_status: ApprovalStatus.APPROVED,
      reimbursement_status: "none",
      is_recurring: true,
      created_at: now,
    },
  ];
}

export function loadDemoBudgets(): Budget[] {
  const period = formatIsoDate(dateDaysAgo(0)).slice(0, 7);
  const now = new Date().toISOString();
  return [
    { id: "bgt-alpha", name: "Alpha Consulting Monthly", scope_type: "project", scope_id: "prj-alpha", period, limit_amount: makeMoney("600.00"), alert_threshold_pct: 80, created_at: now },
    { id: "bgt-beta", name: "Beta Ops Supplies & Meals", scope_type: "project", scope_id: "prj-beta", period, limit_amount: makeMoney("400.00"), alert_threshold_pct: 80, created_at: now },
    { id: "bgt-gamma", name: "Gamma Cloud Budget", scope_type: "department", scope_id: "dept-eng", period, limit_amount: makeMoney("500.00"), alert_threshold_pct: 75, created_at: now },
    { id: "bgt-meals", name: "Meals Category Cap", scope_type: "category", scope_id: "Meals", period, limit_amount: makeMoney("100.00"), alert_threshold_pct: 60, created_at: now },
  ];
}

export function loadDemoPolicies(): ExpensePolicy[] {
  return [
    {
      id: "pol-default",
      name: "Standard Corporate Spend Policy",
      max_amount: makeMoney("350.00"),
      require_receipt_above: makeMoney("25.00"),
      allowed_currencies: ["USD"],
      auto_approve_high_confidence_below: makeMoney("150.00"),
      active: true,
    },
  ];
}

export function loadDemoAutomations(): AutomationRule[] {
  return [
    {
      id: "auto-1",
      name: "Auto-normalize on upload",
      trigger: "receipt.uploaded",
      condition: "All capture channels",
      action: "Extract fields, assign canonical filename, score document quality",
      enabled: true,
      runs_count: 9,
      last_run_at: new Date().toISOString(),
    },
    {
      id: "auto-2",
      name: "High-confidence policy auto-approval",
      trigger: "match.completed",
      condition: "Score >= 85% and amount <= policy auto-approve limit and no open flags",
      action: "Mark approval status as Auto-Approved",
      enabled: false,
      runs_count: 0,
      last_run_at: null,
    },
    {
      id: "auto-3",
      name: "Duplicate & exception alert routing",
      trigger: "anomaly.detected",
      condition: "Severity is High or Duplicate rule matched",
      action: "Create exception flag and notify Finance Reviewer",
      enabled: true,
      runs_count: 4,
      last_run_at: new Date().toISOString(),
    },
    {
      id: "auto-4",
      name: "Budget threshold watch",
      trigger: "expense.changed",
      condition: "Budget consumption >= configured alert %",
      action: "Generate budget warning notification",
      enabled: true,
      runs_count: 1,
      last_run_at: new Date().toISOString(),
    },
    {
      id: "auto-5",
      name: "Missing receipt reminder",
      trigger: "reconcile.completed",
      condition: "Open expense >= policy receipt threshold with no linked receipt",
      action: "Flag missing receipt alert for owner follow-up",
      enabled: true,
      runs_count: 1,
      last_run_at: new Date().toISOString(),
    },
  ];
}

export function getIntegrationCatalog(): IntegrationConnector[] {
  const geminiReady = isGeminiConfigured();
  return [
    {
      id: "int-gemini",
      name: "Gemini AI Document Intelligence",
      category: "AI & OCR",
      status: geminiReady ? "connected" : "requires_config",
      env_keys: ["GEMINI_API_KEY"],
      description: "Multimodal receipt/invoice extraction and grounded natural-language financial assistant (gemini-helium).",
    },
    {
      id: "int-postgres",
      name: "PostgreSQL / Cloud SQL",
      category: "Database",
      status: process.env.DATABASE_URL ? "connected" : "requires_config",
      env_keys: ["DATABASE_URL"],
      description: "Replace atomic JSON ledger persistence with hosted relational PostgreSQL storage.",
    },
    {
      id: "int-gmail",
      name: "Gmail & Outlook Receipt Sync",
      category: "Email Intake",
      status: "requires_config",
      env_keys: ["GOOGLE_OAUTH_CLIENT_ID", "MS_GRAPH_CLIENT_ID"],
      description: "OAuth-based inbox polling for PDF invoices and emailed receipts.",
    },
    {
      id: "int-drive",
      name: "Google Drive Archival",
      category: "Cloud Storage",
      status: "requires_config",
      env_keys: ["GOOGLE_DRIVE_FOLDER_ID"],
      description: "Sync canonically renamed receipts directly into ledger/{YYYY}/{MM}/{PROJECT}/ folders.",
    },
    {
      id: "int-quickbooks",
      name: "QuickBooks / Xero ERP",
      category: "Accounting",
      status: "requires_config",
      env_keys: ["ERP_CLIENT_ID", "ERP_CLIENT_SECRET"],
      description: "Two-way journal entry push and chart-of-accounts synchronization.",
    },
    {
      id: "int-plaid",
      name: "Plaid Bank & Card Feeds",
      category: "Banking",
      status: "requires_config",
      env_keys: ["PLAID_CLIENT_ID", "PLAID_SECRET"],
      description: "Automated bank statement import for live receipt-to-transaction matching.",
    },
    {
      id: "int-slack",
      name: "Slack / Microsoft Teams Alerts",
      category: "Notifications",
      status: process.env.SLACK_WEBHOOK_URL ? "connected" : "requires_config",
      env_keys: ["SLACK_WEBHOOK_URL"],
      description: "Deliver approval requests, duplicate alerts, and budget warnings to finance channels.",
    },
  ];
}

export function loadDemoReceiptTexts(): Array<[string, string]> {
  const today = dateDaysAgo(0);
  const d1 = formatUsDate(dateDaysAgo(2));
  const d2 = formatIsoDate(dateDaysAgo(5));
  const d3 = formatMonthDate(dateDaysAgo(1));
  const d4 = formatUsDate(dateDaysAgo(3), true);
  const d5 = formatDmyDate(dateDaysAgo(7));
  const d6 = formatUsDate(dateDaysAgo(4));
  const d7 = formatIsoDate(dateDaysAgo(6));

  return [
    [
      "mobile_photo_olive.txt",
      `OLIVE GARDEN
123 Main Street
Thank you for dining with us!

${d1}
Server: Maria

Subtotal          $42.50
Tax                $6.25
TOTAL             $48.75

Visa ****1234
`,
    ],
    [
      "scan_uber.txt",
      `Uber
Trip receipt

${d2}
From: 100 Market St
To: SFO Terminal 2

Fare               $28.90
Taxes & Fees        $3.50
Total              $32.40

Paid with Visa
`,
    ],
    [
      "pdf_staples.txt",
      `STAPLES
Invoice #INV-4821

Date: ${d3}

Item                  Qty    Price
Printer Paper 5pk      2    $24.99
USB-C Hub              1    $49.99
Desk Organizer         1    $13.02

Subtotal                    $112.99
Tax                           $0.00
TOTAL                       $112.99
`,
    ],
    [
      "photo_starbucks.txt",
      `Starbucks Coffee
#4829

${d4}
Grande Latte          $5.75
Croissant             $3.95
Bottled Water         $2.45
Tax                   $2.35
TOTAL                $14.50

Thank you!
`,
    ],
    [
      "email_aws.txt",
      `Amazon Web Services, Inc.
Invoice

Invoice Date: ${d5}
Account: 1234-5678-9012

Service Period Charges
EC2 Compute               $180.00
S3 Storage                 $45.00
Data Transfer              $24.00

Total Amount Due         $249.00 USD
`,
    ],
    [
      "noise_unmatched.txt",
      `RANDOM HARDWARE STORE
${formatUsDate(today)}
Screwdriver set
TOTAL $19.99
Cash
`,
    ],
    [
      "email_eu_hotel_facture.txt",
      `Hotel Lumiere Paris
Facture #FR-2091

Date: ${d6}
Sous-total            €165.00
TVA                    €16.50
Total                 €181.50 EUR
`,
    ],
    [
      "pdf_refund_delta.txt",
      `Delta Air Lines
Credit Memo / Refund
Confirmation #DL-7741

Date: ${d7}
Ticket adjustment
Total Refund          $85.00
`,
    ],
    [
      "scan_math_variance.txt",
      `Summit Catering Co
${formatUsDate(dateDaysAgo(2))}
Subtotal          $120.00
Tax                $12.00
TOTAL             $165.00
Visa ****8891
`,
    ],
  ];
}

export interface DemoSummary {
  brand: string;
  receipts_processed: number;
  matched_high: number;
  partial: number;
  unmatched: number;
  verified: number;
  rejected: number;
  duplicates: number;
  open_anomalies: number;
  total_receipt_value: string;
  reconciled_value: string;
  coverage_pct: number;
  run_id: string;
  artifacts: {
    normalized_receipts: string;
    report: string;
    samples: string;
  };
  per_receipt: Array<{
    file: string | null;
    canonical_filename: string;
    ledger_folder: string;
    merchant: string | null;
    total: string | null;
    date: string | null;
    status: string;
    score: number;
    confidence: string;
    matched_expense: string | null;
    reasons: string[];
  }>;
}

export interface LedgerState {
  org_id: string;
  receipts: NormalizedReceipt[];
  expenses: Expense[];
  projects: Project[];
  departments: Department[];
  budgets: Budget[];
  policies: ExpensePolicy[];
  periods: FinancialPeriod[];
  expense_coverage: Record<string, ExpenseCoverage>;
  anomalies: AnomalyAlert[];
  automations: AutomationRule[];
  audit_logs: AuditLogEntry[];
  notifications: NotificationItem[];
  run_history: ReconciliationRunRecord[];
  report: ReconciliationReport;
  summary: DemoSummary;
  analytics: AnalyticsSnapshot;
  integrations: IntegrationConnector[];
  ai_enabled: boolean;
  minScore: number;
  amountTolerance?: number;
  weights: MatchWeights;
}

const DEMO_DIR = path.resolve(process.cwd(), "demo");
const DATA_DIR = process.env.VERCEL
  ? path.join("/tmp", "receiptflow-data")
  : DEMO_DIR;
const RECEIPTS_FILE = path.join(DATA_DIR, "normalized_receipts.json");
const REPORT_FILE = path.join(DATA_DIR, "reconciliation_report.json");
const SUMMARY_FILE = path.join(DATA_DIR, "demo_summary.json");
const STATE_FILE = path.join(DATA_DIR, "infinity_state.json");

let currentState: LedgerState | null = null;

function pushAudit(
  state: LedgerState,
  entry: Omit<AuditLogEntry, "id" | "timestamp">
): void {
  state.audit_logs.unshift({
    id: `log-${crypto.randomUUID().slice(0, 8)}`,
    timestamp: new Date().toISOString(),
    ...entry,
  });
  if (state.audit_logs.length > 250) state.audit_logs.length = 250;
}

function pushNotification(
  state: LedgerState,
  item: Omit<NotificationItem, "id" | "read" | "created_at">
): void {
  // Avoid exact title spam
  const exists = state.notifications.some(
    (n) => !n.read && n.title === item.title && n.entity_id === item.entity_id
  );
  if (exists) return;
  state.notifications.unshift({
    id: `ntf-${crypto.randomUUID().slice(0, 8)}`,
    read: false,
    created_at: new Date().toISOString(),
    ...item,
  });
  if (state.notifications.length > 100) state.notifications.length = 100;
}

function appendVersion(rec: NormalizedReceipt, actor: string, reason: string): void {
  const nextVer = (rec.version_history?.length ?? 0) + 1;
  rec.version_history = [
    ...(rec.version_history ?? []),
    {
      version: nextVer,
      timestamp: new Date().toISOString(),
      actor,
      reason,
      merchant: rec.merchant,
      transaction_date: rec.transaction_date,
      total_amount: rec.total?.amount ?? null,
      currency: rec.currency,
      status: rec.status,
      matched_expense_id: rec.matched_expense_id,
    },
  ].slice(-25);
}

export function applyCanonicalNames(receipts: NormalizedReceipt[], projects: Project[]): void {
  const projMap = new Map(projects.map((p) => [p.id, p]));
  for (const r of receipts) {
    const code = r.matched_project_id ? projMap.get(r.matched_project_id)?.code : null;
    const naming = buildCanonicalNaming(r, code);
    r.canonical_filename = naming.canonical_filename;
    r.ledger_folder = naming.ledger_folder;
  }
}

export function buildSummary(
  receipts: NormalizedReceipt[],
  expenses: Expense[],
  anomalies: AnomalyAlert[],
  report: ReconciliationReport
): DemoSummary {
  let totalValue = 0;
  let reconciledValue = 0;
  for (const r of receipts) {
    if (r.status === ReceiptStatus.REJECTED) continue;
    const val = r.total ? Number(r.total.amount) : 0;
    if (Number.isFinite(val)) {
      totalValue += val;
      if (r.status === ReceiptStatus.MATCHED || r.status === ReceiptStatus.VERIFIED) {
        reconciledValue += val;
      }
    }
  }
  const matchedExpenseIds = new Set(
    receipts
      .filter(
        (r) =>
          r.matched_expense_id &&
          (r.status === ReceiptStatus.MATCHED ||
            r.status === ReceiptStatus.VERIFIED ||
            r.status === ReceiptStatus.PARTIAL)
      )
      .map((r) => r.matched_expense_id!)
  );
  const coveragePct =
    expenses.length > 0 ? Math.round((matchedExpenseIds.size / expenses.length) * 100) : 0;

  return {
    brand: BRAND_LABEL,
    receipts_processed: report.receipts_processed,
    matched_high: report.high_confidence,
    partial: report.partial,
    unmatched: report.unmatched,
    verified: report.verified,
    rejected: report.rejected,
    duplicates: report.duplicates,
    open_anomalies: anomalies.filter((a) => a.status === "open").length,
    total_receipt_value: totalValue.toFixed(2),
    reconciled_value: reconciledValue.toFixed(2),
    coverage_pct: coveragePct,
    run_id: report.run_id,
    artifacts: {
      normalized_receipts: path.relative(process.cwd(), RECEIPTS_FILE),
      report: path.relative(process.cwd(), REPORT_FILE),
      samples: path.relative(process.cwd(), path.join(DEMO_DIR, "sample_receipts")),
    },
    per_receipt: receipts.map((r) => ({
      file: r.original_filename,
      canonical_filename: r.canonical_filename,
      ledger_folder: r.ledger_folder,
      merchant: r.merchant,
      total: r.total ? r.total.amount : null,
      date: r.transaction_date,
      status: r.status,
      score: r.match_score,
      confidence: r.match_confidence,
      matched_expense: r.matched_expense_id,
      reasons: r.match_reasons,
    })),
  };
}

function applyAutomationRules(state: LedgerState): void {
  const activePolicies = state.policies.filter((p) => p.active);
  const autoApproveRule = state.automations.find((a) => a.id === "auto-2" && a.enabled);
  const anomalyRule = state.automations.find((a) => a.id === "auto-3" && a.enabled);
  const budgetRule = state.automations.find((a) => a.id === "auto-4" && a.enabled);
  const missingRule = state.automations.find((a) => a.id === "auto-5" && a.enabled);
  const now = new Date().toISOString();

  if (autoApproveRule) {
    const limit = activePolicies[0]?.auto_approve_high_confidence_below
      ? Number(activePolicies[0].auto_approve_high_confidence_below.amount)
      : 150;
    let count = 0;
    for (const r of state.receipts) {
      const hasOpenHighFlag = state.anomalies.some(
        (a) => a.status === "open" && a.receipt_id === r.id && a.severity === "high"
      );
      if (
        r.status === ReceiptStatus.MATCHED &&
        r.match_confidence === MatchConfidence.HIGH &&
        !r.is_refund &&
        !hasOpenHighFlag &&
        r.total &&
        Number(r.total.amount) <= limit &&
        r.approval_status === ApprovalStatus.PENDING
      ) {
        r.approval_status = ApprovalStatus.AUTO_APPROVED;
        r.status = ReceiptStatus.VERIFIED;
        appendVersion(r, "Automation Engine", "Auto-approved under policy threshold");
        count += 1;
      }
    }
    if (count > 0) {
      autoApproveRule.runs_count += count;
      autoApproveRule.last_run_at = now;
      pushAudit(state, {
        actor: "Automation Engine",
        role: "system",
        action: "automation.auto_approve",
        entity_type: "receipt",
        entity_id: "batch",
        summary: `Auto-approved ${count} high-confidence receipt${count > 1 ? "s" : ""} under policy limit.`,
      });
    }
  }

  if (anomalyRule) {
    const highFlags = state.anomalies.filter((a) => a.status === "open" && a.severity === "high");
    for (const flag of highFlags.slice(0, 6)) {
      pushNotification(state, {
        title: flag.title,
        message: flag.description,
        severity: "error",
        entity_type: flag.receipt_id ? "receipt" : "anomaly",
        entity_id: flag.receipt_id ?? flag.id,
      });
    }
  }

  if (budgetRule) {
    for (const flag of state.anomalies.filter(
      (a) => a.status === "open" && a.rule_code === "BUDGET_THRESHOLD_EXCEEDED"
    )) {
      pushNotification(state, {
        title: flag.title,
        message: flag.description,
        severity: "warning",
        entity_type: "budget",
        entity_id: flag.id,
      });
    }
  }

  if (missingRule) {
    const missing = state.anomalies.filter((a) => a.status === "open" && a.rule_code === "MISSING_RECEIPT");
    if (missing.length > 0) {
      pushNotification(state, {
        title: `${missing.length} missing receipt${missing.length > 1 ? "s" : ""} above policy limit`,
        message: missing.map((m) => m.description).slice(0, 2).join(" "),
        severity: "warning",
        entity_type: "anomaly",
        entity_id: missing[0].id,
      });
    }
  }
}

function syncPeriods(state: LedgerState): void {
  if (!Array.isArray(state.periods)) state.periods = [];
  const periodMap = new Map(state.periods.map((p) => [p.period, p]));
  const discovered = new Set<string>();
  for (const e of state.expenses) {
    if (/^\d{4}-\d{2}/.test(e.expense_date)) discovered.add(e.expense_date.slice(0, 7));
  }
  for (const r of state.receipts) {
    if (r.transaction_date && /^\d{4}-\d{2}/.test(r.transaction_date)) discovered.add(r.transaction_date.slice(0, 7));
  }
  for (const period of discovered) {
    if (!periodMap.has(period)) {
      periodMap.set(period, { period, status: "open", closed_at: null, closed_by: null });
    }
  }
  state.periods = [...periodMap.values()].sort((a, b) => b.period.localeCompare(a.period));
}

function isPeriodClosed(state: LedgerState, isoDate: string | null | undefined): string | null {
  if (!isoDate || isoDate.length < 7) return null;
  const periodKey = isoDate.slice(0, 7);
  const found = (state.periods ?? []).find((p) => p.period === periodKey && p.status === "closed");
  return found ? periodKey : null;
}

function throwPeriodLocked(period: string): never {
  const err = new Error(`Financial period ${period} is closed. Ask an Admin to reopen it before making changes.`);
  (err as { statusCode?: number }).statusCode = 409;
  throw err;
}

export function computeExpenseCoverage(
  expenses: Expense[],
  receipts: NormalizedReceipt[]
): Record<string, ExpenseCoverage> {
  const out: Record<string, ExpenseCoverage> = {};
  for (const exp of expenses) {
    const linked = receipts.filter(
      (r) => r.matched_expense_id === exp.id && r.status !== ReceiptStatus.REJECTED
    );
    let linkedCents = 0;
    for (const r of linked) {
      if (!r.total) continue;
      const amt = Number(r.total.amount);
      if (Number.isFinite(amt)) {
        linkedCents += r.is_refund ? -Math.round(amt * 100) : Math.round(amt * 100);
      }
    }
    const expCents = Math.round(Number(exp.amount.amount) * 100);
    const varianceCents = linkedCents - expCents;
    let coverage_state: ExpenseCoverage["coverage_state"] = "missing";
    if (linked.length === 0) coverage_state = "missing";
    else if (Math.abs(varianceCents) <= 5) coverage_state = "covered";
    else if (linkedCents < expCents) coverage_state = "partial";
    else coverage_state = "overpaid";

    out[exp.id] = {
      expense_id: exp.id,
      linked_receipt_count: linked.length,
      linked_total: (linkedCents / 100).toFixed(2),
      expected_amount: exp.amount.amount,
      variance: (varianceCents / 100).toFixed(2),
      coverage_state,
    };
  }
  return out;
}

function recomputeAll(state: LedgerState, runMatcher = false, preserveManual = true): LedgerState {
  if (runMatcher) {
    state.report = reconcile(
      state.receipts,
      state.expenses,
      state.projects,
      state.minScore,
      state.weights,
      { preserveManual, amountTolerance: state.amountTolerance ?? 0.05 }
    );
    state.run_history.unshift({
      run_id: state.report.run_id,
      finished_at: state.report.finished_at ?? new Date().toISOString(),
      receipts_processed: state.report.receipts_processed,
      matched: state.report.matched,
      partial: state.report.partial,
      unmatched: state.report.unmatched,
      verified: state.report.verified,
      duplicates: state.report.duplicates,
      min_score: state.minScore,
    });
    if (state.run_history.length > 25) state.run_history.length = 25;
  } else {
    const duplicates = detectDuplicates(state.receipts);
    const rep: ReconciliationReport = {
      run_id: state.report?.run_id || crypto.randomUUID(),
      started_at: state.report?.started_at || new Date().toISOString(),
      finished_at: new Date().toISOString(),
      receipts_processed: state.receipts.length,
      matched: 0,
      partial: 0,
      unmatched: 0,
      verified: 0,
      rejected: 0,
      duplicates,
      high_confidence: 0,
      medium_confidence: 0,
      low_confidence: 0,
      results: state.receipts.map((r) => ({
        receipt_id: r.id,
        expense_id: r.matched_expense_id,
        project_id: r.matched_project_id,
        score: r.match_score,
        confidence: r.match_confidence,
        reasons: r.match_reasons,
        suggested_action:
          r.status === ReceiptStatus.VERIFIED || r.match_confidence === MatchConfidence.HIGH
            ? "auto_accept"
            : r.matched_expense_id
            ? "review"
            : "no_match",
        breakdown: r.score_breakdown,
      })),
      brand: BRAND_LABEL,
    };
    for (const rec of state.receipts) {
      if (rec.status === ReceiptStatus.VERIFIED) {
        rep.verified += 1;
        rep.matched += 1;
        if (rec.match_confidence === MatchConfidence.HIGH) rep.high_confidence += 1;
      } else if (rec.status === ReceiptStatus.REJECTED) {
        rep.rejected += 1;
      } else if (rec.status === ReceiptStatus.MATCHED) {
        rep.matched += 1;
        rep.high_confidence += 1;
      } else if (rec.status === ReceiptStatus.PARTIAL) {
        rep.partial += 1;
        if (rec.match_confidence === MatchConfidence.MEDIUM) rep.medium_confidence += 1;
        else rep.low_confidence += 1;
      } else {
        rep.unmatched += 1;
      }
    }
    state.report = rep;
  }

  applyCanonicalNames(state.receipts, state.projects);
  syncPeriods(state);
  state.expense_coverage = computeExpenseCoverage(state.expenses, state.receipts);
  state.anomalies = detectAnomalies({
    receipts: state.receipts,
    expenses: state.expenses,
    policies: state.policies,
    budgets: state.budgets,
    existing: state.anomalies,
  });
  applyAutomationRules(state);
  state.analytics = computeAnalytics({
    receipts: state.receipts,
    expenses: state.expenses,
    projects: state.projects,
    departments: state.departments,
    budgets: state.budgets,
    anomalies: state.anomalies,
  });
  state.summary = buildSummary(state.receipts, state.expenses, state.anomalies, state.report);
  state.integrations = getIntegrationCatalog();
  state.ai_enabled = isGeminiConfigured();

  persistState(state);
  return state;
}

function atomicWriteJson(filePath: string, data: unknown): void {
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmp, filePath);
}

function persistState(state: LedgerState): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const sanitized = {
      ...state,
      receipts: state.receipts.map((r) => ({
        ...r,
        image_preview_url:
          r.image_preview_url && r.image_preview_url.length < 250_000
            ? r.image_preview_url
            : null,
      })),
    };
    atomicWriteJson(STATE_FILE, sanitized);
    atomicWriteJson(RECEIPTS_FILE, sanitized.receipts);
    atomicWriteJson(REPORT_FILE, sanitized.report);
    atomicWriteJson(SUMMARY_FILE, sanitized.summary);
  } catch {
    // Non-fatal in ephemeral containers
  }
}

export function runDemo(): LedgerState {
  const samplesDir = path.join(DATA_DIR, "sample_receipts");
  const samplePairs = loadDemoReceiptTexts();
  const paths: string[] = [];
  for (const [name, text] of samplePairs) {
    const p = path.join(samplesDir, name);
    try {
      fs.mkdirSync(samplesDir, { recursive: true });
      fs.writeFileSync(p, text, "utf8");
    } catch {
      // Non-fatal on read-only serverless filesystems
    }
    paths.push(p);
  }

  const receipts = batchNormalize(paths);
  const departments = loadDemoDepartments();
  const projects = loadDemoProjects();
  const expenses = loadDemoExpenses();
  const budgets = loadDemoBudgets();
  const policies = loadDemoPolicies();
  const automations = loadDemoAutomations();

  const state: LedgerState = {
    org_id: DEFAULT_ORG_ID,
    receipts,
    expenses,
    projects,
    departments,
    budgets,
    policies,
    periods: [],
    expense_coverage: {},
    anomalies: [],
    automations,
    audit_logs: [
      {
        id: `log-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        actor: "System",
        role: "system",
        action: "ledger.initialized",
        entity_type: "ledger",
        entity_id: "demo",
        summary: `Initialized ReceiptFlow Infinity workspace with ${receipts.length} cross-channel receipts and ${expenses.length} expenses.`,
      },
    ],
    notifications: [],
    run_history: [],
    report: {
      run_id: crypto.randomUUID(),
      started_at: new Date().toISOString(),
      finished_at: null,
      receipts_processed: 0,
      matched: 0,
      partial: 0,
      unmatched: 0,
      verified: 0,
      rejected: 0,
      duplicates: 0,
      high_confidence: 0,
      medium_confidence: 0,
      low_confidence: 0,
      results: [],
      brand: BRAND_LABEL,
    },
    summary: {} as DemoSummary,
    analytics: {} as AnalyticsSnapshot,
    integrations: getIntegrationCatalog(),
    ai_enabled: isGeminiConfigured(),
    minScore: 0.40,
    amountTolerance: 0.05,
    weights: { ...DEFAULT_WEIGHTS },
  };

  currentState = state;
  return recomputeAll(state, true, false);
}

export function getLedgerState(): LedgerState {
  if (currentState) {
    currentState.integrations = getIntegrationCatalog();
    currentState.ai_enabled = isGeminiConfigured();
    return currentState;
  }
  try {
    if (fs.existsSync(STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) as LedgerState;
      if (Array.isArray(parsed.receipts) && Array.isArray(parsed.expenses) && Array.isArray(parsed.projects)) {
        if (!parsed.org_id) parsed.org_id = DEFAULT_ORG_ID;
        if (!Array.isArray(parsed.periods)) parsed.periods = [];
        syncPeriods(parsed);
        parsed.expense_coverage = computeExpenseCoverage(parsed.expenses, parsed.receipts);
        parsed.integrations = getIntegrationCatalog();
        parsed.ai_enabled = isGeminiConfigured();
        currentState = parsed;
        return currentState;
      }
    }
  } catch {
    // Rebuild clean demo state
  }
  return runDemo();
}

export interface IngestItemInput {
  filename: string;
  channel?: CaptureChannel;
  rawText?: string;
  fileBase64?: string;
  mimeType?: string;
  imagePreviewUrl?: string | null;
  aiData?: {
    merchant?: string | null;
    transaction_date?: string | null;
    subtotal?: number | null;
    tax?: number | null;
    total?: number | null;
    currency?: string;
    payment_method?: string | null;
    transaction_ref?: string | null;
    category_suggestion?: string;
    language?: string;
    is_refund?: boolean;
    quality_score?: number;
    quality_notes?: string[];
    line_items?: Array<{ description: string; amount: number }>;
    raw_transcription?: string;
  };
}

export async function ingestReceipts(items: IngestItemInput[], actor = "Finance Reviewer"): Promise<{
  added: NormalizedReceipt[];
  state: LedgerState;
}> {
  const state = getLedgerState();
  const added: NormalizedReceipt[] = [];

  for (const item of items) {
    const filename = path.basename(item.filename || "receipt.txt");
    const ext = path.extname(filename).toLowerCase();
    const channel = item.channel ?? detectChannel(filename);

    let rec: NormalizedReceipt;

    if (item.aiData) {
      rec = normalizeReceipt(filename, channel, item.aiData.raw_transcription || item.rawText || "", {
        extractionConfidence: 0.94,
        extractionMethod: "gemini_multimodal",
        imagePreviewUrl: item.imagePreviewUrl ?? null,
      });
      if (item.aiData.merchant !== undefined) {
        rec.merchant = item.aiData.merchant;
        rec.merchant_normalized = normalizeMerchant(item.aiData.merchant);
      }
      if (item.aiData.transaction_date) rec.transaction_date = item.aiData.transaction_date;
      const cur = item.aiData.currency || rec.currency || "USD";
      rec.currency = cur;
      if (typeof item.aiData.total === "number") rec.total = makeMoney(item.aiData.total, cur);
      if (typeof item.aiData.subtotal === "number") rec.subtotal = makeMoney(item.aiData.subtotal, cur);
      if (typeof item.aiData.tax === "number") rec.tax = makeMoney(item.aiData.tax, cur);
      if (item.aiData.payment_method !== undefined) rec.payment_method = item.aiData.payment_method;
      if (item.aiData.transaction_ref !== undefined) rec.transaction_ref = item.aiData.transaction_ref;
      if (item.aiData.category_suggestion) rec.category = item.aiData.category_suggestion;
      if (item.aiData.language) rec.language = item.aiData.language;
      if (typeof item.aiData.is_refund === "boolean") rec.is_refund = item.aiData.is_refund;
      if (typeof item.aiData.quality_score === "number") rec.document_quality_score = item.aiData.quality_score;
      if (Array.isArray(item.aiData.quality_notes)) rec.document_quality_notes = item.aiData.quality_notes;
      if (Array.isArray(item.aiData.line_items)) {
        rec.line_items = item.aiData.line_items.map((li) => ({
          description: li.description,
          amount: Number(li.amount).toFixed(2),
        }));
      }
      rec.status = rec.merchant || rec.total || rec.transaction_date ? ReceiptStatus.NORMALIZED : ReceiptStatus.RAW;
    } else if (item.rawText && item.rawText.trim().length > 0) {
      rec = normalizeReceipt(filename, channel, item.rawText, {
        extractionConfidence: 0.92,
        extractionMethod: "text_ingest",
        imagePreviewUrl: item.imagePreviewUrl ?? null,
      });
    } else if (ext === ".pdf" && item.fileBase64) {
      const [text, conf, method, pageCount] = await extractPdfTextFromBase64(item.fileBase64);
      rec = normalizeReceipt(filename, CaptureChannel.PDF_UPLOAD, text, {
        extractionConfidence: conf,
        extractionMethod: method,
        pageCount,
      });
    } else if (
      ([".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".tiff", ".tif", ".heic"].includes(ext) ||
        (item.mimeType && item.mimeType.startsWith("image/"))) &&
      item.fileBase64
    ) {
      const previewUrl =
        item.imagePreviewUrl ?? `data:${item.mimeType || "image/jpeg"};base64,${item.fileBase64}`;
      rec = normalizeReceipt(
        filename,
        channel === CaptureChannel.UNKNOWN ? CaptureChannel.MOBILE_PHOTO : channel,
        "",
        {
          extractionConfidence: 0.15,
          extractionMethod: "image_pending_ocr",
          imagePreviewUrl: previewUrl,
        }
      );
      rec.notes = "Image captured. Use AI Extract or paste extracted text to normalize fields.";
    } else if (item.fileBase64) {
      const cleanBase64 = item.fileBase64.includes(",") ? item.fileBase64.split(",")[1] : item.fileBase64;
      const decoded = Buffer.from(cleanBase64, "base64").toString("utf8");
      rec = normalizeReceipt(filename, channel, decoded, {
        extractionConfidence: decoded.trim() ? 0.9 : 0.1,
        extractionMethod: "file_upload",
      });
    } else {
      rec = normalizeReceipt(filename, channel, "", {
        extractionConfidence: 0.05,
        extractionMethod: "empty",
      });
    }

    added.push(rec);
    state.receipts.unshift(rec);
  }

  pushAudit(state, {
    actor,
    role: "reviewer",
    action: "receipt.batch_ingested",
    entity_type: "receipt",
    entity_id: added[0]?.id ?? "batch",
    summary: `Ingested ${added.length} receipt${added.length > 1 ? "s" : ""} across channels.`,
  });

  recomputeAll(state, true, true);
  return { added, state };
}

export interface ReceiptPatchInput {
  merchant?: string | null;
  transaction_date?: string | null;
  total_amount?: string | number | null;
  subtotal_amount?: string | number | null;
  tax_amount?: string | number | null;
  payment_method?: string | null;
  transaction_ref?: string | null;
  category?: string | null;
  currency?: string | null;
  source_channel?: CaptureChannel;
  raw_text?: string | null;
  notes?: string | null;
  status?: ReceiptStatus;
  approval_status?: ApprovalStatus;
  matched_expense_id?: string | null;
  matched_project_id?: string | null;
  department_id?: string | null;
  reparse_from_text?: boolean;
  rematch?: boolean;
}

export function updateReceipt(
  id: string,
  patch: ReceiptPatchInput,
  actor = "Finance Reviewer"
): { receipt: NormalizedReceipt; state: LedgerState } | null {
  const state = getLedgerState();
  const idx = state.receipts.findIndex((r) => r.id === id);
  if (idx === -1) return null;

  const existing = state.receipts[idx];
  const lockedExisting = isPeriodClosed(state, existing.transaction_date);
  if (lockedExisting) throwPeriodLocked(lockedExisting);
  if (patch.transaction_date !== undefined) {
    const lockedTarget = isPeriodClosed(state, patch.transaction_date);
    if (lockedTarget) throwPeriodLocked(lockedTarget);
  }

  if (patch.reparse_from_text && typeof patch.raw_text === "string") {
    const reparsed = normalizeReceipt(
      existing.original_filename || "receipt.txt",
      patch.source_channel ?? existing.source_channel,
      patch.raw_text,
      {
        extractionConfidence: 0.92,
        extractionMethod: "manual_text_update",
        imagePreviewUrl: existing.image_preview_url,
        pageCount: existing.page_count,
      }
    );
    reparsed.id = existing.id;
    reparsed.created_at = existing.created_at;
    reparsed.notes = patch.notes !== undefined ? patch.notes : existing.notes;
    reparsed.version_history = existing.version_history;
    reparsed.manual_override = false;
    appendVersion(reparsed, actor, "Re-extracted from raw text");
    state.receipts[idx] = reparsed;
    pushAudit(state, {
      actor,
      role: "reviewer",
      action: "receipt.reparsed",
      entity_type: "receipt",
      entity_id: id,
      summary: `Re-extracted fields for ${reparsed.original_filename}.`,
    });
    recomputeAll(state, true, true);
    return { receipt: state.receipts[idx], state };
  }

  if (patch.merchant !== undefined) {
    existing.merchant = patch.merchant ? patch.merchant.trim() : null;
    existing.merchant_normalized = normalizeMerchant(existing.merchant);
  }
  if (patch.transaction_date !== undefined) existing.transaction_date = patch.transaction_date || null;
  const currency = patch.currency || existing.currency || "USD";
  existing.currency = currency;

  if (patch.total_amount !== undefined) {
    existing.total =
      patch.total_amount === null || patch.total_amount === ""
        ? null
        : makeMoney(patch.total_amount, currency);
  }
  if (patch.subtotal_amount !== undefined) {
    existing.subtotal =
      patch.subtotal_amount === null || patch.subtotal_amount === ""
        ? null
        : makeMoney(patch.subtotal_amount, currency);
  }
  if (patch.tax_amount !== undefined) {
    existing.tax =
      patch.tax_amount === null || patch.tax_amount === ""
        ? null
        : makeMoney(patch.tax_amount, currency);
  }
  if (patch.payment_method !== undefined) {
    existing.payment_method = patch.payment_method ? patch.payment_method.trim() : null;
  }
  if (patch.transaction_ref !== undefined) {
    existing.transaction_ref = patch.transaction_ref ? patch.transaction_ref.trim() : null;
  }
  if (patch.category !== undefined) existing.category = patch.category || null;
  if (patch.source_channel !== undefined) existing.source_channel = patch.source_channel;
  if (patch.raw_text !== undefined) existing.raw_text = patch.raw_text;
  if (patch.notes !== undefined) existing.notes = patch.notes;
  if (patch.department_id !== undefined) existing.department_id = patch.department_id || null;

  if (patch.matched_expense_id !== undefined) {
    existing.manual_override = true;
    if (patch.matched_expense_id === null || patch.matched_expense_id === "") {
      existing.matched_expense_id = null;
      existing.matched_project_id = patch.matched_project_id ?? null;
      existing.match_score = 0;
      existing.match_confidence = MatchConfidence.NONE;
      existing.match_reasons = ["manually unassigned"];
      existing.score_breakdown = null;
      if (!patch.status) existing.status = ReceiptStatus.UNMATCHED;
    } else {
      const exp = state.expenses.find((e) => e.id === patch.matched_expense_id);
      if (exp) {
        const proj = exp.project_id ? state.projects.find((p) => p.id === exp.project_id) : undefined;
        const [score, reasons, breakdown] = computeMatchScore(existing, exp, proj, state.weights);
        existing.matched_expense_id = exp.id;
        existing.matched_project_id =
          patch.matched_project_id !== undefined ? patch.matched_project_id : exp.project_id;
        existing.department_id = exp.department_id ?? existing.department_id;
        existing.match_score = Number(score.toFixed(4));
        existing.match_confidence = confidenceFromScore(score);
        existing.match_reasons = [...reasons, "manual assignment"];
        existing.score_breakdown = breakdown;
        if (!patch.status) existing.status = ReceiptStatus.MATCHED;
      }
    }
  } else if (patch.matched_project_id !== undefined) {
    existing.matched_project_id = patch.matched_project_id || null;
  }

  if (patch.status !== undefined) {
    existing.status = patch.status;
    if (patch.status === ReceiptStatus.VERIFIED) {
      existing.approval_status = ApprovalStatus.APPROVED;
      existing.manual_override = true;
    } else if (patch.status === ReceiptStatus.REJECTED) {
      existing.approval_status = ApprovalStatus.REJECTED;
      existing.manual_override = true;
    } else if (patch.status === ReceiptStatus.UNMATCHED) {
      existing.manual_override = true;
    }
  }
  if (patch.approval_status !== undefined) existing.approval_status = patch.approval_status;

  const quality = assessDocumentQuality({
    text: existing.raw_text || "",
    confidence: existing.extraction_confidence,
    merchant: existing.merchant,
    txDate: existing.transaction_date,
    total: existing.total,
    subtotal: existing.subtotal,
    tax: existing.tax,
  });
  existing.document_quality_score = quality.score;
  existing.document_quality_notes = quality.notes;
  existing.updated_at = new Date().toISOString();

  appendVersion(
    existing,
    actor,
    patch.status ? `Updated status to ${patch.status}` : "Edited extracted fields"
  );

  pushAudit(state, {
    actor,
    role: "reviewer",
    action: patch.status ? `receipt.${patch.status}` : "receipt.updated",
    entity_type: "receipt",
    entity_id: existing.id,
    summary: `Updated ${existing.canonical_filename} (${existing.status}).`,
  });

  if (patch.rematch) {
    existing.manual_override = false;
    recomputeAll(state, true, true);
  } else {
    recomputeAll(state, false, true);
  }

  return { receipt: state.receipts[idx], state };
}

export function deleteReceipt(id: string, actor = "Finance Reviewer"): LedgerState | null {
  const state = getLedgerState();
  const target = state.receipts.find((r) => r.id === id);
  if (!target) return null;
  const locked = isPeriodClosed(state, target.transaction_date);
  if (locked) throwPeriodLocked(locked);
  state.receipts = state.receipts.filter((r) => r.id !== id);
  pushAudit(state, {
    actor,
    role: "reviewer",
    action: "receipt.deleted",
    entity_type: "receipt",
    entity_id: id,
    summary: `Deleted receipt ${target.canonical_filename}.`,
  });
  return recomputeAll(state, false, true);
}

export function createExpenseFromReceipt(
  receiptId: string,
  opts: { project_id?: string | null; category?: string | null; description?: string | null }
): { expense: Expense; receipt: NormalizedReceipt; state: LedgerState } | null {
  const state = getLedgerState();
  const rec = state.receipts.find((r) => r.id === receiptId);
  if (!rec) return null;

  const proj = opts.project_id ? state.projects.find((p) => p.id === opts.project_id) : undefined;
  const expense: Expense = {
    id: `exp-${String(Date.now()).slice(-5)}`,
    project_id: opts.project_id ?? rec.matched_project_id ?? null,
    department_id: proj?.department_id ?? rec.department_id ?? null,
    description: opts.description?.trim() || `${rec.merchant || "Receipt"} — ${rec.original_filename || "upload"}`,
    amount: rec.total ?? makeMoney("0.00", rec.currency || "USD"),
    tax_amount: rec.tax ?? null,
    expense_date: rec.transaction_date || formatIsoDate(new Date()),
    merchant_hint: rec.merchant || null,
    transaction_ref: rec.transaction_ref || null,
    category: opts.category?.trim() || rec.category || "General",
    status: "open",
    approval_status: ApprovalStatus.PENDING,
    reimbursement_status: "none",
    is_recurring: false,
    created_at: new Date().toISOString(),
  };

  state.expenses.unshift(expense);
  rec.matched_expense_id = expense.id;
  rec.matched_project_id = expense.project_id;
  rec.department_id = expense.department_id;
  rec.match_score = 1.0;
  rec.match_confidence = MatchConfidence.HIGH;
  rec.match_reasons = ["created from receipt"];
  rec.status = ReceiptStatus.MATCHED;
  rec.manual_override = true;
  rec.updated_at = new Date().toISOString();
  appendVersion(rec, "Finance Reviewer", `Created linked expense ${expense.id}`);

  pushAudit(state, {
    actor: "Finance Reviewer",
    role: "reviewer",
    action: "expense.created_from_receipt",
    entity_type: "expense",
    entity_id: expense.id,
    summary: `Created expense ${expense.id} (${expense.amount.currency} ${expense.amount.amount}) from receipt ${rec.original_filename}.`,
  });

  recomputeAll(state, false, true);
  return { expense, receipt: rec, state };
}

export function addExpense(input: {
  description: string;
  amount: number | string;
  currency?: string;
  expense_date: string;
  merchant_hint?: string | null;
  transaction_ref?: string | null;
  category?: string | null;
  project_id?: string | null;
  department_id?: string | null;
  is_recurring?: boolean;
}): { expense: Expense; state: LedgerState } {
  const state = getLedgerState();
  const locked = isPeriodClosed(state, input.expense_date);
  if (locked) throwPeriodLocked(locked);
  const proj = input.project_id ? state.projects.find((p) => p.id === input.project_id) : undefined;
  const expense: Expense = {
    id: `exp-${String(Date.now()).slice(-5)}`,
    project_id: input.project_id || null,
    department_id: input.department_id || proj?.department_id || null,
    description: input.description.trim(),
    amount: makeMoney(input.amount, input.currency || "USD"),
    tax_amount: null,
    expense_date: input.expense_date,
    merchant_hint: input.merchant_hint?.trim() || null,
    transaction_ref: input.transaction_ref?.trim() || null,
    category: input.category?.trim() || "General",
    status: "open",
    approval_status: ApprovalStatus.PENDING,
    reimbursement_status: "none",
    is_recurring: Boolean(input.is_recurring),
    created_at: new Date().toISOString(),
  };
  state.expenses.unshift(expense);
  pushAudit(state, {
    actor: "Finance Reviewer",
    role: "reviewer",
    action: "expense.created",
    entity_type: "expense",
    entity_id: expense.id,
    summary: `Added expense "${expense.description}" (${expense.amount.currency} ${expense.amount.amount}).`,
  });
  recomputeAll(state, true, true);
  return { expense, state };
}

export interface ExpensePatchInput {
  description?: string;
  amount?: number | string;
  currency?: string;
  expense_date?: string;
  merchant_hint?: string | null;
  transaction_ref?: string | null;
  category?: string | null;
  project_id?: string | null;
  department_id?: string | null;
  approval_status?: ApprovalStatus;
  reimbursement_status?: "none" | "pending" | "reimbursed";
  is_recurring?: boolean;
}

export function updateExpense(
  id: string,
  patch: ExpensePatchInput,
  actor = "Finance Reviewer"
): { expense: Expense; state: LedgerState } | null {
  const state = getLedgerState();
  const exp = state.expenses.find((e) => e.id === id);
  if (!exp) return null;
  const lockedExisting = isPeriodClosed(state, exp.expense_date);
  if (lockedExisting) throwPeriodLocked(lockedExisting);
  if (patch.expense_date !== undefined) {
    const lockedNext = isPeriodClosed(state, patch.expense_date);
    if (lockedNext) throwPeriodLocked(lockedNext);
    exp.expense_date = patch.expense_date;
  }
  if (patch.description !== undefined && patch.description.trim()) {
    exp.description = patch.description.trim();
  }
  const currency = patch.currency || exp.amount.currency || "USD";
  if (patch.amount !== undefined) {
    exp.amount = makeMoney(patch.amount, currency);
  } else if (patch.currency) {
    exp.amount = makeMoney(exp.amount.amount, currency);
  }
  if (patch.merchant_hint !== undefined) exp.merchant_hint = patch.merchant_hint?.trim() || null;
  if (patch.transaction_ref !== undefined) exp.transaction_ref = patch.transaction_ref?.trim() || null;
  if (patch.category !== undefined) exp.category = patch.category?.trim() || "General";
  if (patch.project_id !== undefined) {
    exp.project_id = patch.project_id || null;
    if (!patch.department_id && exp.project_id) {
      const p = state.projects.find((item) => item.id === exp.project_id);
      if (p?.department_id) exp.department_id = p.department_id;
    }
  }
  if (patch.department_id !== undefined) exp.department_id = patch.department_id || null;
  if (patch.approval_status !== undefined) exp.approval_status = patch.approval_status;
  if (patch.reimbursement_status !== undefined) exp.reimbursement_status = patch.reimbursement_status;
  if (typeof patch.is_recurring === "boolean") exp.is_recurring = patch.is_recurring;

  pushAudit(state, {
    actor,
    role: "reviewer",
    action: "expense.updated",
    entity_type: "expense",
    entity_id: exp.id,
    summary: `Updated expense "${exp.description}" (${exp.approval_status} · ${exp.reimbursement_status}).`,
  });
  recomputeAll(state, true, true);
  return { expense: exp, state };
}

export function deleteExpense(id: string): LedgerState | null {
  const state = getLedgerState();
  const exp = state.expenses.find((e) => e.id === id);
  if (!exp) return null;
  const locked = isPeriodClosed(state, exp.expense_date);
  if (locked) throwPeriodLocked(locked);
  state.expenses = state.expenses.filter((e) => e.id !== id);
  for (const r of state.receipts) {
    if (r.matched_expense_id === id) {
      r.matched_expense_id = null;
      r.manual_override = false;
      r.status = ReceiptStatus.UNMATCHED;
      r.match_score = 0;
      r.match_confidence = MatchConfidence.NONE;
      r.match_reasons = ["linked expense removed"];
    }
  }
  pushAudit(state, {
    actor: "Finance Reviewer",
    role: "reviewer",
    action: "expense.deleted",
    entity_type: "expense",
    entity_id: id,
    summary: `Deleted expense "${exp.description}".`,
  });
  return recomputeAll(state, true, true);
}

export function setFinancialPeriodStatus(
  period: string,
  status: "open" | "closed",
  actor = "Admin"
): LedgerState {
  if (!/^\d{4}-\d{2}$/.test(period)) {
    const err = new Error("Period must be formatted as YYYY-MM.");
    (err as { statusCode?: number }).statusCode = 400;
    throw err;
  }
  const state = getLedgerState();
  let record = state.periods.find((p) => p.period === period);
  if (!record) {
    record = { period, status: "open", closed_at: null, closed_by: null };
    state.periods.push(record);
  }
  record.status = status;
  record.closed_at = status === "closed" ? new Date().toISOString() : null;
  record.closed_by = status === "closed" ? actor : null;
  pushAudit(state, {
    actor,
    role: "admin",
    action: status === "closed" ? "period.closed" : "period.reopened",
    entity_type: "period",
    entity_id: period,
    summary: `${status === "closed" ? "Closed" : "Reopened"} financial period ${period}.`,
  });
  return recomputeAll(state, false, true);
}

export function exportBackupSnapshot(state: LedgerState) {
  return {
    schema_version: 2,
    brand: BRAND_LABEL,
    exported_at: new Date().toISOString(),
    org_id: state.org_id || DEFAULT_ORG_ID,
    data: {
      receipts: state.receipts.map((r) => ({ ...r, image_preview_url: null })),
      expenses: state.expenses,
      projects: state.projects,
      departments: state.departments,
      budgets: state.budgets,
      policies: state.policies,
      periods: state.periods,
      automations: state.automations,
      audit_logs: state.audit_logs,
      run_history: state.run_history,
      minScore: state.minScore,
      weights: state.weights,
    },
  };
}

export function restoreBackupSnapshot(payload: unknown, actor = "Admin"): LedgerState {
  const obj = payload as { schema_version?: number; org_id?: string; data?: Record<string, unknown> } | null;
  if (!obj || obj.schema_version !== 2 || !obj.data || typeof obj.data !== "object") {
    const err = new Error("Invalid backup file (expected schema_version: 2 with data object).");
    (err as { statusCode?: number }).statusCode = 400;
    throw err;
  }
  const d = obj.data;
  if (!Array.isArray(d.receipts) || !Array.isArray(d.expenses) || !Array.isArray(d.projects)) {
    const err = new Error("Backup snapshot is missing required receipts, expenses, or projects arrays.");
    (err as { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const nextState: LedgerState = {
    org_id: typeof obj.org_id === "string" && obj.org_id.trim() ? obj.org_id.trim() : DEFAULT_ORG_ID,
    receipts: d.receipts as NormalizedReceipt[],
    expenses: d.expenses as Expense[],
    projects: d.projects as Project[],
    departments: Array.isArray(d.departments) ? (d.departments as Department[]) : loadDemoDepartments(),
    budgets: Array.isArray(d.budgets) ? (d.budgets as Budget[]) : [],
    policies: Array.isArray(d.policies) ? (d.policies as ExpensePolicy[]) : loadDemoPolicies(),
    periods: Array.isArray(d.periods) ? (d.periods as FinancialPeriod[]) : [],
    expense_coverage: {},
    anomalies: [],
    automations: Array.isArray(d.automations) ? (d.automations as AutomationRule[]) : loadDemoAutomations(),
    audit_logs: Array.isArray(d.audit_logs) ? (d.audit_logs as AuditLogEntry[]) : [],
    notifications: [],
    run_history: Array.isArray(d.run_history) ? (d.run_history as ReconciliationRunRecord[]) : [],
    report: getLedgerState().report,
    summary: {} as DemoSummary,
    analytics: {} as AnalyticsSnapshot,
    integrations: getIntegrationCatalog(),
    ai_enabled: isGeminiConfigured(),
    minScore: typeof d.minScore === "number" && Number.isFinite(d.minScore) ? Math.max(0, Math.min(1, d.minScore)) : 0.4,
    amountTolerance:
      typeof d.amountTolerance === "number" && Number.isFinite(d.amountTolerance) && d.amountTolerance >= 0
        ? Math.min(100, d.amountTolerance)
        : 0.05,
    weights:
      d.weights && typeof d.weights === "object"
        ? (d.weights as MatchWeights)
        : { ...DEFAULT_WEIGHTS },
  };
  pushAudit(nextState, {
    actor,
    role: "admin",
    action: "backup.restored",
    entity_type: "ledger",
    entity_id: nextState.org_id,
    summary: `Restored workspace backup (${nextState.receipts.length} receipts, ${nextState.expenses.length} expenses).`,
  });
  currentState = nextState;
  return recomputeAll(nextState, false, true);
}

const ALLOWED_WEBHOOK_HOSTS = ["hooks.slack.com", "outlook.office.com"];
export async function sendSlackWebhookTest(summaryText: string): Promise<{ delivered: boolean; status: number }> {
  const rawUrl = process.env.SLACK_WEBHOOK_URL?.trim();
  if (!rawUrl) {
    const err = new Error("SLACK_WEBHOOK_URL is not configured in Settings > Secrets.");
    (err as { statusCode?: number }).statusCode = 503;
    throw err;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    const err = new Error("Configured SLACK_WEBHOOK_URL is invalid.");
    (err as { statusCode?: number }).statusCode = 400;
    throw err;
  }
  const hostAllowed =
    parsed.protocol === "https:" &&
    (ALLOWED_WEBHOOK_HOSTS.includes(parsed.hostname) || parsed.hostname.endsWith(".webhook.office.com"));
  if (!hostAllowed) {
    const err = new Error("Webhook URL must use HTTPS and target Slack or Microsoft Teams.");
    (err as { statusCode?: number }).statusCode = 400;
    throw err;
  }
  const resp = await fetch(parsed.toString(), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: summaryText }),
    signal: AbortSignal.timeout(5000),
  });
  return { delivered: resp.ok, status: resp.status };
}

export function addProject(input: {
  name: string;
  code: string;
  department_id?: string | null;
  budget?: number | string | null;
  owner?: string | null;
}): { project: Project; state: LedgerState } {
  const state = getLedgerState();
  const cleanCode = input.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  const project: Project = {
    id: `prj-${cleanCode.toLowerCase()}-${String(Date.now()).slice(-4)}`,
    name: input.name.trim(),
    code: cleanCode || "PROJ",
    department_id: input.department_id || null,
    budget:
      input.budget !== undefined && input.budget !== null && input.budget !== ""
        ? makeMoney(input.budget, "USD")
        : null,
    owner: input.owner?.trim() || null,
    status: "active",
  };
  state.projects.push(project);
  pushAudit(state, {
    actor: "Admin",
    role: "admin",
    action: "project.created",
    entity_type: "project",
    entity_id: project.id,
    summary: `Created project ${project.code} (${project.name}).`,
  });
  recomputeAll(state, false, true);
  return { project, state };
}

export function addDepartment(input: {
  name: string;
  code: string;
  budget?: number | string | null;
  lead?: string | null;
}): { department: Department; state: LedgerState } {
  const state = getLedgerState();
  const code = input.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "") || "DEPT";
  const department: Department = {
    id: `dept-${code.toLowerCase()}-${String(Date.now()).slice(-3)}`,
    name: input.name.trim(),
    code,
    budget:
      input.budget !== undefined && input.budget !== null && input.budget !== ""
        ? makeMoney(input.budget, "USD")
        : null,
    lead: input.lead?.trim() || null,
  };
  state.departments.push(department);
  pushAudit(state, {
    actor: "Admin",
    role: "admin",
    action: "department.created",
    entity_type: "department",
    entity_id: department.id,
    summary: `Created department ${department.code} (${department.name}).`,
  });
  recomputeAll(state, false, true);
  return { department, state };
}

export function addBudget(input: {
  name: string;
  scope_type: Budget["scope_type"];
  scope_id?: string | null;
  period: string;
  limit_amount: number | string;
  alert_threshold_pct?: number;
}): { budget: Budget; state: LedgerState } {
  const state = getLedgerState();
  const budget: Budget = {
    id: `bgt-${String(Date.now()).slice(-5)}`,
    name: input.name.trim(),
    scope_type: input.scope_type,
    scope_id: input.scope_id || null,
    period: input.period,
    limit_amount: makeMoney(input.limit_amount, "USD"),
    alert_threshold_pct: Math.max(10, Math.min(100, Number(input.alert_threshold_pct) || 80)),
    created_at: new Date().toISOString(),
  };
  state.budgets.push(budget);
  pushAudit(state, {
    actor: "Admin",
    role: "admin",
    action: "budget.created",
    entity_type: "budget",
    entity_id: budget.id,
    summary: `Created budget "${budget.name}" ($${budget.limit_amount.amount} for ${budget.period}).`,
  });
  recomputeAll(state, false, true);
  return { budget, state };
}

export function deleteBudget(id: string): LedgerState | null {
  const state = getLedgerState();
  const prev = state.budgets.length;
  state.budgets = state.budgets.filter((b) => b.id !== id);
  if (state.budgets.length === prev) return null;
  return recomputeAll(state, false, true);
}

export function updatePolicy(
  id: string,
  patch: Partial<{
    max_amount: number | string;
    require_receipt_above: number | string;
    allowed_currencies: string[];
    auto_approve_high_confidence_below: number | string | null;
    active: boolean;
  }>
): LedgerState | null {
  const state = getLedgerState();
  const pol = state.policies.find((p) => p.id === id);
  if (!pol) return null;
  if (patch.max_amount !== undefined) pol.max_amount = makeMoney(patch.max_amount, "USD");
  if (patch.require_receipt_above !== undefined) pol.require_receipt_above = makeMoney(patch.require_receipt_above, "USD");
  if (Array.isArray(patch.allowed_currencies)) {
    pol.allowed_currencies = patch.allowed_currencies.map((c) => c.trim().toUpperCase()).filter(Boolean);
  }
  if (patch.auto_approve_high_confidence_below !== undefined) {
    pol.auto_approve_high_confidence_below =
      patch.auto_approve_high_confidence_below === null || patch.auto_approve_high_confidence_below === ""
        ? null
        : makeMoney(patch.auto_approve_high_confidence_below, "USD");
  }
  if (typeof patch.active === "boolean") pol.active = patch.active;

  pushAudit(state, {
    actor: "Admin",
    role: "admin",
    action: "policy.updated",
    entity_type: "policy",
    entity_id: id,
    summary: `Updated policy "${pol.name}".`,
  });
  return recomputeAll(state, false, true);
}

export function updateAnomalyStatus(id: string, status: AnomalyAlert["status"]): LedgerState | null {
  const state = getLedgerState();
  const alert = state.anomalies.find((a) => a.id === id);
  if (!alert) return null;
  alert.status = status;
  pushAudit(state, {
    actor: "Finance Reviewer",
    role: "reviewer",
    action: `anomaly.${status}`,
    entity_type: "anomaly",
    entity_id: id,
    summary: `Marked anomaly "${alert.title}" as ${status}.`,
  });
  return recomputeAll(state, false, true);
}

export function toggleAutomation(id: string, enabled: boolean): LedgerState | null {
  const state = getLedgerState();
  const rule = state.automations.find((a) => a.id === id);
  if (!rule) return null;
  rule.enabled = enabled;
  pushAudit(state, {
    actor: "Admin",
    role: "admin",
    action: "automation.toggled",
    entity_type: "automation",
    entity_id: id,
    summary: `${enabled ? "Enabled" : "Disabled"} automation "${rule.name}".`,
  });
  return recomputeAll(state, false, true);
}

export function markAllNotificationsRead(): LedgerState {
  const state = getLedgerState();
  for (const n of state.notifications) n.read = true;
  persistState(state);
  return state;
}

export function runBatchReconcile(opts?: {
  minScore?: number;
  amountTolerance?: number;
  weights?: MatchWeights;
  preserveManual?: boolean;
}): LedgerState {
  const state = getLedgerState();
  if (typeof opts?.minScore === "number" && Number.isFinite(opts.minScore)) {
    state.minScore = Math.max(0, Math.min(1, opts.minScore));
  }
  if (typeof opts?.amountTolerance === "number" && Number.isFinite(opts.amountTolerance)) {
    state.amountTolerance = Math.max(0, Math.min(100, Number(opts.amountTolerance.toFixed(2))));
  }
  if (opts?.weights) state.weights = opts.weights;
  pushAudit(state, {
    actor: "Finance Reviewer",
    role: "reviewer",
    action: "reconcile.executed",
    entity_type: "reconciliation",
    entity_id: "batch",
    summary: `Executed reconciliation batch (minScore ${(state.minScore * 100).toFixed(0)}%, tolerance $${(state.amountTolerance ?? 0.05).toFixed(2)}).`,
  });
  return recomputeAll(state, true, opts?.preserveManual ?? true);
}

export interface ReportFilter {
  from?: string;
  to?: string;
  project_id?: string;
}

export function filterLedgerState(state: LedgerState, filter?: ReportFilter): LedgerState {
  const from = filter?.from && /^\d{4}-\d{2}-\d{2}$/.test(filter.from) ? filter.from : undefined;
  const to = filter?.to && /^\d{4}-\d{2}-\d{2}$/.test(filter.to) ? filter.to : undefined;
  const projectId = filter?.project_id && filter.project_id.trim() ? filter.project_id.trim() : undefined;
  if (!from && !to && !projectId) return state;

  const receipts = state.receipts.filter((r) => {
    if (projectId && r.matched_project_id !== projectId) return false;
    if (from && (!r.transaction_date || r.transaction_date < from)) return false;
    if (to && (!r.transaction_date || r.transaction_date > to)) return false;
    return true;
  });
  const expenses = state.expenses.filter((e) => {
    if (projectId && e.project_id !== projectId) return false;
    if (from && e.expense_date < from) return false;
    if (to && e.expense_date > to) return false;
    return true;
  });
  const recIds = new Set(receipts.map((r) => r.id));
  const expIds = new Set(expenses.map((e) => e.id));
  const anomalies = state.anomalies.filter(
    (a) =>
      (a.receipt_id && recIds.has(a.receipt_id)) ||
      (a.expense_id && expIds.has(a.expense_id)) ||
      (!a.receipt_id && !a.expense_id)
  );
  const analytics = computeAnalytics({
    receipts,
    expenses,
    projects: state.projects,
    departments: state.departments,
    budgets: state.budgets,
    anomalies,
  });
  const expense_coverage = computeExpenseCoverage(expenses, receipts);
  return {
    ...state,
    receipts,
    expenses,
    anomalies,
    analytics,
    expense_coverage,
  };
}

export function processReceiptInput(options: {
  filename?: string;
  rawText: string;
  channel?: CaptureChannel;
  expenses: Expense[];
  projects?: Project[];
  minScore?: number;
}) {
  const rec = normalizeReceipt(
    options.filename || "uploaded_receipt.txt",
    options.channel,
    options.rawText
  );
  const report = reconcile([rec], options.expenses, options.projects ?? [], options.minScore ?? 0.40);
  applyCanonicalNames([rec], options.projects ?? []);
  return { receipt: rec, match: report.results[0] };
}

function neutralizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function exportAuditCsv(state: LedgerState): string {
  const projMap = new Map(state.projects.map((p) => [p.id, p]));
  const headers = [
    "Canonical Filename", "Ledger Folder", "Original Filename", "Channel",
    "Merchant", "Normalized Merchant", "Category", "Date", "Subtotal", "Tax",
    "Total", "Currency", "Language", "Refund", "Payment Method", "Ref #",
    "Quality Score", "Status", "Approval", "Match Confidence", "Match Score",
    "Matched Expense ID", "Project Code", "Duplicate Of", "Extraction Method", "Match Reasons",
  ];
  const rows = [headers.map(neutralizeCsvCell).join(",")];
  for (const r of state.receipts) {
    const proj = r.matched_project_id ? projMap.get(r.matched_project_id) : null;
    rows.push(
      [
        r.canonical_filename, r.ledger_folder, r.original_filename ?? "", r.source_channel,
        r.merchant ?? "", r.merchant_normalized ?? "", r.category ?? "", r.transaction_date ?? "",
        r.subtotal?.amount ?? "", r.tax?.amount ?? "", r.total?.amount ?? "", r.currency,
        r.language, r.is_refund ? "YES" : "NO", r.payment_method ?? "", r.transaction_ref ?? "",
        r.document_quality_score, r.status, r.approval_status, r.match_confidence,
        r.match_score.toFixed(4), r.matched_expense_id ?? "", proj?.code ?? "UNASSIGNED",
        r.duplicate_of ?? "", r.extraction_method, r.match_reasons.join("; "),
      ]
        .map(neutralizeCsvCell)
        .join(",")
    );
  }
  return `\uFEFF${rows.join("\n")}`;
}

export function exportTaxCsv(state: LedgerState): string {
  const headers = ["Date", "Merchant", "Currency", "Subtotal", "Tax", "Total", "Category", "Ref #", "Canonical Filename"];
  const rows = [headers.map(neutralizeCsvCell).join(",")];
  for (const r of state.receipts.filter((item) => item.status !== ReceiptStatus.REJECTED)) {
    rows.push(
      [
        r.transaction_date ?? "", r.merchant ?? "", r.currency,
        r.subtotal?.amount ?? "", r.tax?.amount ?? "0.00", r.total?.amount ?? "",
        r.category ?? "", r.transaction_ref ?? "", r.canonical_filename,
      ]
        .map(neutralizeCsvCell)
        .join(",")
    );
  }
  return `\uFEFF${rows.join("\n")}`;
}

export function exportExceptionsCsv(state: LedgerState): string {
  const headers = ["Anomaly ID", "Severity", "Rule Code", "Status", "Title", "Description", "Receipt ID", "Expense ID", "Created At"];
  const rows = [headers.map(neutralizeCsvCell).join(",")];
  for (const a of state.anomalies) {
    rows.push(
      [a.id, a.severity, a.rule_code, a.status, a.title, a.description, a.receipt_id ?? "", a.expense_id ?? "", a.created_at]
        .map(neutralizeCsvCell)
        .join(",")
    );
  }
  return `\uFEFF${rows.join("\n")}`;
}

export function exportNamingManifest(state: LedgerState) {
  return {
    brand: BRAND_LABEL,
    generated_at: new Date().toISOString(),
    total_files: state.receipts.length,
    mappings: state.receipts.map((r) => ({
      receipt_id: r.id,
      original_filename: r.original_filename,
      source_channel: r.source_channel,
      target_folder: r.ledger_folder,
      canonical_filename: r.canonical_filename,
      target_path: `${r.ledger_folder}/${r.canonical_filename}`,
      status: r.status,
      approval_status: r.approval_status,
      duplicate_of: r.duplicate_of,
    })),
  };
}

export function exportPrintableReportHtml(state: LedgerState): string {
  const t = state.analytics.totals;
  const rows = state.receipts
    .map(
      (r) => `<tr>
        <td>${escapeHtml(r.merchant || r.original_filename || "—")}</td>
        <td style="font-family:monospace;font-size:11px">${escapeHtml(r.canonical_filename)}</td>
        <td>${escapeHtml(r.transaction_date || "—")}</td>
        <td style="text-align:right;font-family:monospace">${escapeHtml(r.currency)} ${escapeHtml(r.total?.amount || "0.00")}</td>
        <td style="text-align:right;font-family:monospace">${escapeHtml(r.tax?.amount || "0.00")}</td>
        <td>${escapeHtml(r.status)}</td>
        <td style="text-align:right;font-family:monospace">${Math.round(r.match_score * 100)}%</td>
      </tr>`
    )
    .join("");

  const anomalyRows = state.anomalies
    .filter((a) => a.status === "open")
    .map(
      (a) => `<tr>
        <td>${escapeHtml(a.severity.toUpperCase())}</td>
        <td style="font-family:monospace">${escapeHtml(a.rule_code)}</td>
        <td>${escapeHtml(a.title)}</td>
        <td>${escapeHtml(a.description)}</td>
      </tr>`
    )
    .join("");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>ReceiptFlow Infinity — Executive Reconciliation Statement</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #111827; margin: 36px; line-height: 1.45; }
  h1 { margin: 0; font-size: 26px; }
  .meta { color: #4b5563; font-size: 13px; margin: 6px 0 24px; }
  .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 24px; }
  .kpi { border: 1px solid #d1d5db; padding: 12px; border-radius: 6px; }
  .kpi-label { font-size: 11px; color: #6b7280; text-transform: uppercase; }
  .kpi-val { font-size: 20px; font-weight: 700; margin-top: 4px; font-family: monospace; }
  h2 { font-size: 16px; margin: 24px 0 8px; border-bottom: 1px solid #d1d5db; padding-bottom: 4px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; margin-bottom: 20px; }
  th, td { border-bottom: 1px solid #e5e7eb; padding: 7px 8px; text-align: left; }
  th { background: #f3f4f6; font-weight: 600; }
  @media print { button { display: none; } body { margin: 16px; } }
</style>
</head>
<body>
  <div style="display:flex;justify-content:space-between;align-items:center">
    <div>
      <div style="font-size:11px;letter-spacing:0.12em;color:#9e7b36;font-weight:700">CLOUD DYNASTY · RECEIPTFLOW INFINITY</div>
      <h1>Executive Reconciliation Statement</h1>
      <div class="meta">Generated ${escapeHtml(new Date().toISOString())} · Run ID ${escapeHtml(state.report.run_id.slice(0, 8))}</div>
    </div>
    <button onclick="window.print()" style="padding:8px 14px;cursor:pointer">Print / Save PDF</button>
  </div>
  <div class="kpis">
    <div class="kpi"><div class="kpi-label">Total Receipts</div><div class="kpi-val">${t.receipt_count}</div></div>
    <div class="kpi"><div class="kpi-label">Reconciled Amount</div><div class="kpi-val">$${escapeHtml(t.reconciled_amount)}</div></div>
    <div class="kpi"><div class="kpi-label">Reconciliation Rate</div><div class="kpi-val">${t.reconciliation_rate_pct}%</div></div>
    <div class="kpi"><div class="kpi-label">Open Review Flags</div><div class="kpi-val">${t.open_anomalies}</div></div>
  </div>
  <h2>Normalized Receipt Ledger</h2>
  <table>
    <thead><tr><th>Merchant</th><th>Canonical Name</th><th>Date</th><th style="text-align:right">Total</th><th style="text-align:right">Tax</th><th>Status</th><th style="text-align:right">Score</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <h2>Open Anomaly &amp; Policy Review Flags</h2>
  <table>
    <thead><tr><th>Severity</th><th>Rule</th><th>Title</th><th>Details</th></tr></thead>
    <tbody>${anomalyRows || '<tr><td colspan="4">No open anomalies.</td></tr>'}</tbody>
  </table>
</body>
</html>`;
}
