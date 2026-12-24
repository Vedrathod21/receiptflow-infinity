/**
 * ReceiptFlow Infinity — Enterprise API & Static Server
 * Cloud Dynasty · Beyond Boundaries. Beyond Time.
 */

import express, { NextFunction, Request, Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  askFinancialAssistant,
  extractReceiptWithGemini,
  isGeminiConfigured,
} from "./src/ai.js";
import {
  AuthSession,
  UserRole,
  createUser,
  deactivateUser,
  getAuthStatus,
  isAuthEnforced,
  listUsers,
  loginWithCredentials,
  setupInitialAdmin,
  verifyToken,
} from "./src/auth.js";
import {
  IngestItemInput,
  ReceiptPatchInput,
  addBudget,
  addDepartment,
  addExpense,
  addProject,
  createExpenseFromReceipt,
  deleteBudget,
  deleteExpense,
  deleteReceipt,
  exportAuditCsv,
  exportBackupSnapshot,
  exportExceptionsCsv,
  exportNamingManifest,
  exportPrintableReportHtml,
  exportTaxCsv,
  filterLedgerState,
  getIntegrationCatalog,
  getLedgerState,
  ingestReceipts,
  loadDemoExpenses,
  loadDemoProjects,
  loadDemoReceiptTexts,
  markAllNotificationsRead,
  processReceiptInput,
  restoreBackupSnapshot,
  runBatchReconcile,
  runDemo,
  sendSlackWebhookTest,
  setFinancialPeriodStatus,
  toggleAutomation,
  updateAnomalyStatus,
  updateExpense,
  updatePolicy,
  updateReceipt,
} from "./src/engine.js";
import { generateWorkbookBuffer } from "./src/excel.js";
import { generateExecutivePdfBuffer } from "./src/pdf.js";
import {
  AnomalyStatus,
  ApprovalStatus,
  Budget,
  CaptureChannel,
  MatchWeights,
  ReceiptStatus,
} from "./src/models.js";
import { normalizeReceipt } from "./src/normalizer.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "15mb" }));

// Security headers
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  next();
});

// Simple in-memory rate limiter for heavy/AI routes
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function rateLimit(maxPerMinute: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${req.ip || "local"}:${req.path}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + 60_000 });
      next();
      return;
    }
    if (bucket.count >= maxPerMinute) {
      res.status(429).json({ error: "Rate limit exceeded. Please try again in a minute." });
      return;
    }
    bucket.count += 1;
    next();
  };
}

const ALLOWED_EXTENSIONS = new Set([
  ".pdf", ".txt", ".csv", ".eml", ".msg",
  ".jpg", ".jpeg", ".png", ".webp", ".heic", ".bmp", ".tiff", ".tif",
]);

const VALID_CHANNELS = new Set<string>(Object.values(CaptureChannel));
const VALID_STATUSES = new Set<string>(Object.values(ReceiptStatus));
const VALID_APPROVALS = new Set<string>(Object.values(ApprovalStatus));
const VALID_ANOMALY_STATUS = new Set<string>(["open", "resolved", "dismissed"]);
const VALID_BUDGET_SCOPES = new Set<string>(["project", "department", "category", "global"]);

function parseChannel(value: unknown): CaptureChannel | undefined {
  return typeof value === "string" && VALID_CHANNELS.has(value)
    ? (value as CaptureChannel)
    : undefined;
}
function parseStatus(value: unknown): ReceiptStatus | undefined {
  return typeof value === "string" && VALID_STATUSES.has(value)
    ? (value as ReceiptStatus)
    : undefined;
}
function parseApproval(value: unknown): ApprovalStatus | undefined {
  return typeof value === "string" && VALID_APPROVALS.has(value)
    ? (value as ApprovalStatus)
    : undefined;
}
function isValidIsoDate(val: unknown): val is string {
  return typeof val === "string" && /^\d{4}-\d{2}-\d{2}$/.test(val);
}

// Auth / RBAC middleware (enforced strictly once admin password is claimed or ADMIN_PASSCODE is set)
const VALID_ROLES = new Set<UserRole>(["admin", "finance_reviewer", "employee"]);
const VALID_REIMBURSEMENT = new Set(["none", "pending", "reimbursed"]);

function readSession(req: Request): AuthSession | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) return null;
  return verifyToken(header.slice(7).trim());
}

function getActor(req: Request): string {
  const sess = (req as Request & { session?: AuthSession }).session;
  return sess ? sess.name : "Finance Reviewer";
}

function requireAuth(allowedRoles?: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const sess = readSession(req);
    if (sess) {
      (req as Request & { session?: AuthSession }).session = sess;
      if (allowedRoles && !allowedRoles.includes(sess.role)) {
        res.status(403).json({ error: `Requires role: ${allowedRoles.join(" or ")}.` });
        return;
      }
      next();
      return;
    }
    if (!isAuthEnforced()) {
      next();
      return;
    }
    res.status(401).json({ error: "Authentication required. Please sign in to continue." });
  };
}

