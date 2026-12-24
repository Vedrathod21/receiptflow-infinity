/**
 * ReceiptFlow Reconcile — orchestration engine.
 * Cloud Dynasty product.
 */

import fs from "node:fs";
import path from "node:path";
import { reconcile } from "./matcher.js";
import {
  BRAND_LABEL,
  CaptureChannel,
  Expense,
  MatchResult,
  NormalizedReceipt,
  Project,
  ReconciliationReport,
  makeMoney,
} from "./models.js";
import { batchNormalize, normalizeReceipt } from "./normalizer.js";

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
  const yyyy = String(d.getUTCFullYear());
  return `${dd}/${mm}/${yyyy}`;
}

function formatMonthDate(d: Date): string {
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, "0")}, ${d.getUTCFullYear()}`;
}

export function loadDemoExpenses(): Expense[] {
  const now = new Date().toISOString();
  return [
    {
      id: "exp-001",
      project_id: "prj-alpha",
      description: "Client lunch – downtown",
      amount: makeMoney("48.75"),
      expense_date: formatIsoDate(dateDaysAgo(2)),
      merchant_hint: "Olive Garden",
      category: "Meals",
      status: "open",
      created_at: now,
    },
    {
      id: "exp-002",
      project_id: "prj-alpha",
      description: "Uber to airport",
      amount: makeMoney("32.40"),
      expense_date: formatIsoDate(dateDaysAgo(5)),
      merchant_hint: "Uber",
      category: "Travel",
      status: "open",
      created_at: now,
    },
    {
      id: "exp-003",
      project_id: "prj-beta",
      description: "Office supplies",
      amount: makeMoney("112.99"),
      expense_date: formatIsoDate(dateDaysAgo(1)),
      merchant_hint: "Staples",
      category: "Supplies",
      status: "open",
      created_at: now,
    },
    {
      id: "exp-004",
      project_id: "prj-beta",
      description: "Coffee meeting",
      amount: makeMoney("14.50"),
      expense_date: formatIsoDate(dateDaysAgo(3)),
      merchant_hint: "Starbucks",
      category: "Meals",
      status: "open",
      created_at: now,
    },
    {
      id: "exp-005",
      project_id: "prj-gamma",
      description: "Cloud hosting invoice",
      amount: makeMoney("249.00"),
      expense_date: formatIsoDate(dateDaysAgo(7)),
      merchant_hint: "Amazon Web Services",
      category: "Software",
      status: "open",
      created_at: now,
    },
  ];
}

export function loadDemoProjects(): Project[] {
  return [
    { id: "prj-alpha", name: "Alpha Consulting Engagement", code: "ALPHA", budget: null, owner: null, status: "active" },
    { id: "prj-beta", name: "Beta Internal Ops", code: "BETA", budget: null, owner: null, status: "active" },
    { id: "prj-gamma", name: "Gamma Platform", code: "GAMMA", budget: null, owner: null, status: "active" },
  ];
}

export function loadDemoReceiptTexts(): Array<[string, string]> {
  const today = dateDaysAgo(0);
  const d1 = formatUsDate(dateDaysAgo(2));
  const d2 = formatIsoDate(dateDaysAgo(5));
  const d3 = formatMonthDate(dateDaysAgo(1));
  const d4 = formatUsDate(dateDaysAgo(3), true);
  const d5 = formatDmyDate(dateDaysAgo(7));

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
Store #4821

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
  ];
}

export interface DemoSummary {
  brand: string;
  receipts_processed: number;
  matched_high: number;
  partial: number;
  unmatched: number;
  run_id: string;
  artifacts: {
    normalized_receipts: string;
    report: string;
    samples: string;
  };
  per_receipt: Array<{
    file: string | null;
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

export interface DemoRunPayload {
  summary: DemoSummary;
  receipts: NormalizedReceipt[];
  report: ReconciliationReport;
  expenses: Expense[];
  projects: Project[];
}

export function runDemo(outputDir?: string): DemoRunPayload {
  const dir = outputDir ?? path.resolve(process.cwd(), "demo");
  const samplesDir = path.join(dir, "sample_receipts");
  fs.mkdirSync(samplesDir, { recursive: true });

  const samplePairs = loadDemoReceiptTexts();
  const paths: string[] = [];
  for (const [name, text] of samplePairs) {
    const p = path.join(samplesDir, name);
    fs.writeFileSync(p, text, "utf8");
    paths.push(p);
  }

  const receipts = batchNormalize(paths);
  const expenses = loadDemoExpenses();
  const projects = loadDemoProjects();
  const report = reconcile(receipts, expenses, projects, 0.40);

  const receiptsPath = path.join(dir, "normalized_receipts.json");
  const reportPath = path.join(dir, "reconciliation_report.json");
  const summaryPath = path.join(dir, "demo_summary.json");

  fs.writeFileSync(receiptsPath, JSON.stringify(receipts, null, 2), "utf8");
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8");

  const summary: DemoSummary = {
    brand: BRAND_LABEL,
    receipts_processed: report.receipts_processed,
    matched_high: report.high_confidence,
    partial: report.partial,
    unmatched: report.unmatched,
    run_id: report.run_id,
    artifacts: {
      normalized_receipts: path.relative(process.cwd(), receiptsPath),
      report: path.relative(process.cwd(), reportPath),
      samples: path.relative(process.cwd(), samplesDir),
    },
    per_receipt: receipts.map((r) => ({
      file: r.original_filename,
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

  fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2), "utf8");
  return { summary, receipts, report, expenses, projects };
}

export function processReceiptInput(options: {
  filename?: string;
  rawText: string;
  channel?: CaptureChannel;
  expenses: Expense[];
  projects?: Project[];
  minScore?: number;
}): { receipt: NormalizedReceipt; match: MatchResult } {
  const rec = normalizeReceipt(
    options.filename || "uploaded_receipt.txt",
    options.channel,
    options.rawText
  );
  const report = reconcile(
    [rec],
    options.expenses,
    options.projects ?? [],
    options.minScore ?? 0.40
  );
  return { receipt: rec, match: report.results[0] };
}
