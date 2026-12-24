/**
 * Cross-channel receipt & invoice normalization engine.
 * Supports PDF (multi-page via unpdf), image/scan metadata, email/text extraction,
 * language detection, refund detection, transaction refs, document quality scoring,
 * category suggestions, canonical audit filename generation, and line-item parsing.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { extractText as unpdfExtractText, getDocumentProxy } from "unpdf";
import {
  ApprovalStatus,
  BRAND_LABEL,
  CaptureChannel,
  LineItem,
  MatchConfidence,
  Money,
  NormalizedReceipt,
  ReceiptStatus,
  makeMoney,
} from "./models.js";

const MERCHANT_NOISE =
  /\b(receipt|invoice|tax|total|subtotal|change|cash|card|visa|mastercard|amex|thank you|please come again|store|www\.|http|tel:|phone|server:|account:|service period|credit memo|refund|order #|invoice #|confirmation)\b/i;

const AMOUNT_RE =
  /(?:grand\s*total|total\s*amount\s*due|amount\s*due|total\s*refund|refund\s*amount|total|balance|due|sum)[:\s]*(-?[$€£]?\s*-?[\d,]+\.?\d{0,2})/gi;
const SUBTOTAL_RE = /(?:sub\s*-?\s*total|sous\s*-?\s*total|zwischensumme)[:\s]*[$€£]?\s*([\d,]+\.\d{2})/i;
const TAX_RE = /(?:sales\s*tax|taxes?\s*(?:&|and)\s*fees?|vat|gst|mwst|tva|tax)[:\s]*[$€£]?\s*([\d,]+\.\d{2})/i;
const SIMPLE_AMOUNT_RE = /[$€£]\s*([\d,]+\.\d{2})/g;
const DATE_RE =
  /(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})|(\d{4}[/-]\d{1,2}[/-]\d{1,2})|((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+\d{2,4})/gi;

const PAYMENT_RE =
  /\b(visa|mastercard|amex|american express|discover|debit|credit|ach|wire|cash|sepa)(?:\s*(?:ending in|card|\*{2,4}|#)?\s*(\d{4}))?\b/i;

const TX_REF_RE =
  /\b(?:invoice|facture|rechnung|inv|order|receipt|confirmation|ref|txn|account)\s*(?:(?:#|no\.?|id|number)[:\s]*|[:\s]+)([A-Z0-9][A-Z0-9\-]{3,24})\b/i;

const REFUND_RE = /\b(refund|credit\s*memo|reversal|returned|chargeback|amount\s*refunded)\b/i;

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

const MERCHANT_ALIASES: Record<string, string> = {
  "starbucks coffee": "starbucks",
  mcdonalds: "mcdonald's",
  "mcdonald s": "mcdonald's",
  "uber technologies": "uber",
  "uber trip": "uber",
  "amazon web services": "aws",
  "amazon com": "amazon",
  "amazon.com": "amazon",
  "walmart supercenter": "walmart",
  "target corporation": "target",
  "hilton hotels": "hilton",
  "marriott international": "marriott",
  "delta air lines": "delta airlines",
};

export function detectChannel(filePathOrName: string): CaptureChannel {
  const ext = path.extname(filePathOrName).toLowerCase();
  const base = path.basename(filePathOrName).toLowerCase();
  if (ext === ".pdf") return CaptureChannel.PDF_UPLOAD;
  if ([".jpg", ".jpeg", ".png", ".webp", ".heic", ".tiff", ".tif", ".bmp"].includes(ext)) {
    if (["scan", "scanner", "camscanner"].some((k) => base.includes(k))) {
      return CaptureChannel.PAPER_SCAN;
    }
    return CaptureChannel.MOBILE_PHOTO;
  }
  if ([".eml", ".msg"].includes(ext)) return CaptureChannel.EMAIL_ATTACHMENT;
  if (base.startsWith("scan_") || base.includes("scanner")) return CaptureChannel.PAPER_SCAN;
  if (base.startsWith("photo_") || base.startsWith("mobile_photo_") || base.includes("camera")) {
    return CaptureChannel.MOBILE_PHOTO;
  }
  if (base.startsWith("pdf_")) return CaptureChannel.PDF_UPLOAD;
  if (base.startsWith("email_") || base.startsWith("eml_")) return CaptureChannel.EMAIL_ATTACHMENT;
  return CaptureChannel.UNKNOWN;
}

export function slugifySegment(value: string | null | undefined, fallback: string): string {
  const clean = (value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return clean || fallback;
}

export function buildCanonicalNaming(
  receipt: Pick<
    NormalizedReceipt,
    "transaction_date" | "merchant" | "merchant_normalized" | "total" | "source_channel" | "original_filename"
  >,
  projectCode?: string | null
): { canonical_filename: string; ledger_folder: string } {
  const datePart = receipt.transaction_date || "undated";
  const [year, month] = receipt.transaction_date
    ? receipt.transaction_date.split("-")
    : ["undated", "00"];
  const merchantSlug = slugifySegment(receipt.merchant_normalized || receipt.merchant, "unknown-merchant");
  const amountPart = receipt.total ? receipt.total.amount : "0.00";
  const channelSlug = slugifySegment(receipt.source_channel, "unknown");
  const projSlug = projectCode ? projectCode.toUpperCase().replace(/[^A-Z0-9_-]/g, "") : "UNASSIGNED";
  const rawExt = path.extname(receipt.original_filename || "").toLowerCase();
  const ext = rawExt && /^\.[a-z0-9]{1,5}$/.test(rawExt) ? rawExt : ".txt";

  return {
    canonical_filename: `${datePart}_${merchantSlug}_${amountPart}_${channelSlug}_${projSlug}${ext}`,
    ledger_folder: `ledger/${year}/${month}/${projSlug}`,
  };
}

export async function extractPdfTextFromBase64(
  base64Data: string
): Promise<[string, number, string, number]> {
  try {
    const cleanBase64 = base64Data.includes(",") ? base64Data.split(",")[1] : base64Data;
    const bytes = new Uint8Array(Buffer.from(cleanBase64, "base64"));
    if (bytes.byteLength === 0) return ["", 0.0, "pdf_empty", 0];
    const pdf = await getDocumentProxy(bytes);
    const pageCount = pdf.numPages || 1;
    const { text } = await unpdfExtractText(pdf, { mergePages: true });
    const full = (typeof text === "string" ? text : String(text ?? "")).trim();
    if (full.length > 0) return [full, 0.88, "unpdf", pageCount];
    return [
      "[Scanned PDF contains no embedded text layer — run AI Extract or enter OCR text]",
      0.1,
      "pdf_no_text_layer",
      pageCount,
    ];
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return [`[PDF extraction error: ${message}]`, 0.0, "pdf_error", 0];
  }
}

export function extractText(filePath: string): [string, number, string] {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".pdf") return ["[PDF file requires async upload parsing]", 0.0, "pdf_pending"];
  if ([".jpg", ".jpeg", ".png", ".webp", ".tiff", ".tif", ".bmp", ".heic"].includes(ext)) {
    return [
      "[Image captured — run AI Extract or enter OCR text in the review drawer]",
      0.1,
      "image_manual_ocr",
    ];
  }
  if ([".txt", ".csv", ".eml"].includes(ext)) {
    try {
      const text = fs.readFileSync(filePath, "utf8");
      return [text, text.trim() ? 0.95 : 0.05, "plaintext"];
    } catch (err) {
      return [err instanceof Error ? err.message : String(err), 0.0, "error"];
    }
  }
  return ["", 0.0, "unsupported"];
}

export function parseCurrency(text: string): string {
  if (/\bEUR\b|€/.test(text)) return "EUR";
  if (/\bGBP\b|£/.test(text)) return "GBP";
  if (/\bCAD\b|C\$/.test(text)) return "CAD";
  if (/\bAUD\b|A\$/.test(text)) return "AUD";
  if (/\bJPY\b|¥/.test(text)) return "JPY";
  if (/\bINR\b|₹/.test(text)) return "INR";
  return "USD";
}

export function detectDocumentLanguage(text: string): string {
  const lower = text.toLowerCase();
  if (/\b(facture|tva|montant|merci|sous-total)\b/.test(lower)) return "fr";
  if (/\b(rechnung|mwst|gesamt|betrag|danke|zwischensumme)\b/.test(lower)) return "de";
  if (/\b(factura|iva|importe|gracias|fecha)\b/.test(lower)) return "es";
  return "en";
}

export function detectRefundOrReversal(text: string): boolean {
  return REFUND_RE.test(text);
}

export function parseTransactionRef(text: string): string | null {
  const m = text.match(TX_REF_RE);
  return m ? m[1].trim() : null;
}

export function parseAmount(text: string): Money | null {
  const currency = parseCurrency(text);
  const explicit: number[] = [];
  for (const m of text.matchAll(AMOUNT_RE)) {
    const cleaned = m[1].replace(/[$€£,\s]/g, "");
    const val = Number(cleaned);
    if (Number.isFinite(val) && val !== 0) {
      explicit.push(Math.abs(val));
    }
  }
  if (explicit.length > 0) return makeMoney(explicit[explicit.length - 1], currency);

  const candidates: number[] = [];
  for (const m of text.matchAll(SIMPLE_AMOUNT_RE)) {
    const val = Number(m[1].replace(/,/g, ""));
    if (Number.isFinite(val)) candidates.push(val);
  }
  if (candidates.length > 0) return makeMoney(Math.max(...candidates), currency);
  return null;
}

export function parseSubtotal(text: string): Money | null {
  const m = text.match(SUBTOTAL_RE);
  if (!m) return null;
  const val = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(val) ? makeMoney(val, parseCurrency(text)) : null;
}

export function parseTax(text: string): Money | null {
  const m = text.match(TAX_RE);
  if (!m) return null;
  const val = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(val) ? makeMoney(val, parseCurrency(text)) : null;
}

export function parsePaymentMethod(text: string): string | null {
  const m = text.match(PAYMENT_RE);
  if (!m) return null;
  const brand = m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase();
  const normalizedBrand =
    brand === "Ach" ? "ACH" : brand === "Sepa" ? "SEPA" : brand === "American express" ? "Amex" : brand;
  return m[2] ? `${normalizedBrand} ••${m[2]}` : normalizedBrand;
}

export function parseLineItems(text: string): LineItem[] {
  const items: LineItem[] = [];
  const skipLine = /\b(subtotal|sub\s*total|total|tax|vat|gst|mwst|tva|amount\s*due|balance|change|tip|fare|taxes\s*&?\s*fees|refund)\b/i;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || skipLine.test(line)) continue;
    const m = line.match(/^(.+?)\s{2,}(?:\d+\s+)?[$€£]?\s*([\d,]+\.\d{2})\s*$/);
    const mSingle = !m ? line.match(/^([A-Za-z][A-Za-z0-9\s\-&/]+?)\s+[$€£]\s*([\d,]+\.\d{2})\s*$/) : null;
    const hit = m || mSingle;
    if (hit) {
      const desc = hit[1].trim();
      const val = Number(hit[2].replace(/,/g, ""));
      if (desc.length >= 2 && Number.isFinite(val) && val > 0) {
        items.push({ description: desc, amount: val.toFixed(2) });
      }
    }
    if (items.length >= 25) break;
  }
  return items;
}

export function suggestCategory(merchant: string | null, text: string): string {
  const hay = `${merchant ?? ""} ${text.slice(0, 500)}`.toLowerCase();
  if (/\b(uber|lyft|taxi|delta|united|airlines|airport|parking|rail|fare|terminal)\b/.test(hay)) return "Travel";
  if (/\b(hotel|hilton|marriott|hyatt|airbnb|lodging|night|check-?in)\b/.test(hay)) return "Lodging";
  if (/\b(starbucks|coffee|olive garden|restaurant|cafe|lunch|dinner|latte|dining|bakery)\b/.test(hay)) return "Meals";
  if (/\b(aws|amazon web services|azure|gcp|cloud|ec2|s3|saas|hosting|software|github|openai)\b/.test(hay)) return "Software";
  if (/\b(staples|paper|organizer|usb|office|supplies|printer|toner|hardware|screwdriver)\b/.test(hay)) return "Supplies";
  if (/\b(verizon|at&t|electric|internet|telecom|utility)\b/.test(hay)) return "Utilities";
  return "General";
}

export function assessDocumentQuality(params: {
  text: string;
  confidence: number;
  merchant: string | null;
  txDate: string | null;
  total: Money | null;
  subtotal: Money | null;
  tax: Money | null;
}): { score: number; notes: string[] } {
  let score = 0;
  const notes: string[] = [];

  if (params.text.trim().length >= 30 && !params.text.trim().startsWith("[")) {
    score += 20;
  } else {
    notes.push("Low or missing extracted text volume");
  }
  if (params.merchant) score += 20;
  else notes.push("Merchant name missing");
  if (params.txDate) score += 20;
  else notes.push("Transaction date missing");
  if (params.total) score += 25;
  else notes.push("Total amount missing");
  if (params.confidence >= 0.75) score += 15;
  else if (params.confidence >= 0.4) score += 8;
  else notes.push("Low extraction confidence");

  if (params.subtotal && params.tax && params.total) {
    const sum = Number(params.subtotal.amount) + Number(params.tax.amount);
    const tot = Number(params.total.amount);
    if (Math.abs(sum - tot) > 0.5) {
      score = Math.max(20, score - 15);
      notes.push(`Subtotal ($${params.subtotal.amount}) + tax ($${params.tax.amount}) != total ($${params.total.amount})`);
    }
  }

  return { score: Math.min(100, score), notes };
}

function isValidYmd(year: number, month: number, day: number): boolean {
  const maxYear = new Date().getUTCFullYear() + 1;
  if (year < 2000 || year > maxYear) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

function formatYmd(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function parseDate(text: string): string | null {
  for (const m of text.matchAll(DATE_RE)) {
    const raw = m[1] || m[2] || m[3];
    if (!raw) continue;

    const isoMatch = raw.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
    if (isoMatch) {
      const y = Number(isoMatch[1]);
      const mo = Number(isoMatch[2]);
      const d = Number(isoMatch[3]);
      if (isValidYmd(y, mo, d)) return formatYmd(y, mo, d);
      continue;
    }

    const numMatch = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
    if (numMatch) {
      const a = Number(numMatch[1]);
      const b = Number(numMatch[2]);
      let y = Number(numMatch[3]);
      if (y < 100) y += 2000;
      if (a <= 12 && isValidYmd(y, a, b)) return formatYmd(y, a, b);
      if (b <= 12 && isValidYmd(y, b, a)) return formatYmd(y, b, a);
      continue;
    }

    const namedMatch = raw.match(/^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{2,4})$/);
    if (namedMatch) {
      const mo = MONTH_MAP[namedMatch[1].toLowerCase()];
      const d = Number(namedMatch[2]);
      let y = Number(namedMatch[3]);
      if (y < 100) y += 2000;
      if (mo && isValidYmd(y, mo, d)) return formatYmd(y, mo, d);
    }
  }
  return null;
}

function toTitleCase(input: string): string {
  return input.toLowerCase().replace(/\b([a-z])/g, (ch) => ch.toUpperCase());
}

export function extractMerchant(text: string): string | null {
  const lines = text.split(/\r?\n/).map((ln) => ln.trim()).filter(Boolean);
  for (const ln of lines.slice(0, 12)) {
    if (ln.length < 3 || ln.length > 60) continue;
    if (ln.startsWith("[")) continue;
    if (MERCHANT_NOISE.test(ln)) continue;
    if (/\d{2,}[/-]\d/.test(ln)) continue;
    if (/^[\d\s$€£.,]+$/.test(ln)) continue;
    const cleaned = ln.replace(/[^\w\s&\-.']/g, " ").replace(/\s+/g, " ").trim();
    if (cleaned && !/^(http|www)/i.test(cleaned)) return toTitleCase(cleaned);
  }
  return null;
}

export function normalizeMerchant(name: string | null): string | null {
  if (!name) return null;
  const n = name.toLowerCase().replace(/[^\w\s]/g, "").replace(/\s+/g, " ").trim();
  for (const [k, v] of Object.entries(MERCHANT_ALIASES)) {
    if (n.includes(k)) return v;
  }
  return n;
}

export function normalizeReceipt(
  filePathOrName: string | null,
  channel?: CaptureChannel,
  rawTextOverride?: string | null,
  metaOverride?: {
    extractionConfidence?: number;
    extractionMethod?: string;
    imagePreviewUrl?: string | null;
    pageCount?: number;
  }
): NormalizedReceipt {
  const target = filePathOrName || "virtual.txt";
  const exists = filePathOrName ? fs.existsSync(target) : false;
  const resolvedChannel = channel ?? detectChannel(target);

  let text = "";
  let conf = 0.0;
  let method = "heuristic";

  if (rawTextOverride !== undefined && rawTextOverride !== null) {
    text = rawTextOverride;
    conf = metaOverride?.extractionConfidence ?? (text.trim() ? 0.92 : 0.05);
    method = metaOverride?.extractionMethod ?? "text_ingest";
  } else if (exists) {
    [text, conf, method] = extractText(target);
  } else {
    text = "";
    conf = 0.0;
    method = "unsupported";
  }

  const merchant = extractMerchant(text);
  const merchantNormalized = normalizeMerchant(merchant);
  const txDate = parseDate(text);
  const total = parseAmount(text);
  const subtotal = parseSubtotal(text);
  const tax = parseTax(text);
  const paymentMethod = parsePaymentMethod(text);
  const transactionRef = parseTransactionRef(text);
  const lineItems = parseLineItems(text);
  const currency = total?.currency ?? parseCurrency(text);
  const language = detectDocumentLanguage(text);
  const isRefund = detectRefundOrReversal(text);
  const category = suggestCategory(merchant, text);
  const quality = assessDocumentQuality({
    text,
    confidence: conf,
    merchant,
    txDate,
    total,
    subtotal,
    tax,
  });

  const status = merchant || total || txDate ? ReceiptStatus.NORMALIZED : ReceiptStatus.RAW;
  const now = new Date().toISOString();

  const receipt: NormalizedReceipt = {
    id: crypto.randomUUID(),
    source_channel: resolvedChannel,
    original_filename: path.basename(target),
    original_path: exists ? target : null,
    canonical_filename: "",
    ledger_folder: "",
    merchant,
    merchant_normalized: merchantNormalized,
    transaction_date: txDate,
    total,
    tax,
    subtotal,
    payment_method: paymentMethod,
    transaction_ref: transactionRef,
    category,
    currency,
    language,
    is_refund: isRefund,
    line_items: lineItems,
    raw_text: text ? text.slice(0, 14000) : null,
    extraction_confidence: conf,
    extraction_method: method,
    document_quality_score: quality.score,
    document_quality_notes: quality.notes,
    page_count: metaOverride?.pageCount ?? 1,
    image_preview_url: metaOverride?.imagePreviewUrl ?? null,
    status,
    approval_status: ApprovalStatus.PENDING,
    matched_expense_id: null,
    matched_project_id: null,
    department_id: null,
    match_score: 0.0,
    match_confidence: MatchConfidence.NONE,
    match_reasons: [],
    score_breakdown: null,
    duplicate_of: null,
    manual_override: false,
    version_history: [
      {
        version: 1,
        timestamp: now,
        actor: "System Normalizer",
        reason: `Ingested via ${method}`,
        merchant,
        transaction_date: txDate,
        total_amount: total?.amount ?? null,
        currency,
        status,
        matched_expense_id: null,
      },
    ],
    created_at: now,
    updated_at: now,
    tags: ["normalized", `channel:${resolvedChannel}`, ...(isRefund ? ["refund"] : [])],
    notes: null,
    brand: BRAND_LABEL,
  };

  const naming = buildCanonicalNaming(receipt, null);
  receipt.canonical_filename = naming.canonical_filename;
  receipt.ledger_folder = naming.ledger_folder;
  return receipt;
}

export function batchNormalize(paths: string[]): NormalizedReceipt[] {
  return paths.map((p) => normalizeReceipt(p));
}