function sendRouteError(res: Response, err: unknown, fallback: string): void {
  const code = (err as { statusCode?: number; status?: number }).statusCode || (err as { status?: number }).status || 500;
  const msg = err instanceof Error ? err.message : fallback;
  res.status(code >= 400 && code < 600 ? code : 500).json({ error: msg });
}

// Auth & User Management routes
app.get("/api/auth/status", (_req: Request, res: Response) => {
  res.json(getAuthStatus());
});

app.get("/api/auth/me", (req: Request, res: Response) => {
  const sess = readSession(req);
  res.json({
    ...getAuthStatus(),
    authenticated: Boolean(sess),
    user: sess
      ? { id: sess.user_id, org_id: sess.org_id, email: sess.email, name: sess.name, role: sess.role }
      : null,
  });
});

app.post("/api/auth/setup", rateLimit(10), (req: Request, res: Response) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const result = setupInitialAdmin({
      email: typeof body.email === "string" ? body.email : "",
      name: typeof body.name === "string" ? body.name : "",
      password: typeof body.password === "string" ? body.password : "",
      org_id: typeof body.org_id === "string" ? body.org_id : undefined,
    });
    res.status(201).json({ ...result, ...getAuthStatus() });
  } catch (err) {
    sendRouteError(res, err, "Admin setup failed.");
  }
});

app.post("/api/auth/login", rateLimit(15), (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const result = loginWithCredentials({
    email: typeof body.email === "string" ? body.email : undefined,
    password: typeof body.password === "string" ? body.password : "",
  });
  if (!result) {
    res.status(401).json({ error: "Invalid email or password." });
    return;
  }
  res.json({ ...result, ...getAuthStatus() });
});

app.post("/api/auth/logout", (_req: Request, res: Response) => {
  res.json({ ok: true });
});

app.get("/api/users", requireAuth(["admin"]), (req: Request, res: Response) => {
  const sess = (req as Request & { session?: AuthSession }).session;
  res.json({ users: listUsers(sess?.org_id) });
});

app.post("/api/users", requireAuth(["admin"]), (req: Request, res: Response) => {
  try {
    const sess = (req as Request & { session?: AuthSession }).session;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const role = typeof body.role === "string" && VALID_ROLES.has(body.role as UserRole)
      ? (body.role as UserRole)
      : "employee";
    const user = createUser({
      org_id: sess?.org_id || "org-cloud-dynasty",
      email: typeof body.email === "string" ? body.email : "",
      name: typeof body.name === "string" ? body.name : "",
      role,
      password: typeof body.password === "string" ? body.password : "",
    });
    res.status(201).json({ user });
  } catch (err) {
    sendRouteError(res, err, "Failed to create user.");
  }
});

