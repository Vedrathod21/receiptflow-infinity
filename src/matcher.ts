/**
 * Intelligent Reconciliation Engine for ReceiptFlow Infinity.
 * Multi-factor matching: amount, currency awareness, date proximity, merchant fuzzy similarity,
 * transaction reference matching, partial payment hints, project affinity, and chronological duplicate detection.
 */

import crypto from "node:crypto";
import {
  ApprovalStatus,
  BRAND_LABEL,
  Expense,
  MatchConfidence,
  MatchResult,
  MatchWeights,
  NormalizedReceipt,
  Project,
  ReceiptStatus,
  ReconciliationReport,
  ScoreBreakdown,
} from "./models.js";

export const DEFAULT_WEIGHTS: MatchWeights = {
  amount: 0.45,
  date: 0.25,
  merchant: 0.25,
  project: 0.05,
};

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let prev = new Array<number>(b.length + 1);
  let curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[b.length];
}

function fuzzRatio(a: string, b: string): number {
  if (!a && !b) return 100;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 100;
  const dist = levenshteinDistance(a, b);
  return Math.max(0, Math.min(100, ((maxLen - dist) / maxLen) * 100));
}

function tokenSetRatio(a: string, b: string): number {
  const tokensA = new Set(a.toLowerCase().replace(/[^\w\s]/g, " ").split(/\s+/).filter(Boolean));
  const tokensB = new Set(b.toLowerCase().replace(/[^\w\s]/g, " ").split(/\s+/).filter(Boolean));

  const intersection: string[] = [];
  const diffA: string[] = [];
  const diffB: string[] = [];

  for (const t of tokensA) {
    if (tokensB.has(t)) intersection.push(t);
    else diffA.push(t);
  }
  for (const t of tokensB) {
    if (!tokensA.has(t)) diffB.push(t);
  }

  intersection.sort();
  diffA.sort();
  diffB.sort();

  const sect = intersection.join(" ");
  const combA = [sect, diffA.join(" ")].filter(Boolean).join(" ").trim();
  const combB = [sect, diffB.join(" ")].filter(Boolean).join(" ").trim();

  if (sect.length === 0) return fuzzRatio(combA, combB);
  return Math.max(fuzzRatio(sect, combA), fuzzRatio(sect, combB), fuzzRatio(combA, combB));
}

function partialRatio(a: string, b: string): number {
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  if (shorter.length === 0) return 0;
  if (longer.includes(shorter)) return 100;
  let best = 0;
  for (let i = 0; i <= longer.length - shorter.length; i++) {
    const r = fuzzRatio(shorter, longer.slice(i, i + shorter.length));
    if (r > best) best = r;
    if (best === 100) break;
  }
  return best;
}

export function amountScore(
  receiptAmount: number | string | null | undefined,
  expenseAmount: number | string,
  tolerance = 0.05
): number {
  if (receiptAmount === null || receiptAmount === undefined) return 0.0;
  const recNum = Number(receiptAmount);
  const expNum = Number(expenseAmount);
  if (!Number.isFinite(recNum) || !Number.isFinite(expNum) || expNum === 0) return 0.0;
  const diff = Math.abs(recNum - expNum);
  if (diff <= tolerance) return 1.0;
  const ratio = diff / expNum;
  if (ratio > 0.25) return 0.0;
  return Math.max(0.0, 1.0 - ratio * 4);
}

