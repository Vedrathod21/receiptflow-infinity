/**
 * Data models for ReceiptFlow Infinity (by Cloud Dynasty).
 * Preserves all existing ReceiptFlow Reconcile types and extends them
 * with enterprise financial intelligence entities.
 */

export enum CaptureChannel {
  PAPER_SCAN = "paper_scan",
  MOBILE_PHOTO = "mobile_photo",
  PDF_UPLOAD = "pdf_upload",
  EMAIL_ATTACHMENT = "email_attachment",
  CLOUD_DRIVE = "cloud_drive",
  API_INGEST = "api_ingest",
  UNKNOWN = "unknown",
}

export enum ReceiptStatus {
  RAW = "raw",
  NORMALIZED = "normalized",
  MATCHED = "matched",
  PARTIAL = "partial",
  UNMATCHED = "unmatched",
  VERIFIED = "verified",
  REJECTED = "rejected",
}

export enum MatchConfidence {
  HIGH = "high", // >= 0.85
  MEDIUM = "medium", // 0.60 - 0.84
  LOW = "low", // 0.40 - 0.59
  NONE = "none", // < 0.40
}

export enum ApprovalStatus {
  PENDING = "pending",
  APPROVED = "approved",
  REJECTED = "rejected",
  AUTO_APPROVED = "auto_approved",
}

export type AnomalySeverity = "low" | "medium" | "high";
export type AnomalyStatus = "open" | "resolved" | "dismissed";

export interface Money {
  amount: string; // Decimal string preserved for precision (e.g. "48.75")
  currency: string;
}

export interface LineItem {
  description: string;
  amount: string;
}

export interface MatchWeights {
  amount: number;
  date: number;
  merchant: number;
  project: number;
}

export interface ScoreBreakdown {
  amount: number;
  date: number;
  merchant: number;
  project: number;
  weights: MatchWeights;
}

export interface DocumentVersion {
  version: number;
  timestamp: string;
  actor: string;
  reason: string;
  merchant: string | null;
  transaction_date: string | null;
  total_amount: string | null;
  currency: string;
  status: ReceiptStatus;
  matched_expense_id: string | null;
}

export interface NormalizedReceipt {
  id: string;
  source_channel: CaptureChannel;
  original_filename: string | null;
  original_path: string | null;
  canonical_filename: string;
  ledger_folder: string;

  // Core extracted fields
  merchant: string | null;
  merchant_normalized: string | null;
  transaction_date: string | null; // ISO YYYY-MM-DD
  total: Money | null;
  tax: Money | null;
  subtotal: Money | null;
  payment_method: string | null;
  transaction_ref: string | null;
  category: string | null;
  currency: string;
  language: string;
  is_refund: boolean;

  // Document intelligence
  line_items: LineItem[];
  raw_text: string | null;
  extraction_confidence: number;
  extraction_method: string;
  document_quality_score: number; // 0-100
  document_quality_notes: string[];
  page_count: number;
  image_preview_url?: string | null;

  // Matching & audit
  status: ReceiptStatus;
  approval_status: ApprovalStatus;
  matched_expense_id: string | null;
  matched_project_id: string | null;
  department_id: string | null;
  match_score: number;
  match_confidence: MatchConfidence;
  match_reasons: string[];
  score_breakdown: ScoreBreakdown | null;
  duplicate_of: string | null;
  manual_override: boolean;
  version_history: DocumentVersion[];

  // Metadata
  created_at: string;
  updated_at: string;
  tags: string[];
  notes: string | null;

  // Cloud Dynasty brand marker
  brand: string;
}

export interface Expense {
  id: string;
  project_id: string | null;
  department_id: string | null;
  description: string;
  amount: Money;
  tax_amount: Money | null;
  expense_date: string; // ISO YYYY-MM-DD
  merchant_hint: string | null;
  transaction_ref: string | null;
  category: string | null;
  status: string;
  approval_status: ApprovalStatus;
  reimbursement_status: "none" | "pending" | "reimbursed";
  is_recurring: boolean;
  created_at: string;
}

