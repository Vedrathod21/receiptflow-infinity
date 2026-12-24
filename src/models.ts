/**
 * Data models for ReceiptFlow Reconcile.
 * Cloud Dynasty design tokens applied conceptually in metadata.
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

export interface Money {
  amount: string; // Decimal string preserved for precision (e.g. "48.75")
  currency: string;
}

export interface LineItem {
  [key: string]: unknown;
}

export interface NormalizedReceipt {
  id: string;
  source_channel: CaptureChannel;
  original_filename: string | null;
  original_path: string | null;

  // Core extracted fields
  merchant: string | null;
  merchant_normalized: string | null;
  transaction_date: string | null; // ISO YYYY-MM-DD
  total: Money | null;
  tax: Money | null;
  subtotal: Money | null;
  currency: string;

  // Line items (simplified)
  line_items: LineItem[];

  // Raw OCR / extraction artifacts
  raw_text: string | null;
  extraction_confidence: number;
  extraction_method: string;

  // Matching
  status: ReceiptStatus;
  matched_expense_id: string | null;
  matched_project_id: string | null;
  match_score: number;
  match_confidence: MatchConfidence;
  match_reasons: string[];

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
  description: string;
  amount: Money;
  expense_date: string; // ISO YYYY-MM-DD
  merchant_hint: string | null;
  category: string | null;
  status: string;
  created_at: string;
}

export interface Project {
  id: string;
  name: string;
  code: string | null;
  budget: Money | null;
  owner: string | null;
  status: string;
}

export interface MatchResult {
  receipt_id: string;
  expense_id: string | null;
  project_id: string | null;
  score: number;
  confidence: MatchConfidence;
  reasons: string[];
  suggested_action: "auto_accept" | "review" | "no_match";
}

export interface ReconciliationReport {
  run_id: string;
  started_at: string;
  finished_at: string | null;
  receipts_processed: number;
  matched: number;
  partial: number;
  unmatched: number;
  high_confidence: number;
  medium_confidence: number;
  low_confidence: number;
  results: MatchResult[];
  brand: string;
}

export const BRAND_LABEL = "Cloud Dynasty · ReceiptFlow Reconcile";

export function makeMoney(amount: number | string, currency = "USD"): Money {
  const num = typeof amount === "number" ? amount : Number(String(amount).replace(/,/g, ""));
  if (!Number.isFinite(num)) {
    throw new Error(`Invalid monetary amount: ${amount}`);
  }
  return { amount: num.toFixed(2), currency };
}