app.delete("/api/users/:id", requireAuth(["admin"]), (req: Request, res: Response) => {
  try {
    const sess = (req as Request & { session?: AuthSession }).session;
    const ok = deactivateUser(String(req.params.id || ""), sess?.org_id || "org-cloud-dynasty");
    if (!ok) {
      res.status(404).json({ error: "User not found." });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    sendRouteError(res, err, "Failed to deactivate user.");
  }
});

// Health & full state
app.get("/api/health", (_req: Request, res: Response) => {
  res.json({
    status: "ok",
    service: "ReceiptFlow Infinity",
    ai_configured: isGeminiConfigured(),
  });
});

app.get("/api/state", requireAuth(), (_req: Request, res: Response) => {
  res.json(getLedgerState());
});

app.get("/api/analytics", requireAuth(), (_req: Request, res: Response) => {
  res.json(getLedgerState().analytics);
});

app.get("/api/expenses", requireAuth(), (_req: Request, res: Response) => {
  const state = getLedgerState();
  res.json({ expenses: state.expenses, projects: state.projects, departments: state.departments, expense_coverage: state.expense_coverage });
});

app.get("/api/demo/samples", (_req: Request, res: Response) => {
  res.json({
    samples: loadDemoReceiptTexts().map(([filename, rawText]) => ({ filename, rawText })),
  });
});

app.get("/api/demo", requireAuth(), (_req: Request, res: Response) => {
  res.json(getLedgerState());
});

app.post("/api/demo", requireAuth(["admin"]), (_req: Request, res: Response) => {
  try {
    res.json(runDemo());
  } catch (err) {
    console.error("Demo reset failed:", err);
    res.status(500).json({ error: "Failed to reset reconciliation demo." });
  }
});

// Batch ingest with upload validation
app.post("/api/ingest", requireAuth(["admin", "finance_reviewer", "employee"]), rateLimit(30), async (req: Request, res: Response) => {
  try {
    const body = req.body as { items?: unknown } | undefined;
    if (!body || !Array.isArray(body.items) || body.items.length === 0) {
      res.status(400).json({ error: "items must be a non-empty array." });
      return;
    }
    if (body.items.length > 25) {
      res.status(400).json({ error: "Maximum 25 receipts per batch." });
      return;
    }

    const sanitized: IngestItemInput[] = [];
    for (const raw of body.items) {
      const obj = (raw ?? {}) as Record<string, unknown>;
      const filename =
        typeof obj.filename === "string" && obj.filename.trim()
          ? path.basename(obj.filename.trim())
          : "receipt.txt";
      const ext = path.extname(filename).toLowerCase();
      if (ext && !ALLOWED_EXTENSIONS.has(ext)) {
        res.status(400).json({ error: `Unsupported file type: ${ext}` });
        return;
      }
      sanitized.push({
        filename,
        channel: parseChannel(obj.channel),
        rawText: typeof obj.rawText === "string" ? obj.rawText : undefined,
        fileBase64: typeof obj.fileBase64 === "string" ? obj.fileBase64 : undefined,
        mimeType: typeof obj.mimeType === "string" ? obj.mimeType : undefined,
        imagePreviewUrl:
          typeof obj.imagePreviewUrl === "string" && obj.imagePreviewUrl.startsWith("data:image/")
            ? obj.imagePreviewUrl
            : null,
        aiData:
          obj.aiData && typeof obj.aiData === "object"
            ? (obj.aiData as IngestItemInput["aiData"])
            : undefined,
      });
    }

    const result = await ingestReceipts(sanitized);
    res.status(201).json(result);
  } catch (err) {
    console.error("Batch ingest failed:", err);
    res.status(500).json({ error: "Failed to ingest receipt batch." });
  }
});

// Receipt CRUD & review
app.patch("/api/receipts/:id", requireAuth(["admin", "finance_reviewer"]), (req: Request, res: Response) => {
  const id = String(req.params.id || "");
  const body = (req.body ?? {}) as Record<string, unknown>;
  const patch: ReceiptPatchInput = {};

  if ("merchant" in body) patch.merchant = typeof body.merchant === "string" ? body.merchant : null;
  if ("transaction_date" in body) {
    patch.transaction_date = isValidIsoDate(body.transaction_date) ? body.transaction_date : null;
  }
  if ("total_amount" in body) {
    if (body.total_amount === null || body.total_amount === "") patch.total_amount = null;
    else if (Number.isFinite(Number(body.total_amount))) patch.total_amount = Number(body.total_amount);
    else {
      res.status(400).json({ error: "Invalid total_amount value." });
      return;
    }
  }
  if ("subtotal_amount" in body) {
    patch.subtotal_amount =
      body.subtotal_amount === null || body.subtotal_amount === ""
        ? null
        : Number.isFinite(Number(body.subtotal_amount))
        ? Number(body.subtotal_amount)
        : undefined;
  }
  if ("tax_amount" in body) {
    patch.tax_amount =
      body.tax_amount === null || body.tax_amount === ""
        ? null
        : Number.isFinite(Number(body.tax_amount))
        ? Number(body.tax_amount)
        : undefined;
  }
  if ("payment_method" in body) patch.payment_method = typeof body.payment_method === "string" ? body.payment_method : null;
  if ("transaction_ref" in body) patch.transaction_ref = typeof body.transaction_ref === "string" ? body.transaction_ref : null;
  if ("category" in body) patch.category = typeof body.category === "string" ? body.category : null;
  if ("currency" in body && typeof body.currency === "string" && /^[A-Z]{3}$/.test(body.currency.toUpperCase())) {
    patch.currency = body.currency.toUpperCase();
  }
  if ("source_channel" in body) {
    const ch = parseChannel(body.source_channel);
    if (ch) patch.source_channel = ch;
  }
  if ("raw_text" in body) patch.raw_text = typeof body.raw_text === "string" ? body.raw_text : null;
  if ("notes" in body) patch.notes = typeof body.notes === "string" ? body.notes : null;
  if ("status" in body) {
    const st = parseStatus(body.status);
    if (st) patch.status = st;
  }
  if ("approval_status" in body) {
    const ap = parseApproval(body.approval_status);
    if (ap) patch.approval_status = ap;
  }
  if ("matched_expense_id" in body) patch.matched_expense_id = typeof body.matched_expense_id === "string" ? body.matched_expense_id : null;
  if ("matched_project_id" in body) patch.matched_project_id = typeof body.matched_project_id === "string" ? body.matched_project_id : null;
  if ("department_id" in body) patch.department_id = typeof body.department_id === "string" ? body.department_id : null;
  if (body.reparse_from_text === true) patch.reparse_from_text = true;
  if (body.rematch === true) patch.rematch = true;

  try {
    const updated = updateReceipt(id, patch, getActor(req));
    if (!updated) {
      res.status(404).json({ error: "Receipt not found." });
      return;
    }
    res.json(updated);
  } catch (err) {
    sendRouteError(res, err, "Invalid update payload.");
  }
});

app.delete("/api/receipts/:id", requireAuth(["admin", "finance_reviewer"]), (req: Request, res: Response) => {
  try {
    const state = deleteReceipt(String(req.params.id || ""), getActor(req));
    if (!state) {
      res.status(404).json({ error: "Receipt not found." });
      return;
    }
    res.json(state);
  } catch (err) {
    sendRouteError(res, err, "Failed to delete receipt.");
  }
});

app.post("/api/receipts/:id/create-expense", requireAuth(["admin", "finance_reviewer"]), (req: Request, res: Response) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const created = createExpenseFromReceipt(String(req.params.id || ""), {
      project_id: typeof body.project_id === "string" && body.project_id ? body.project_id : null,
      category: typeof body.category === "string" ? body.category : null,
      description: typeof body.description === "string" ? body.description : null,
    });
    if (!created) {
      res.status(404).json({ error: "Receipt not found." });
      return;
    }
    res.status(201).json(created);
  } catch (err) {
    sendRouteError(res, err, "Failed to create expense from receipt.");
  }
});

