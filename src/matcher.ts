/**
 * Automatic matching of normalized receipts to expenses and projects.
 * Uses multi-signal scoring: amount, date proximity, merchant similarity, project hints.
 */

import crypto from "node:crypto";
import {
  BRAND_LABEL,
  Expense,
  MatchConfidence,
  MatchResult,
  NormalizedReceipt,
  Project,
  ReceiptStatus,
  ReconciliationReport,
} from "./models.js";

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
  const maxLen = a.length + b.length;
  if (maxLen === 0) return 100;
  // Indel-style similarity closer to rapidfuzz ratio (2 * matches / total)
  const dist = levenshteinDistance(a, b);
  return Math.max(0, Math.min(100, ((Math.max(a.length, b.length) - dist) / Math.max(a.length, b.length)) * 100));
}

function tokenSetRatio(a: string, b: string): number {
  const tokensA = new Set(
    a
      .toLowerCase()
      .replace(/[^\w\s]/g, " ")
      .split(/\s+/)
      .filter(Boolean)
  );
  const tokensB = new Set(
    b
      .toLowerCase()
      .replace(/[^\w\s]/g, " ")
      .split(/\s+/)
      .filter(Boolean)
  );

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

  if (sect.length === 0) {
    return fuzzRatio(combA, combB);
  }

  return Math.max(
    fuzzRatio(sect, combA),
    fuzzRatio(sect, combB),
    fuzzRatio(combA, combB)
  );
}

function partialRatio(a: string, b: string): number {
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  if (shorter.length === 0) return 0;
  if (longer.includes(shorter)) return 100;

  let best = 0;
  for (let i = 0; i <= longer.length - shorter.length; i++) {
    const window = longer.slice(i, i + shorter.length);
    const r = fuzzRatio(shorter, window);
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
  if (!Number.isFinite(recNum) || !Number.isFinite(expNum) || expNum === 0) {
    return 0.0;
  }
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
  if (!receiptDate) return 0.3; // neutral when missing
  const msPerDay = 86_400_000;
  const delta = Math.abs(
    Math.round((parseIsoDateUtc(receiptDate) - parseIsoDateUtc(expenseDate)) / msPerDay)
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
  if (expense.project_id === project.id) {
    score += 0.2;
  }
  const hay = `${receipt.merchant ?? ""} ${(receipt.raw_text ?? "").slice(0, 400)}`.toLowerCase();
  const tokens = [
    ...(project.name ?? "").toLowerCase().split(/\s+/),
    (project.code ?? "").toLowerCase(),
  ];
  for (const token of tokens) {
    if (token && token.length > 2 && hay.includes(token)) {
      score += 0.15;
    }
  }
  return Math.min(score, 0.4);
}

export interface MatchWeights {
  amount: number;
  date: number;
  merchant: number;
  project: number;
}

export function computeMatchScore(
  receipt: NormalizedReceipt,
  expense: Expense,
  project?: Project,
  weights?: MatchWeights
): [number, string[]] {
  const w = weights ?? { amount: 0.45, date: 0.25, merchant: 0.25, project: 0.05 };
  const reasons: string[] = [];

  const amt = amountScore(receipt.total?.amount ?? null, expense.amount.amount);
  const dt = dateScore(receipt.transaction_date, expense.expense_date);
  const mer = merchantScore(
    receipt.merchant_normalized ?? receipt.merchant,
    expense.merchant_hint
  );
  const proj = projectAffinity(receipt, project, expense);

  if (amt >= 0.9) {
    reasons.push(`amount exact/near ($${expense.amount.amount})`);
  } else if (amt >= 0.6) {
    reasons.push("amount within tolerance");
  }
  if (dt >= 0.9) {
    reasons.push("same or adjacent date");
  } else if (dt >= 0.55) {
    reasons.push("date within window");
  }
  if (mer >= 0.8) {
    reasons.push(`merchant match (${expense.merchant_hint})`);
  } else if (mer >= 0.55) {
    reasons.push("merchant partial similarity");
  }
  if (proj > 0.15) {
    reasons.push("project affinity");
  }

  const total = w.amount * amt + w.date * dt + w.merchant * mer + w.project * proj;
  return [Math.min(1.0, total), reasons];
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
  minScore = 0.40
): MatchResult {
  let best: MatchResult | null = null;
  let bestScore = -1.0;

  for (const exp of expenses) {
    if (!["open", "pending", "submitted"].includes(exp.status)) continue;
    const proj = exp.project_id ? projects[exp.project_id] : undefined;
    const [score, reasons] = computeMatchScore(receipt, exp, proj);
    if (score > bestScore) {
      bestScore = score;
      const conf = confidenceFromScore(score);
      let action: MatchResult["suggested_action"] =
        conf === MatchConfidence.HIGH ? "auto_accept" : "review";
      if (score < minScore) {
        action = "no_match";
      }
      best = {
        receipt_id: receipt.id,
        expense_id: score >= minScore ? exp.id : null,
        project_id: score >= minScore ? exp.project_id : null,
        score: Number(score.toFixed(4)),
        confidence: conf,
        reasons,
        suggested_action: action,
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
    };
  }
  return best;
}

export function applyMatch(
  receipt: NormalizedReceipt,
  result: MatchResult
): NormalizedReceipt {
  receipt.match_score = result.score;
  receipt.match_confidence = result.confidence;
  receipt.match_reasons = result.reasons;
  if (result.expense_id) {
    receipt.matched_expense_id = result.expense_id;
    receipt.matched_project_id = result.project_id;
    receipt.status =
      result.confidence === MatchConfidence.HIGH
        ? ReceiptStatus.MATCHED
        : ReceiptStatus.PARTIAL;
  } else {
    receipt.matched_expense_id = null;
    receipt.matched_project_id = null;
    receipt.status = ReceiptStatus.UNMATCHED;
  }
  receipt.updated_at = new Date().toISOString();
  return receipt;
}

export function reconcile(
  receipts: NormalizedReceipt[],
  expenses: Expense[],
  projects: Project[] = [],
  minScore = 0.40
): ReconciliationReport {
  const projMap: Record<string, Project> = {};
  for (const p of projects) projMap[p.id] = p;

  const report: ReconciliationReport = {
    run_id: crypto.randomUUID(),
    started_at: new Date().toISOString(),
    finished_at: null,
    receipts_processed: receipts.length,
    matched: 0,
    partial: 0,
    unmatched: 0,
    high_confidence: 0,
    medium_confidence: 0,
    low_confidence: 0,
    results: [],
    brand: BRAND_LABEL,
  };

  for (const rec of receipts) {
    const result = matchReceiptToExpenses(rec, expenses, projMap, minScore);
    applyMatch(rec, result);
    report.results.push(result);

    if (result.confidence === MatchConfidence.HIGH) {
      report.matched += 1;
      report.high_confidence += 1;
    } else if (result.confidence === MatchConfidence.MEDIUM) {
      report.partial += 1;
      report.medium_confidence += 1;
    } else if (result.confidence === MatchConfidence.LOW) {
      report.partial += 1;
      report.low_confidence += 1;
    } else {
      report.unmatched += 1;
    }
  }

  report.finished_at = new Date().toISOString();
  return report;
}
