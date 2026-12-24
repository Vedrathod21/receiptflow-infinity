/**
 * Explainable Financial Fraud & Anomaly Detection Engine.
 * Evaluates receipts, expenses, and policies deterministically.
 * Every flag is framed neutrally as a review item — never an automatic accusation.
 */

import crypto from "node:crypto";
import {
  AnomalyAlert,
  Budget,
  Expense,
  ExpensePolicy,
  NormalizedReceipt,
  ReceiptStatus,
} from "./models.js";

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function dayDiff(isoA: string, isoB: string): number {
  const parse = (s: string) => {
    const [y, m, d] = s.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.abs(Math.round((parse(isoA) - parse(isoB)) / 86_400_000));
}

function deterministicId(ruleCode: string, key: string): string {
  const hash = crypto.createHash("sha256").update(`${ruleCode}:${key}`).digest("hex").slice(0, 12);
  return `anm-${hash}`;
}

export function detectAnomalies(params: {
  receipts: NormalizedReceipt[];
  expenses: Expense[];
  policies: ExpensePolicy[];
  budgets: Budget[];
  existing?: AnomalyAlert[];
}): AnomalyAlert[] {
  const prevStatusMap = new Map<string, AnomalyAlert["status"]>();
  for (const prev of params.existing ?? []) {
    prevStatusMap.set(prev.id, prev.status);
  }

  const alerts: AnomalyAlert[] = [];
  const now = new Date().toISOString();
  const activePolicies = params.policies.filter((p) => p.active);

  const push = (alert: Omit<AnomalyAlert, "id" | "status" | "created_at">, uniqueKey: string) => {
    const id = deterministicId(alert.rule_code, uniqueKey);
    alerts.push({
      ...alert,
      id,
      status: prevStatusMap.get(id) ?? "open",
      created_at: now,
    });
  };

  // 1. Duplicate receipts
  for (const r of params.receipts) {
    if (r.duplicate_of && r.status !== ReceiptStatus.REJECTED) {
      push(
        {
          severity: "high",
          rule_code: "DUPLICATE_RECEIPT",
          title: "Potential duplicate receipt",
          description: `${r.merchant || r.original_filename || "Receipt"} (${r.currency} ${r.total?.amount ?? "0.00"} on ${r.transaction_date ?? "undated"}) matches an earlier uploaded document.`,
          receipt_id: r.id,
          expense_id: r.matched_expense_id,
        },
        r.id
      );
    }
  }

  // 2. Duplicate expense claims
  for (let i = 0; i < params.expenses.length; i++) {
    const a = params.expenses[i];
    for (let j = i + 1; j < params.expenses.length; j++) {
      const b = params.expenses[j];
      const sameMerchant =
        a.merchant_hint &&
        b.merchant_hint &&
        a.merchant_hint.toLowerCase().trim() === b.merchant_hint.toLowerCase().trim();
      const sameAmount = Math.abs(Number(a.amount.amount) - Number(b.amount.amount)) <= 0.05;
      if (sameMerchant && sameAmount && a.expense_date === b.expense_date) {
        push(
          {
            severity: "high",
            rule_code: "DUPLICATE_EXPENSE",
            title: "Potential duplicate expense claim",
            description: `Expenses ${a.id} and ${b.id} both claim ${a.amount.currency} ${a.amount.amount} at ${a.merchant_hint} on ${a.expense_date}.`,
            receipt_id: null,
            expense_id: b.id,
          },
          `${a.id}:${b.id}`
        );
      }
    }
  }

  // 3. Inconsistent subtotal + tax vs total
  for (const r of params.receipts) {
    if (r.status === ReceiptStatus.REJECTED) continue;
    if (r.subtotal && r.tax && r.total) {
      const expected = Number(r.subtotal.amount) + Number(r.tax.amount);
      const actual = Number(r.total.amount);
      const diff = Math.abs(expected - actual);
      if (diff > 0.5) {
        push(
          {
            severity: "high",
            rule_code: "INCONSISTENT_TOTAL",
            title: "Subtotal and tax do not match total",
            description: `${r.merchant || r.original_filename}: subtotal (${r.subtotal.amount}) + tax (${r.tax.amount}) = ${expected.toFixed(2)}, but total is ${actual.toFixed(2)} (variance ${diff.toFixed(2)}). Verify OCR or document integrity.`,
            receipt_id: r.id,
            expense_id: r.matched_expense_id,
          },
          r.id
        );
      }
    }
  }

  // 4. Refund / credit memo flagged for manual review
  for (const r of params.receipts) {
    if (r.is_refund && r.status !== ReceiptStatus.REJECTED) {
      push(
        {
          severity: "medium",
          rule_code: "REFUND_OR_REVERSAL",
          title: "Refund or credit memo detected",
          description: `${r.merchant || r.original_filename} (${r.currency} ${r.total?.amount ?? "0.00"}) appears to be a credit memo or refund. Confirm reversal entry before posting.`,
          receipt_id: r.id,
          expense_id: r.matched_expense_id,
        },
        r.id
      );
    }
  }

  // 5. Statistical amount outlier across receipts
  const amounts = params.receipts
    .filter((r) => r.status !== ReceiptStatus.REJECTED && r.total)
    .map((r) => Number(r.total!.amount))
    .filter((n) => Number.isFinite(n) && n > 0);
  if (amounts.length >= 4) {
    const med = median(amounts);
    const mean = amounts.reduce((s, n) => s + n, 0) / amounts.length;
    const std = Math.sqrt(amounts.reduce((s, n) => s + Math.pow(n - mean, 2), 0) / amounts.length);
    const threshold = Math.max(med * 3.5, mean + 2 * std);

    for (const r of params.receipts) {
      if (r.status === ReceiptStatus.REJECTED || !r.total) continue;
      const val = Number(r.total.amount);
      if (val > threshold && val >= 250) {
        push(
          {
            severity: "medium",
            rule_code: "AMOUNT_OUTLIER",
            title: "Unusual transaction amount",
            description: `${r.merchant || r.original_filename} total (${r.currency} ${val.toFixed(2)}) exceeds the batch outlier threshold (${threshold.toFixed(2)}; median ${med.toFixed(2)}).`,
            receipt_id: r.id,
            expense_id: r.matched_expense_id,
          },
          r.id
        );
      }
    }
  }

  // 6. Active policy checks: max amount, allowed currencies, missing receipt threshold
  for (const policy of activePolicies) {
    const maxAmt = Number(policy.max_amount.amount);
    const reqAbove = Number(policy.require_receipt_above.amount);
    const allowed = new Set(policy.allowed_currencies.map((c) => c.toUpperCase()));

    for (const r of params.receipts) {
      if (r.status === ReceiptStatus.REJECTED || !r.total) continue;
      if (allowed.size > 0 && !allowed.has(r.currency.toUpperCase())) {
        push(
          {
            severity: "medium",
            rule_code: "UNEXPECTED_CURRENCY",
            title: "Unexpected transaction currency",
            description: `${r.merchant || r.original_filename} is billed in ${r.currency}, outside policy "${policy.name}" allowed currencies (${[...allowed].join(", ")}).`,
            receipt_id: r.id,
            expense_id: r.matched_expense_id,
          },
          `${policy.id}:${r.id}:cur`
        );
      }
      if (maxAmt > 0 && Number(r.total.amount) > maxAmt) {
        push(
          {
            severity: "high",
            rule_code: "POLICY_MAX_AMOUNT",
            title: "Receipt exceeds policy limit",
            description: `${r.merchant || r.original_filename} (${r.currency} ${r.total.amount}) exceeds policy "${policy.name}" limit of ${policy.max_amount.currency} ${policy.max_amount.amount}.`,
            receipt_id: r.id,
            expense_id: r.matched_expense_id,
          },
          `${policy.id}:${r.id}:max`
        );
      }
    }

    for (const exp of params.expenses) {
      const hasReceipt = params.receipts.some(
        (r) =>
          r.matched_expense_id === exp.id &&
          r.status !== ReceiptStatus.REJECTED
      );
      if (!hasReceipt && Number(exp.amount.amount) >= reqAbove) {
        push(
          {
            severity: "medium",
            rule_code: "MISSING_RECEIPT",
            title: "Missing receipt above threshold",
            description: `Expense "${exp.description}" (${exp.amount.currency} ${exp.amount.amount}) requires supporting documentation under "${policy.name}".`,
            receipt_id: null,
            expense_id: exp.id,
          },
          `${policy.id}:${exp.id}:missing`
        );
      }
    }

    // 7. Possible split transactions at same merchant within 48h exceeding policy limit
    if (maxAmt > 0) {
      const checkedPairs = new Set<string>();
      for (let i = 0; i < params.receipts.length; i++) {
        const a = params.receipts[i];
        if (!a.merchant_normalized || !a.transaction_date || !a.total || a.duplicate_of || a.status === ReceiptStatus.REJECTED) continue;
        for (let j = i + 1; j < params.receipts.length; j++) {
          const b = params.receipts[j];
          if (!b.merchant_normalized || !b.transaction_date || !b.total || b.duplicate_of || b.status === ReceiptStatus.REJECTED) continue;
          if (a.merchant_normalized !== b.merchant_normalized || a.currency !== b.currency) continue;
          if (dayDiff(a.transaction_date, b.transaction_date) > 2) continue;
          const amtA = Number(a.total.amount);
          const amtB = Number(b.total.amount);
          if (amtA <= maxAmt && amtB <= maxAmt && amtA + amtB > maxAmt) {
            const pairKey = [a.id, b.id].sort().join(":");
            if (!checkedPairs.has(pairKey)) {
              checkedPairs.add(pairKey);
              push(
                {
                  severity: "high",
                  rule_code: "POSSIBLE_SPLIT_TRANSACTION",
                  title: "Possible split transaction",
                  description: `Two ${a.merchant} receipts (${a.total.amount} + ${b.total.amount} = ${(amtA + amtB).toFixed(2)}) occurred within 48h and together exceed policy limit ${policy.max_amount.amount}.`,
                  receipt_id: b.id,
                  expense_id: b.matched_expense_id,
                },
                `${policy.id}:${pairKey}`
              );
            }
          }
        }
      }
    }
  }

  // 8. Repeated merchant spike (3+ receipts within 7 days)
  const byMerchant = new Map<string, NormalizedReceipt[]>();
  for (const r of params.receipts) {
    if (!r.merchant_normalized || !r.transaction_date || r.status === ReceiptStatus.REJECTED) continue;
    const list = byMerchant.get(r.merchant_normalized) ?? [];
    list.push(r);
    byMerchant.set(r.merchant_normalized, list);
  }
  for (const [merchantKey, list] of byMerchant.entries()) {
    if (list.length >= 3) {
      const sorted = [...list].sort((a, b) => a.transaction_date!.localeCompare(b.transaction_date!));
      if (dayDiff(sorted[0].transaction_date!, sorted[sorted.length - 1].transaction_date!) <= 7) {
        push(
          {
            severity: "low",
            rule_code: "REPEATED_MERCHANT_SPIKE",
            title: "Repeated merchant frequency",
            description: `${list.length} receipts from ${sorted[0].merchant || merchantKey} were recorded within 7 days. Confirm distinct business purposes.`,
            receipt_id: sorted[sorted.length - 1].id,
            expense_id: null,
          },
          `${merchantKey}:${sorted[0].transaction_date}`
        );
      }
    }
  }

  // 9. Budget alert threshold checks
  for (const budget of params.budgets) {
    const limit = Number(budget.limit_amount.amount);
    if (limit <= 0) continue;
    let spent = 0;
    for (const exp of params.expenses) {
      if (budget.period && !exp.expense_date.startsWith(budget.period)) continue;
      const matches =
        budget.scope_type === "global" ||
        (budget.scope_type === "project" && exp.project_id === budget.scope_id) ||
        (budget.scope_type === "department" && exp.department_id === budget.scope_id) ||
        (budget.scope_type === "category" && (exp.category || "").toLowerCase() === (budget.scope_id || "").toLowerCase());
      if (matches) spent += Number(exp.amount.amount);
    }
    const pct = Math.round((spent / limit) * 100);
    if (pct >= budget.alert_threshold_pct) {
      push(
        {
          severity: pct >= 100 ? "high" : "medium",
          rule_code: "BUDGET_THRESHOLD_EXCEEDED",
          title: pct >= 100 ? `Budget exceeded: ${budget.name}` : `Budget approaching limit: ${budget.name}`,
          description: `${budget.name} (${budget.period}) has consumed ${budget.limit_amount.currency} ${spent.toFixed(2)} of ${limit.toFixed(2)} (${pct}%).`,
          receipt_id: null,
          expense_id: null,
        },
        `${budget.id}:${budget.period}:${pct >= 100 ? "over" : "warn"}`
      );
    }
  }

  const order: Record<string, number> = { high: 0, medium: 1, low: 2 };
  alerts.sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9));
  return alerts;
}