export interface Project {
  id: string;
  name: string;
  code: string | null;
  department_id: string | null;
  budget: Money | null;
  owner: string | null;
  status: string;
}

export interface Department {
  id: string;
  name: string;
  code: string;
  budget: Money | null;
  lead: string | null;
}

export interface Budget {
  id: string;
  name: string;
  scope_type: "project" | "department" | "category" | "global";
  scope_id: string | null;
  period: string; // e.g. "2026-12"
  limit_amount: Money;
  alert_threshold_pct: number; // e.g. 80
  created_at: string;
}

export interface ExpensePolicy {
  id: string;
  name: string;
  max_amount: Money;
  require_receipt_above: Money;
  allowed_currencies: string[];
  auto_approve_high_confidence_below: Money | null;
  active: boolean;
}

export interface AnomalyAlert {
  id: string;
  severity: AnomalySeverity;
  rule_code: string;
  title: string;
  description: string;
  receipt_id: string | null;
  expense_id: string | null;
  status: AnomalyStatus;
  created_at: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actor: string;
  role: string;
  action: string;
  entity_type: string;
  entity_id: string;
  summary: string;
}

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  severity: "info" | "warning" | "error" | "success";
  read: boolean;
  created_at: string;
  entity_type: string | null;
  entity_id: string | null;
}

export interface AutomationRule {
  id: string;
  name: string;
  trigger: string;
  condition: string;
  action: string;
  enabled: boolean;
  runs_count: number;
  last_run_at: string | null;
}

export interface IntegrationConnector {
  id: string;
  name: string;
  category: string;
  status: "connected" | "requires_config";
  env_keys: string[];
  description: string;
}

export interface MatchResult {
  receipt_id: string;
  expense_id: string | null;
  project_id: string | null;
  score: number;
  confidence: MatchConfidence;
  reasons: string[];
  suggested_action: "auto_accept" | "review" | "no_match";
  breakdown: ScoreBreakdown | null;
}

export interface ReconciliationReport {
  run_id: string;
  started_at: string;
  finished_at: string | null;
  receipts_processed: number;
  matched: number;
  partial: number;
  unmatched: number;
  verified: number;
  rejected: number;
  duplicates: number;
  high_confidence: number;
  medium_confidence: number;
  low_confidence: number;
  results: MatchResult[];
  brand: string;
}

export interface ReconciliationRunRecord {
  run_id: string;
  finished_at: string;
  receipts_processed: number;
  matched: number;
  partial: number;
  unmatched: number;
  verified: number;
  duplicates: number;
  min_score: number;
}

export interface FinancialPeriod {
  period: string; // YYYY-MM
  status: "open" | "closed";
  closed_at: string | null;
  closed_by: string | null;
}

export interface ExpenseCoverage {
  expense_id: string;
  linked_receipt_count: number;
  linked_total: string;
  expected_amount: string;
  variance: string;
  coverage_state: "missing" | "partial" | "covered" | "overpaid";
}

export const BRAND_LABEL = "Cloud Dynasty · ReceiptFlow Infinity";

export function makeMoney(amount: number | string, currency = "USD"): Money {
  const num = typeof amount === "number" ? amount : Number(String(amount).replace(/,/g, ""));
  if (!Number.isFinite(num)) {
    throw new Error(`Invalid monetary amount: ${amount}`);
  }
  return { amount: num.toFixed(2), currency };
}

export function addMoneyCents(values: Array<number | string | null | undefined>): string {
  let cents = 0;
  for (const v of values) {
    if (v === null || v === undefined || v === "") continue;
    const n = Number(v);
    if (Number.isFinite(n)) cents += Math.round(n * 100);
  }
  return (cents / 100).toFixed(2);
}