// Expenses
app.post("/api/expenses", requireAuth(["admin", "finance_reviewer", "employee"]), (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const description = typeof body.description === "string" ? body.description.trim() : "";
  const amount = Number(body.amount);
  if (!description) {
    res.status(400).json({ error: "Expense description is required." });
    return;
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    res.status(400).json({ error: "Amount must be a positive number." });
    return;
  }
  if (!isValidIsoDate(body.expense_date)) {
    res.status(400).json({ error: "Valid expense_date (YYYY-MM-DD) is required." });
    return;
  }
  try {
    const created = addExpense({
      description,
      amount,
      currency: typeof body.currency === "string" && /^[A-Z]{3}$/.test(body.currency.toUpperCase()) ? body.currency.toUpperCase() : "USD",
      expense_date: body.expense_date,
      merchant_hint: typeof body.merchant_hint === "string" ? body.merchant_hint : null,
      transaction_ref: typeof body.transaction_ref === "string" ? body.transaction_ref : null,
      category: typeof body.category === "string" ? body.category : null,
      project_id: typeof body.project_id === "string" && body.project_id ? body.project_id : null,
      department_id: typeof body.department_id === "string" && body.department_id ? body.department_id : null,
      is_recurring: body.is_recurring === true,
    });
    res.status(201).json(created);
  } catch (err) {
    sendRouteError(res, err, "Failed to create expense.");
  }
});

app.patch("/api/expenses/:id", requireAuth(["admin", "finance_reviewer"]), (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  if ("amount" in body && (!Number.isFinite(Number(body.amount)) || Number(body.amount) <= 0)) {
    res.status(400).json({ error: "Amount must be a positive number." });
    return;
  }
  if ("expense_date" in body && !isValidIsoDate(body.expense_date)) {
    res.status(400).json({ error: "Valid expense_date (YYYY-MM-DD) is required." });
    return;
  }
  try {
    const updated = updateExpense(
      String(req.params.id || ""),
      {
        description: typeof body.description === "string" ? body.description : undefined,
        amount: body.amount !== undefined ? Number(body.amount) : undefined,
        currency: typeof body.currency === "string" && /^[A-Z]{3}$/.test(body.currency.toUpperCase()) ? body.currency.toUpperCase() : undefined,
        expense_date: typeof body.expense_date === "string" ? body.expense_date : undefined,
        merchant_hint: "merchant_hint" in body ? (typeof body.merchant_hint === "string" ? body.merchant_hint : null) : undefined,
        transaction_ref: "transaction_ref" in body ? (typeof body.transaction_ref === "string" ? body.transaction_ref : null) : undefined,
        category: typeof body.category === "string" ? body.category : undefined,
        project_id: "project_id" in body ? (typeof body.project_id === "string" && body.project_id ? body.project_id : null) : undefined,
        department_id: "department_id" in body ? (typeof body.department_id === "string" && body.department_id ? body.department_id : null) : undefined,
        approval_status: parseApproval(body.approval_status),
        reimbursement_status:
          typeof body.reimbursement_status === "string" && VALID_REIMBURSEMENT.has(body.reimbursement_status)
            ? (body.reimbursement_status as "none" | "pending" | "reimbursed")
            : undefined,
        is_recurring: typeof body.is_recurring === "boolean" ? body.is_recurring : undefined,
      },
      getActor(req)
    );
    if (!updated) {
      res.status(404).json({ error: "Expense not found." });
      return;
    }
    res.json(updated);
  } catch (err) {
    sendRouteError(res, err, "Failed to update expense.");
  }
});

