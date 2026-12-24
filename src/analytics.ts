/**
 * Server-side Analytics & Financial Aggregation Engine for ReceiptFlow Infinity.
 * Every metric is derived strictly from actual stored receipts, expenses, budgets, and alerts.
 */

import {
  AnomalyAlert,
  Budget,
  Department,
  Expense,
  NormalizedReceipt,
  Project,
  ReceiptStatus,
  addMoneyCents,
} from "./models.js";

export interface AnalyticsSnapshot {
  totals: {
    total_expenses_amount: string;
    total_receipts_amount: string;
    reconciled_amount: string;
    total_tax_captured: string;
    expense_count: number;
    receipt_count: number;
    reconciled_count: number;
    unmatched_count: number;
    pending_approvals: number;
    reconciliation_rate_pct: number;
    open_anomalies: number;
    high_anomalies: number;
    avg_document_quality: number;
  };
  monthly_trend: Array<{ month: string; expenses: number; receipts: number; tax: number }>;
  by_category: Array<{ category: string; amount: number; count: number }>;
  by_project: Array<{ id: string; code: string; name: string; spend: number; budget: number; coverage_pct: number }>;
  by_department: Array<{ id: string; code: string; name: string; spend: number; budget: number; expense_count: number }>;
  by_channel: Array<{ channel: string; count: number; avg_quality: number }>;
  reconciliation_funnel: Array<{ stage: string; count: number }>;
  budget_utilization: Array<{
    id: string;
    name: string;
    scope_type: string;
    period: string;
    spent: number;
    limit: number;
    pct: number;
    alert_threshold_pct: number;
  }>;
  tax_summary: Array<{ currency: string; tax_total: string; receipt_count: number }>;
}

