/**
 * Cross-channel receipt normalization engine.
 * Handles PDF, image (photo/scan), and text extraction into a canonical NormalizedReceipt.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  BRAND_LABEL,
  CaptureChannel,
  MatchConfidence,
  Money,
  NormalizedReceipt,
  ReceiptStatus,
  makeMoney,
} from "./models.js";

const MERCHANT_NOISE =
  /\b(receipt|invoice|tax|total|subtotal|change|cash|card|visa|mastercard|thank you|please come again|store|www\.|http|tel:|phone)\b/i;

const AMOUNT_RE =
  /(?:total|amount|balance|due|grand\s*total|sum)[:\s]*\$?\s*([\d,]+\.?\d{0,2})/gi;
const SIMPLE_AMOUNT_RE = /\$\s*([\d,]+\.\d{2})/g;
const DATE_RE =
  /(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})|(\d{4}[/-]\d{1,2}[/-]\d{1,2})|((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+\d{2,4})/gi;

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
  "amazon com": "amazon",
  "amazon.com": "amazon",
  "walmart supercenter": "walmart",
  "target corporation": "target",
};

export function detectChannel(filePathOrName: string): CaptureChannel {
  const ext = path.extname(filePathOrName).toLowerCase();
  const base = path.basename(filePathOrName).toLowerCase();
  if (ext === ".pdf") {
    return CaptureChannel.PDF_UPLOAD;
  }
  if ([".jpg", ".jpeg", ".png", ".webp", ".heic", ".tiff", ".tif"].includes(ext)) {
    if (["scan", "scanner", "camscanner"].some((k) => base.includes(k))) {
      return CaptureChannel.PAPER_SCAN;
    }
    return CaptureChannel.MOBILE_PHOTO;
  }
  if ([".eml", ".msg"].includes(ext)) {
    return CaptureChannel.EMAIL_ATTACHMENT;
  }
  return CaptureChannel.UNKNOWN;
}

export function extractText(filePath: string): [string, number, string] {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".pdf") {
    return [
      "[PDF extraction unavailable in Node.js migration — provide extracted text to normalize]",
      0.0,
      "pdfplumber_stub",
    ];
  }
  if ([".jpg", ".jpeg", ".png", ".webp", ".tiff", ".tif", ".bmp"].includes(ext)) {
    return [
      "[OCR unavailable in Node.js migration (requires Tesseract) — provide extracted text to normalize]",
      0.0,
      "pytesseract_stub",
    ];
  }
  if ([".txt", ".csv"].includes(ext)) {
    try {
      const text = fs.readFileSync(filePath, "utf8");
      const conf = text.trim() ? 0.95 : 0.05;
      return [text, conf, "plaintext"];
    } catch (err) {
      return [err instanceof Error ? err.message : String(err), 0.0, "error"];
    }
  }
  return ["", 0.0, "unsupported"];
}

export function parseAmount(text: string): Money | null {
  const explicit: number[] = [];
  for (const m of text.matchAll(AMOUNT_RE)) {
    const val = Number(m[1].replace(/,/g, ""));
    if (Number.isFinite(val) && val > 0) {
      explicit.push(val);
    }
  }
  if (explicit.length > 0) {
    return makeMoney(explicit[explicit.length - 1]);
  }
  const candidates: number[] = [];
  for (const m of text.matchAll(SIMPLE_AMOUNT_RE)) {
    const val = Number(m[1].replace(/,/g, ""));
    if (Number.isFinite(val)) {
      candidates.push(val);
    }
  }
  if (candidates.length > 0) {
    return makeMoney(Math.max(...candidates));
  }
  return null;
}

function isValidYmd(year: number, month: number, day: number): boolean {
  const maxYear = new Date().getUTCFullYear() + 1;
  if (year < 2000 || year > maxYear) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

function formatYmd(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function parseDate(text: string): string | null {
  for (const m of text.matchAll(DATE_RE)) {
    const raw = m[1] || m[2] || m[3];
    if (!raw) continue;

    // Case 1: ISO YYYY-MM-DD or YYYY/MM/DD
    const isoMatch = raw.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
    if (isoMatch) {
      const y = Number(isoMatch[1]);
      const mo = Number(isoMatch[2]);
      const d = Number(isoMatch[3]);
      if (isValidYmd(y, mo, d)) return formatYmd(y, mo, d);
      continue;
    }

    // Case 2: Numeric MM/DD/YYYY or DD/MM/YYYY (dayfirst=False unless first > 12)
    const numMatch = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
    if (numMatch) {
      const a = Number(numMatch[1]);
      const b = Number(numMatch[2]);
      let y = Number(numMatch[3]);
      if (y < 100) y += 2000;
      if (a <= 12 && isValidYmd(y, a, b)) {
        return formatYmd(y, a, b);
      }
      if (b <= 12 && isValidYmd(y, b, a)) {
        return formatYmd(y, b, a);
      }
      continue;
    }

    // Case 3: Named month e.g. "Dec 22, 2026"
    const namedMatch = raw.match(/^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{2,4})$/);
    if (namedMatch) {
      const mo = MONTH_MAP[namedMatch[1].toLowerCase()];
      const d = Number(namedMatch[2]);
      let y = Number(namedMatch[3]);
      if (y < 100) y += 2000;
      if (mo && isValidYmd(y, mo, d)) {
        return formatYmd(y, mo, d);
      }
    }
  }
  return null;
}

function toTitleCase(input: string): string {
  return input
    .toLowerCase()
    .replace(/\b([a-z])/g, (ch) => ch.toUpperCase());
}

export function extractMerchant(text: string): string | null {
  const lines = text
    .split(/\r?\n/)
    .map((ln) => ln.trim())
    .filter(Boolean);

  for (const ln of lines.slice(0, 12)) {
    if (ln.length < 3 || ln.length > 60) continue;
    if (MERCHANT_NOISE.test(ln)) continue;
    if (/\d{2,}[/-]\d/.test(ln)) continue; // likely a date line
    if (/^[\d\s$.,]+$/.test(ln)) continue; // pure numbers

    const cleaned = ln
      .replace(/[^\w\s&\-.']/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (cleaned && !/^(http|www)/i.test(cleaned)) {
      return toTitleCase(cleaned);
    }
  }
  return null;
}

export function normalizeMerchant(name: string | null): string | null {
  if (!name) return null;
  const n = name
    .toLowerCase()
    .replace(/[^\w\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  for (const [k, v] of Object.entries(MERCHANT_ALIASES)) {
    if (n.includes(k)) {
      return v;
    }
  }
  return n;
}

export function normalizeReceipt(
  filePathOrName: string | null,
  channel?: CaptureChannel,
  rawTextOverride?: string | null
): NormalizedReceipt {
  const target = filePathOrName || "virtual.txt";
  const exists = filePathOrName ? fs.existsSync(target) : false;
  const resolvedChannel =
    channel ?? (exists ? detectChannel(target) : detectChannel(target));

  let text = "";
  let conf = 0.0;
  let method = "heuristic";

  if (rawTextOverride !== undefined && rawTextOverride !== null) {
    text = rawTextOverride;
    conf = 0.9;
    method = "override";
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

  const status =
    merchant || total || txDate ? ReceiptStatus.NORMALIZED : ReceiptStatus.RAW;
  const now = new Date().toISOString();

  return {
    id: crypto.randomUUID(),
    source_channel: resolvedChannel,
    original_filename: path.basename(target),
    original_path: exists ? target : null,
    merchant,
    merchant_normalized: merchantNormalized,
    transaction_date: txDate,
    total,
    tax: null,
    subtotal: null,
    currency: total ? total.currency : "USD",
    line_items: [],
    raw_text: text ? text.slice(0, 8000) : null,
    extraction_confidence: conf,
    extraction_method: method,
    status,
    matched_expense_id: null,
    matched_project_id: null,
    match_score: 0.0,
    match_confidence: MatchConfidence.NONE,
    match_reasons: [],
    created_at: now,
    updated_at: now,
    tags: ["normalized", `channel:${resolvedChannel}`],
    notes: null,
    brand: BRAND_LABEL,
  };
}

export function batchNormalize(paths: string[]): NormalizedReceipt[] {
  return paths.map((p) => normalizeReceipt(p));
}