app.delete("/api/expenses/:id", requireAuth(["admin", "finance_reviewer"]), (req: Request, res: Response) => {
  try {
    const state = deleteExpense(String(req.params.id || ""));
    if (!state) {
      res.status(404).json({ error: "Expense not found." });
      return;
    }
    res.json(state);
  } catch (err) {
    sendRouteError(res, err, "Failed to delete expense.");
  }
});

// Financial Period Close / Reopen
app.get("/api/periods", requireAuth(), (_req: Request, res: Response) => {
  res.json({ periods: getLedgerState().periods });
});

app.post("/api/periods/:period/close", requireAuth(["admin"]), (req: Request, res: Response) => {
  try {
    res.json(setFinancialPeriodStatus(String(req.params.period || ""), "closed", getActor(req)));
  } catch (err) {
    sendRouteError(res, err, "Failed to close period.");
  }
});

app.post("/api/periods/:period/reopen", requireAuth(["admin"]), (req: Request, res: Response) => {
  try {
    res.json(setFinancialPeriodStatus(String(req.params.period || ""), "open", getActor(req)));
  } catch (err) {
    sendRouteError(res, err, "Failed to reopen period.");
  }
});

// Projects & Departments
app.post("/api/projects", requireAuth(["admin", "finance_reviewer"]), (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const code = typeof body.code === "string" ? body.code.trim() : "";
  if (!name || !code) {
    res.status(400).json({ error: "Project name and code are required." });
    return;
  }
  const budget =
    body.budget === null || body.budget === "" || body.budget === undefined
      ? null
      : Number.isFinite(Number(body.budget)) && Number(body.budget) >= 0
      ? Number(body.budget)
      : null;
  res.status(201).json(
    addProject({
      name,
      code,
      department_id: typeof body.department_id === "string" && body.department_id ? body.department_id : null,
      budget,
      owner: typeof body.owner === "string" ? body.owner : null,
    })
  );
});

app.get("/api/departments", requireAuth(), (_req: Request, res: Response) => {
  res.json({ departments: getLedgerState().departments });
});

app.post("/api/departments", requireAuth(["admin"]), (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const code = typeof body.code === "string" ? body.code.trim() : "";
  if (!name || !code) {
    res.status(400).json({ error: "Department name and code are required." });
    return;
  }
  const budget =
    body.budget === null || body.budget === "" || body.budget === undefined
      ? null
      : Number.isFinite(Number(body.budget)) && Number(body.budget) >= 0
      ? Number(body.budget)
      : null;
  res.status(201).json(
    addDepartment({
      name,
      code,
      budget,
      lead: typeof body.lead === "string" ? body.lead : null,
    })
  );
});

// Budgets & Policies
app.get("/api/budgets", requireAuth(), (_req: Request, res: Response) => {
  res.json({ budgets: getLedgerState().budgets });
});

app.post("/api/budgets", requireAuth(["admin", "finance_reviewer"]), (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const scopeType = typeof body.scope_type === "string" && VALID_BUDGET_SCOPES.has(body.scope_type)
    ? (body.scope_type as Budget["scope_type"])
    : null;
  const limit = Number(body.limit_amount);
  const period = typeof body.period === "string" && /^\d{4}-\d{2}$/.test(body.period)
    ? body.period
    : new Date().toISOString().slice(0, 7);

  if (!name || !scopeType || !Number.isFinite(limit) || limit <= 0) {
    res.status(400).json({ error: "Valid name, scope_type, and positive limit_amount are required." });
    return;
  }
  res.status(201).json(
    addBudget({
      name,
      scope_type: scopeType,
      scope_id: typeof body.scope_id === "string" && body.scope_id ? body.scope_id : null,
      period,
      limit_amount: limit,
      alert_threshold_pct:
        Number.isFinite(Number(body.alert_threshold_pct)) && Number(body.alert_threshold_pct) > 0 && Number(body.alert_threshold_pct) <= 100
          ? Number(body.alert_threshold_pct)
          : 80,
    })
  );
});

app.delete("/api/budgets/:id", requireAuth(["admin"]), (req: Request, res: Response) => {
  const state = deleteBudget(String(req.params.id || ""));
  if (!state) {
    res.status(404).json({ error: "Budget not found." });
    return;
  }
  res.json(state);
});

app.get("/api/policies", requireAuth(), (_req: Request, res: Response) => {
  res.json({ policies: getLedgerState().policies });
});