function parseIsoDateUtc(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

export function dateScore(
  receiptDate: string | null | undefined,
  expenseDate: string,
  windowDays = 7
): number {
  if (!receiptDate) return 0.3;
  const delta = Math.abs(
    Math.round((parseIsoDateUtc(receiptDate) - parseIsoDateUtc(expenseDate)) / 86_400_000)
  );
  if (delta === 0) return 1.0;
  if (delta <= 1) return 0.9;
  if (delta <= 3) return 0.75;
  if (delta <= windowDays) return 0.55;
  if (delta <= 14) return 0.25;
  return 0.0;
}

export function merchantScore(
  receiptMerchant: string | null | undefined,
  expenseHint: string | null | undefined
): number {
  if (!receiptMerchant || !expenseHint) return 0.2;
  const a = receiptMerchant.toLowerCase().trim();
  const b = expenseHint.toLowerCase().trim();
  if (a === b) return 1.0;
  if (
    (a === "aws" && b.includes("amazon web services")) ||
    (b === "aws" && a.includes("amazon web services"))
  ) {
    return 1.0;
  }
  const score = tokenSetRatio(a, b) / 100.0;
  const partial = partialRatio(a, b) / 100.0;
  return Math.max(score, partial * 0.95);
}

export function projectAffinity(
  receipt: NormalizedReceipt,
  project: Project | undefined,
  expense: Expense
): number {
  if (!project) return 0.0;
  let score = 0.1;
  if (expense.project_id === project.id) score += 0.2;
  const hay = `${receipt.merchant ?? ""} ${(receipt.raw_text ?? "").slice(0, 400)}`.toLowerCase();
  const tokens = [
    ...(project.name ?? "").toLowerCase().split(/\s+/),
    (project.code ?? "").toLowerCase(),
  ];
  for (const token of tokens) {
    if (token && token.length > 2 && hay.includes(token)) score += 0.15;
  }
  return Math.min(score, 0.4);
}

export function computeMatchScore(
  receipt: NormalizedReceipt,
  expense: Expense,
  project?: Project,
  weights?: MatchWeights,
  amountTolerance = 0.05
): [number, string[], ScoreBreakdown] {
  const tol = Number.isFinite(amountTolerance) && amountTolerance >= 0 ? amountTolerance : 0.05;
  const w = weights ?? DEFAULT_WEIGHTS;
  const sumW = w.amount + w.date + w.merchant + w.project;
  const normW: MatchWeights =
    sumW > 0
      ? {
          amount: w.amount / sumW,
          date: w.date / sumW,
          merchant: w.merchant / sumW,
          project: w.project / sumW,
        }
      : DEFAULT_WEIGHTS;

  const reasons: string[] = [];

  const amt = amountScore(receipt.total?.amount ?? null, expense.amount.amount, tol);
  const dt = dateScore(receipt.transaction_date, expense.expense_date);
  const mer = merchantScore(
    receipt.merchant_normalized ?? receipt.merchant,
    expense.merchant_hint
  );
  const proj = projectAffinity(receipt, project, expense);

  if (amt >= 0.9) reasons.push(`amount exact/near (${expense.amount.currency} ${expense.amount.amount})`);
  else if (amt >= 0.6) reasons.push("amount within tolerance");
  else if (receipt.subtotal && amountScore(receipt.subtotal.amount, expense.amount.amount) >= 0.95) {
    reasons.push("subtotal matches pre-tax expense");
  }

  if (dt >= 0.9) reasons.push("same or adjacent date");
  else if (dt >= 0.55) reasons.push("date within window");

  if (mer >= 0.8) reasons.push(`merchant match (${expense.merchant_hint})`);
  else if (mer >= 0.55) reasons.push("merchant partial similarity");

  if (proj > 0.15) reasons.push("project affinity");

  let total = normW.amount * amt + normW.date * dt + normW.merchant * mer + normW.project * proj;

  // Transaction reference exact match bonus
  if (
    receipt.transaction_ref &&
    expense.transaction_ref &&
    receipt.transaction_ref.toLowerCase() === expense.transaction_ref.toLowerCase()
  ) {
    total = Math.min(1.0, total + 0.12);
    reasons.push(`reference match (${receipt.transaction_ref})`);
  }

  // Currency mismatch penalty — prevents silently auto-matching EUR to USD
  if (
    receipt.currency &&
    expense.amount.currency &&
    receipt.currency.toUpperCase() !== expense.amount.currency.toUpperCase()
  ) {
    total = Math.max(0.0, total - 0.18);
    reasons.push(`currency mismatch (${receipt.currency} vs ${expense.amount.currency})`);
  }

  // Refund / reversal note
  if (receipt.is_refund) {
    reasons.push("refund/credit memo flagged for review");
  }

  const breakdown: ScoreBreakdown = {
    amount: Number(amt.toFixed(3)),
    date: Number(dt.toFixed(3)),
    merchant: Number(mer.toFixed(3)),
    project: Number(proj.toFixed(3)),
    weights: {
      amount: Number(normW.amount.toFixed(3)),
      date: Number(normW.date.toFixed(3)),
      merchant: Number(normW.merchant.toFixed(3)),
      project: Number(normW.project.toFixed(3)),
    },
  };

  return [Math.min(1.0, total), reasons, breakdown];
}

export function confidenceFromScore(score: number): MatchConfidence {
  if (score >= 0.85) return MatchConfidence.HIGH;
  if (score >= 0.60) return MatchConfidence.MEDIUM;
  if (score >= 0.40) return MatchConfidence.LOW;
  return MatchConfidence.NONE;
}

export function matchReceiptToExpenses(
  receipt: NormalizedReceipt,
  expenses: Expense[],
  projects: Record<string, Project> = {},
  minScore = 0.40,
  weights?: MatchWeights,
  amountTolerance = 0.05
): MatchResult {
  let best: MatchResult | null = null;
  let bestScore = -1.0;

  for (const exp of expenses) {
    if (!["open", "pending", "submitted", "reconciled"].includes(exp.status)) continue;
    const proj = exp.project_id ? projects[exp.project_id] : undefined;
    const [score, reasons, breakdown] = computeMatchScore(receipt, exp, proj, weights, amountTolerance);
    if (score > bestScore) {
      bestScore = score;
      const conf = confidenceFromScore(score);
      let action: MatchResult["suggested_action"] =
        conf === MatchConfidence.HIGH && !receipt.is_refund ? "auto_accept" : "review";
      if (score < minScore) action = "no_match";
      best = {
        receipt_id: receipt.id,
        expense_id: score >= minScore ? exp.id : null,
        project_id: score >= minScore ? exp.project_id : null,
        score: Number(score.toFixed(4)),
        confidence: conf,
        reasons,
        suggested_action: action,
        breakdown,
      };
    }
  }

  if (!best) {
    return {
      receipt_id: receipt.id,
      expense_id: null,
      project_id: null,
      score: 0.0,
      confidence: MatchConfidence.NONE,
      reasons: ["no candidate expenses"],
      suggested_action: "no_match",
      breakdown: null,
    };
  }
  return best;
}

export function applyMatch(
  receipt: NormalizedReceipt,
  result: MatchResult,
  expenseMap?: Map<string, Expense>
): NormalizedReceipt {
  receipt.match_score = result.score;
  receipt.match_confidence = result.confidence;
  receipt.match_reasons = result.reasons;
  receipt.score_breakdown = result.breakdown;
  if (result.expense_id) {
    receipt.matched_expense_id = result.expense_id;
    receipt.matched_project_id = result.project_id;
    const exp = expenseMap?.get(result.expense_id);
    if (exp?.department_id) receipt.department_id = exp.department_id;
    if (result.confidence === MatchConfidence.HIGH && !receipt.is_refund) {
      receipt.status = ReceiptStatus.MATCHED;
    } else {
      receipt.status = ReceiptStatus.PARTIAL;
    }
  } else {
    receipt.matched_expense_id = null;
    receipt.matched_project_id = null;
    receipt.status = ReceiptStatus.UNMATCHED;
  }
  receipt.updated_at = new Date().toISOString();
  return receipt;
}

export function detectDuplicates(receipts: NormalizedReceipt[]): number {
  let duplicates = 0;
  for (const r of receipts) r.duplicate_of = null;

  const ordered = [...receipts].sort((a, b) =>
    (a.created_at || "").localeCompare(b.created_at || "")
  );

  for (let i = 0; i < ordered.length; i++) {
    const a = ordered[i];
    if (a.duplicate_of || !a.total || !a.transaction_date || !a.merchant_normalized) continue;
    const amtA = Number(a.total.amount);
    for (let j = i + 1; j < ordered.length; j++) {
      const b = ordered[j];
      if (b.duplicate_of || !b.total || !b.transaction_date || !b.merchant_normalized) continue;
      const amtB = Number(b.total.amount);
      if (
        a.merchant_normalized === b.merchant_normalized &&
        a.transaction_date === b.transaction_date &&
        Math.abs(amtA - amtB) <= 0.05 &&
        a.currency === b.currency
      ) {
        b.duplicate_of = a.id;
        duplicates += 1;
      }
    }
  }
  return duplicates;
}

export function reconcile(
  receipts: NormalizedReceipt[],
  expenses: Expense[],
  projects: Project[] = [],
  minScore = 0.40,
  weights?: MatchWeights,
  options?: { preserveManual?: boolean; amountTolerance?: number }
): ReconciliationReport {
  const projMap: Record<string, Project> = {};
  for (const p of projects) projMap[p.id] = p;
  const expMap = new Map(expenses.map((e) => [e.id, e]));
  const preserveManual = options?.preserveManual ?? true;
  const amountTolerance = options?.amountTolerance ?? 0.05;

  const report: ReconciliationReport = {
    run_id: crypto.randomUUID(),
    started_at: new Date().toISOString(),
    finished_at: null,
    receipts_processed: receipts.length,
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
  };

  for (const rec of receipts) {
    if (
      preserveManual &&
      (rec.manual_override ||
        rec.status === ReceiptStatus.VERIFIED ||
        rec.status === ReceiptStatus.REJECTED)
    ) {
      report.results.push({
        receipt_id: rec.id,
        expense_id: rec.matched_expense_id,
        project_id: rec.matched_project_id,
        score: rec.match_score,
        confidence: rec.match_confidence,
        reasons: rec.match_reasons,
        suggested_action:
          rec.status === ReceiptStatus.VERIFIED || rec.approval_status === ApprovalStatus.AUTO_APPROVED
            ? "auto_accept"
            : "review",
        breakdown: rec.score_breakdown,
      });
    } else {
      const result = matchReceiptToExpenses(rec, expenses, projMap, minScore, weights, amountTolerance);
      applyMatch(rec, result, expMap);
      report.results.push(result);
    }

    if (rec.status === ReceiptStatus.VERIFIED) {
      report.verified += 1;
      report.matched += 1;
      if (rec.match_confidence === MatchConfidence.HIGH) report.high_confidence += 1;
    } else if (rec.status === ReceiptStatus.REJECTED) {
      report.rejected += 1;
    } else if (rec.status === ReceiptStatus.MATCHED) {
      report.matched += 1;
      report.high_confidence += 1;
    } else if (rec.status === ReceiptStatus.PARTIAL) {
      report.partial += 1;
      if (rec.match_confidence === MatchConfidence.MEDIUM) report.medium_confidence += 1;
      else report.low_confidence += 1;
    } else {
      report.unmatched += 1;
    }
  }

  report.duplicates = detectDuplicates(receipts);
  report.finished_at = new Date().toISOString();
  return report;
}