export function computeAnalytics(params: {
  receipts: NormalizedReceipt[];
  expenses: Expense[];
  projects: Project[];
  departments: Department[];
  budgets: Budget[];
  anomalies: AnomalyAlert[];
}): AnalyticsSnapshot {
  const activeReceipts = params.receipts.filter((r) => r.status !== ReceiptStatus.REJECTED);

  const totalExpensesAmt = addMoneyCents(params.expenses.map((e) => e.amount.amount));
  const totalReceiptsAmt = addMoneyCents(activeReceipts.map((r) => r.total?.amount));
  const reconciledReceipts = activeReceipts.filter(
    (r) => r.status === ReceiptStatus.MATCHED || r.status === ReceiptStatus.VERIFIED
  );
  const reconciledAmt = addMoneyCents(reconciledReceipts.map((r) => r.total?.amount));
  const totalTax = addMoneyCents(activeReceipts.map((r) => r.tax?.amount));

  const unmatchedCount = activeReceipts.filter((r) => r.status === ReceiptStatus.UNMATCHED).length;
  const pendingApprovals = activeReceipts.filter(
    (r) => r.status === ReceiptStatus.PARTIAL || r.approval_status === "pending"
  ).length;
  const reconciliationRate =
    activeReceipts.length > 0
      ? Math.round((reconciledReceipts.length / activeReceipts.length) * 100)
      : 0;

  const openAnomalies = params.anomalies.filter((a) => a.status === "open");
  const highAnomalies = openAnomalies.filter((a) => a.severity === "high").length;

  const avgQuality =
    activeReceipts.length > 0
      ? Math.round(
          activeReceipts.reduce((s, r) => s + (r.document_quality_score || 0), 0) /
            activeReceipts.length
        )
      : 0;

  // Monthly trend
  const monthMap = new Map<string, { expenses: number; receipts: number; tax: number }>();
  for (const e of params.expenses) {
    const m = e.expense_date.slice(0, 7);
    const cur = monthMap.get(m) ?? { expenses: 0, receipts: 0, tax: 0 };
    cur.expenses += Number(e.amount.amount);
    monthMap.set(m, cur);
  }
  for (const r of activeReceipts) {
    if (!r.transaction_date) continue;
    const m = r.transaction_date.slice(0, 7);
    const cur = monthMap.get(m) ?? { expenses: 0, receipts: 0, tax: 0 };
    cur.receipts += r.total ? Number(r.total.amount) : 0;
    cur.tax += r.tax ? Number(r.tax.amount) : 0;
    monthMap.set(m, cur);
  }
  const monthly_trend = [...monthMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, v]) => ({
      month,
      expenses: Number(v.expenses.toFixed(2)),
      receipts: Number(v.receipts.toFixed(2)),
      tax: Number(v.tax.toFixed(2)),
    }));

  // Category spend (expenses)
  const catMap = new Map<string, { amount: number; count: number }>();
  for (const e of params.expenses) {
    const cat = e.category || "General";
    const cur = catMap.get(cat) ?? { amount: 0, count: 0 };
    cur.amount += Number(e.amount.amount);
    cur.count += 1;
    catMap.set(cat, cur);
  }
  const by_category = [...catMap.entries()]
    .map(([category, v]) => ({ category, amount: Number(v.amount.toFixed(2)), count: v.count }))
    .sort((a, b) => b.amount - a.amount);

  // Project spend & coverage
  const by_project = params.projects.map((p) => {
    const pExp = params.expenses.filter((e) => e.project_id === p.id);
    const spend = pExp.reduce((s, e) => s + Number(e.amount.amount), 0);
    const covered = pExp.filter((e) =>
      activeReceipts.some((r) => r.matched_expense_id === e.id)
    ).length;
    return {
      id: p.id,
      code: p.code || p.id,
      name: p.name,
      spend: Number(spend.toFixed(2)),
      budget: p.budget ? Number(p.budget.amount) : 0,
      coverage_pct: pExp.length > 0 ? Math.round((covered / pExp.length) * 100) : 0,
    };
  });

  // Department spend
  const by_department = params.departments.map((d) => {
    const dExp = params.expenses.filter((e) => e.department_id === d.id);
    const spend = dExp.reduce((s, e) => s + Number(e.amount.amount), 0);
    return {
      id: d.id,
      code: d.code,
      name: d.name,
      spend: Number(spend.toFixed(2)),
      budget: d.budget ? Number(d.budget.amount) : 0,
      expense_count: dExp.length,
    };
  });

  // Channel distribution & average document quality
  const chMap = new Map<string, { count: number; qualitySum: number }>();
  for (const r of activeReceipts) {
    const cur = chMap.get(r.source_channel) ?? { count: 0, qualitySum: 0 };
    cur.count += 1;
    cur.qualitySum += r.document_quality_score || 0;
    chMap.set(r.source_channel, cur);
  }
  const by_channel = [...chMap.entries()].map(([channel, v]) => ({
    channel,
    count: v.count,
    avg_quality: Math.round(v.qualitySum / v.count),
  }));

  // Budget utilization
  const budget_utilization = params.budgets.map((b) => {
    let spent = 0;
    for (const e of params.expenses) {
      if (b.period && !e.expense_date.startsWith(b.period)) continue;
      const matches =
        b.scope_type === "global" ||
        (b.scope_type === "project" && e.project_id === b.scope_id) ||
        (b.scope_type === "department" && e.department_id === b.scope_id) ||
        (b.scope_type === "category" && (e.category || "").toLowerCase() === (b.scope_id || "").toLowerCase());
      if (matches) spent += Number(e.amount.amount);
    }
    const limit = Number(b.limit_amount.amount);
    return {
      id: b.id,
      name: b.name,
      scope_type: b.scope_type,
      period: b.period,
      spent: Number(spent.toFixed(2)),
      limit,
      pct: limit > 0 ? Math.round((spent / limit) * 100) : 0,
      alert_threshold_pct: b.alert_threshold_pct,
    };
  });

  // Tax summary by currency
  const taxMap = new Map<string, { cents: number; count: number }>();
  for (const r of activeReceipts) {
    const cur = taxMap.get(r.currency) ?? { cents: 0, count: 0 };
    if (r.tax) {
      cur.cents += Math.round(Number(r.tax.amount) * 100);
      cur.count += 1;
    }
    taxMap.set(r.currency, cur);
  }
  const tax_summary = [...taxMap.entries()].map(([currency, v]) => ({
    currency,
    tax_total: (v.cents / 100).toFixed(2),
    receipt_count: v.count,
  }));

  const reconciliation_funnel = [
    { stage: "Processed", count: params.receipts.length },
    {
      stage: "Auto-Matched",
      count: activeReceipts.filter((r) => r.status === ReceiptStatus.MATCHED).length,
    },
    {
      stage: "Needs Review",
      count: activeReceipts.filter((r) => r.status === ReceiptStatus.PARTIAL).length,
    },
    {
      stage: "Verified",
      count: activeReceipts.filter((r) => r.status === ReceiptStatus.VERIFIED).length,
    },
    { stage: "Unmatched", count: unmatchedCount },
  ];

  return {
    totals: {
      total_expenses_amount: totalExpensesAmt,
      total_receipts_amount: totalReceiptsAmt,
      reconciled_amount: reconciledAmt,
      total_tax_captured: totalTax,
      expense_count: params.expenses.length,
      receipt_count: params.receipts.length,
      reconciled_count: reconciledReceipts.length,
      unmatched_count: unmatchedCount,
      pending_approvals: pendingApprovals,
      reconciliation_rate_pct: reconciliationRate,
      open_anomalies: openAnomalies.length,
      high_anomalies: highAnomalies,
      avg_document_quality: avgQuality,
    },
    monthly_trend,
    by_category,
    by_project,
    by_department,
    by_channel,
    reconciliation_funnel,
    budget_utilization,
    tax_summary,
  };
}