app.patch("/api/policies/:id", requireAuth(["admin"]), (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const parsePosNumber = (val: unknown, label: string): number | undefined | null => {
    if (val === undefined) return undefined;
    const num = Number(val);
    if (!Number.isFinite(num) || num < 0) {
      res.status(400).json({ error: `${label} must be a non-negative finite number.` });
      return null;
    }
    return num;
  };
  const maxAmount = parsePosNumber(body.max_amount, "max_amount");
  if (maxAmount === null) return;
  const requireReceiptAbove = parsePosNumber(body.require_receipt_above, "require_receipt_above");
  if (requireReceiptAbove === null) return;

  let autoApproveBelow: number | null | undefined;
  if (body.auto_approve_high_confidence_below === null || body.auto_approve_high_confidence_below === "") {
    autoApproveBelow = null;
  } else if (body.auto_approve_high_confidence_below !== undefined) {
    const parsed = parsePosNumber(body.auto_approve_high_confidence_below, "auto_approve_high_confidence_below");
    if (parsed === null) return;
    autoApproveBelow = parsed;
  }

  try {
    const state = updatePolicy(String(req.params.id || ""), {
      max_amount: maxAmount,
      require_receipt_above: requireReceiptAbove,
      allowed_currencies: Array.isArray(body.allowed_currencies)
        ? body.allowed_currencies.filter((c): c is string => typeof c === "string")
        : undefined,
      auto_approve_high_confidence_below: autoApproveBelow,
      active: typeof body.active === "boolean" ? body.active : undefined,
    });
    if (!state) {
      res.status(404).json({ error: "Policy not found." });
      return;
    }
    res.json(state);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Invalid policy update." });
  }
});

// Anomalies, Automations, Audit Logs, Notifications, Integrations
app.get("/api/anomalies", requireAuth(), (_req: Request, res: Response) => {
  res.json({ anomalies: getLedgerState().anomalies });
});

app.patch("/api/anomalies/:id", requireAuth(["admin", "finance_reviewer"]), (req: Request, res: Response) => {
  const status = (req.body as Record<string, unknown> | undefined)?.status;
  if (typeof status !== "string" || !VALID_ANOMALY_STATUS.has(status)) {
    res.status(400).json({ error: "Invalid anomaly status (open, resolved, or dismissed)." });
    return;
  }
  const state = updateAnomalyStatus(String(req.params.id || ""), status as AnomalyStatus);
  if (!state) {
    res.status(404).json({ error: "Anomaly alert not found." });
    return;
  }
  res.json(state);
});

app.get("/api/automations", requireAuth(), (_req: Request, res: Response) => {
  res.json({ automations: getLedgerState().automations });
});

app.patch("/api/automations/:id", requireAuth(["admin"]), (req: Request, res: Response) => {
  const enabled = (req.body as Record<string, unknown> | undefined)?.enabled;
  if (typeof enabled !== "boolean") {
    res.status(400).json({ error: "enabled boolean is required." });
    return;
  }
  const state = toggleAutomation(String(req.params.id || ""), enabled);
  if (!state) {
    res.status(404).json({ error: "Automation rule not found." });
    return;
  }
  res.json(state);
});

app.get("/api/audit-logs", requireAuth(["admin", "finance_reviewer"]), (_req: Request, res: Response) => {
  res.json({ audit_logs: getLedgerState().audit_logs });
});

app.get("/api/notifications", requireAuth(), (_req: Request, res: Response) => {
  res.json({ notifications: getLedgerState().notifications });
});

app.post("/api/notifications/read-all", requireAuth(), (_req: Request, res: Response) => {
  res.json(markAllNotificationsRead());
});

app.get("/api/integrations", requireAuth(), (_req: Request, res: Response) => {
  res.json({ integrations: getIntegrationCatalog() });
});

// Reconciliation & legacy CLI-equivalent endpoints
app.post("/api/reconcile", requireAuth(["admin", "finance_reviewer"]), (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const minScore = body.minScore !== undefined && Number.isFinite(Number(body.minScore))
    ? Number(body.minScore)
    : undefined;
  const amountTolerance =
    body.amountTolerance !== undefined && Number.isFinite(Number(body.amountTolerance)) && Number(body.amountTolerance) >= 0
      ? Number(body.amountTolerance)
      : undefined;

  let weights: MatchWeights | undefined;
  if (body.weights && typeof body.weights === "object") {
    const w = body.weights as Record<string, unknown>;
    const amt = Number(w.amount);
    const dt = Number(w.date);
    const mer = Number(w.merchant);
    const proj = Number(w.project);
    if ([amt, dt, mer, proj].every((n) => Number.isFinite(n) && n >= 0) && amt + dt + mer + proj > 0) {
      weights = { amount: amt, date: dt, merchant: mer, project: proj };
    }
  }
  res.json(runBatchReconcile({ minScore, amountTolerance, weights, preserveManual: body.preserveManual !== false }));
});

app.post("/api/normalize", requireAuth(), (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const rawText = typeof body?.rawText === "string" ? body.rawText : "";
  if (!rawText.trim()) {
    res.status(400).json({ error: "rawText is required and must be a non-empty string." });
    return;
  }
  const filename =
    typeof body?.filename === "string" && body.filename.trim()
      ? path.basename(body.filename.trim())
      : "receipt.txt";
  res.json({ receipt: normalizeReceipt(filename, parseChannel(body?.channel), rawText) });
});

app.post("/api/match", requireAuth(), (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const rawText = typeof body?.rawText === "string" ? body.rawText : "";
  if (!rawText.trim()) {
    res.status(400).json({ error: "rawText is required and must be a non-empty string." });
    return;
  }
  const filename =
    typeof body?.filename === "string" && body.filename.trim()
      ? path.basename(body.filename.trim())
      : "receipt.txt";
  const minScoreRaw = Number(body?.minScore);
  const minScore = Number.isFinite(minScoreRaw) && minScoreRaw >= 0 && minScoreRaw <= 1 ? minScoreRaw : 0.40;
  const state = getLedgerState();
  const expenses = state.expenses.length ? state.expenses : loadDemoExpenses();
  const projects = state.projects.length ? state.projects : loadDemoProjects();
  const result = processReceiptInput({ filename, rawText, channel: parseChannel(body?.channel), expenses, projects, minScore });
  res.json({ receipt: result.receipt, match: result.match, expenses, projects });
});

// AI Document Intelligence & Financial Assistant (server-side @google/genai)
app.post("/api/ai/extract", requireAuth(["admin", "finance_reviewer", "employee"]), rateLimit(20), async (req: Request, res: Response) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const filename =
      typeof body.filename === "string" && body.filename.trim()
        ? path.basename(body.filename.trim())
        : "receipt.jpg";
    const fileBase64 = typeof body.fileBase64 === "string" ? body.fileBase64 : undefined;
    const mimeType = typeof body.mimeType === "string" ? body.mimeType : undefined;
    const rawText = typeof body.rawText === "string" ? body.rawText : undefined;

    if (!fileBase64 && (!rawText || !rawText.trim())) {
      res.status(400).json({ error: "Provide either fileBase64 or rawText for AI extraction." });
      return;
    }

    const extracted = await extractReceiptWithGemini({ filename, fileBase64, mimeType, rawText });
    res.json({ extracted });
  } catch (err) {
    sendRouteError(res, err, "AI extraction failed.");
  }
});

app.post("/api/ai/ask", requireAuth(), rateLimit(25), async (req: Request, res: Response) => {
  try {
    const question = typeof (req.body as Record<string, unknown> | undefined)?.question === "string"
      ? String((req.body as Record<string, unknown>).question).trim()
      : "";
    if (!question) {
      res.status(400).json({ error: "Please enter a financial question." });
      return;
    }
    const state = getLedgerState();
    const reply = await askFinancialAssistant({
      question,
      receipts: state.receipts,
      expenses: state.expenses,
      projects: state.projects,
      departments: state.departments,
      budgets: state.budgets,
      anomalies: state.anomalies,
      analytics: state.analytics,
    });
    res.json(reply);
  } catch (err) {
    const status = (err as { statusCode?: number; status?: number }).statusCode || (err as { status?: number }).status || 500;
    const message = err instanceof Error ? err.message : "AI Assistant request failed.";
    res.status(status >= 400 && status < 600 ? status : 500).json({ error: message });
  }
});

app.post("/api/integrations/test-slack", requireAuth(["admin"]), rateLimit(10), async (_req: Request, res: Response) => {
  try {
    const state = getLedgerState();
    const out = await sendSlackWebhookTest(
      `ReceiptFlow Infinity test alert: ${state.analytics.totals.receipt_count} receipts, ${state.analytics.totals.open_anomalies} open flags.`
    );
    res.json(out);
  } catch (err) {
    sendRouteError(res, err, "Webhook test failed.");
  }
});

// Backup & Restore
app.get("/api/export/backup", requireAuth(["admin"]), (_req: Request, res: Response) => {
  const snap = exportBackupSnapshot(getLedgerState());
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="receiptflow_backup_${new Date().toISOString().slice(0, 10)}.json"`);
  res.send(JSON.stringify(snap, null, 2));
});

app.post("/api/backup/restore", requireAuth(["admin"]), rateLimit(10), (req: Request, res: Response) => {
  try {
    res.json(restoreBackupSnapshot(req.body, getActor(req)));
  } catch (err) {
    sendRouteError(res, err, "Failed to restore workspace backup.");
  }
});

function getFilteredExportState(req: Request) {
  const q = req.query as Record<string, unknown>;
  return filterLedgerState(getLedgerState(), {
    from: typeof q.from === "string" ? q.from : undefined,
    to: typeof q.to === "string" ? q.to : undefined,
    project_id: typeof q.project_id === "string" ? q.project_id : undefined,
  });
}

// Native Excel (.xlsx) Export
app.get("/api/export/xlsx", requireAuth(), async (req: Request, res: Response) => {
  try {
    const buf = await generateWorkbookBuffer(getFilteredExportState(req));
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", 'attachment; filename="receiptflow_infinity_report.xlsx"');
    res.send(buf);
  } catch (err) {
    sendRouteError(res, err, "Failed to generate Excel workbook.");
  }
});

// Native Binary PDF Executive Statement Export
app.get("/api/export/pdf", requireAuth(), async (req: Request, res: Response) => {
  try {
    const buf = await generateExecutivePdfBuffer(getFilteredExportState(req));
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", 'attachment; filename="receiptflow_executive_statement.pdf"');
    res.send(buf);
  } catch (err) {
    sendRouteError(res, err, "Failed to generate PDF report.");
  }
});

// Reporting & Export Center
app.get("/api/export/csv", requireAuth(), (req: Request, res: Response) => {
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="receiptflow_audit_ledger.csv"');
  res.send(exportAuditCsv(getFilteredExportState(req)));
});

app.get("/api/export/tax-csv", requireAuth(), (req: Request, res: Response) => {
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="receiptflow_tax_summary.csv"');
  res.send(exportTaxCsv(getFilteredExportState(req)));
});

app.get("/api/export/exceptions-csv", requireAuth(), (req: Request, res: Response) => {
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="receiptflow_exceptions_report.csv"');
  res.send(exportExceptionsCsv(getFilteredExportState(req)));
});

app.get("/api/export/json", requireAuth(), (req: Request, res: Response) => {
  const state = getFilteredExportState(req);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="receiptflow_reconciliation_report.json"');
  res.send(JSON.stringify({ summary: state.summary, report: state.report, analytics: state.analytics, receipts: state.receipts }, null, 2));
});

app.get("/api/export/manifest", requireAuth(), (req: Request, res: Response) => {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="receiptflow_naming_manifest.json"');
  res.send(JSON.stringify(exportNamingManifest(getFilteredExportState(req)), null, 2));
});

app.get("/api/export/report-html", requireAuth(), (req: Request, res: Response) => {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(exportPrintableReportHtml(getFilteredExportState(req)));
});

app.get("/api/docs", (_req: Request, res: Response) => {
  res.json({
    title: "ReceiptFlow Infinity REST API",
    version: "2.3.0",
    endpoints: [
      "GET /api/health",
      "GET /api/auth/status",
      "GET /api/auth/me",
      "POST /api/auth/setup",
      "POST /api/auth/login",
      "GET|POST /api/users",
      "DELETE /api/users/:id",
      "GET /api/state",
      "GET /api/analytics",
      "POST /api/demo",
      "POST /api/ingest",
      "PATCH|DELETE /api/receipts/:id",
      "POST /api/receipts/:id/create-expense",
      "GET|POST /api/expenses",
      "PATCH|DELETE /api/expenses/:id",
      "GET /api/periods",
      "POST /api/periods/:period/close",
      "POST /api/periods/:period/reopen",
      "POST /api/projects",
      "GET|POST /api/departments",
      "GET|POST /api/budgets",
      "DELETE /api/budgets/:id",
      "GET|PATCH /api/policies/:id",
      "GET|PATCH /api/anomalies/:id",
      "GET|PATCH /api/automations/:id",
      "GET /api/audit-logs",
      "GET /api/notifications",
      "POST /api/notifications/read-all",
      "GET /api/integrations",
      "POST /api/integrations/test-slack",
      "POST /api/reconcile",
      "POST /api/normalize",
      "POST /api/match",
      "POST /api/ai/extract",
      "POST /api/ai/ask",
      "GET /api/export/xlsx",
      "GET /api/export/pdf",
      "GET /api/export/csv",
      "GET /api/export/tax-csv",
      "GET /api/export/exceptions-csv",
      "GET /api/export/json",
      "GET /api/export/manifest",
      "GET /api/export/report-html",
      "GET /api/export/backup",
      "POST /api/backup/restore",
    ],
  });
});

const localPublicDir = path.join(__dirname, "public");
const publicDir = fs.existsSync(localPublicDir)
  ? localPublicDir
  : path.join(process.cwd(), "public");
app.use(express.static(publicDir));

app.get("*", (req: Request, res: Response) => {
  if (req.path.startsWith("/api/")) {
    res.status(404).json({ error: "Endpoint not found" });
    return;
  }
  res.sendFile(path.join(publicDir, "index.html"));
});

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error("Unhandled server error:", err);
  res.status(500).json({ error: "Internal server error." });
});

if (!process.env.VERCEL) {
  app.listen(PORT, HOST, () => {
    console.log(`ReceiptFlow Infinity running at http://${HOST}:${PORT}`);
  });
}

export default app;
