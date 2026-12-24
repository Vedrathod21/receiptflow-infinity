import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import ExcelJS from "exceljs";
import {
  createUser,
  deactivateUser,
  getAuthStatus,
  hashPassword,
  loginWithCredentials,
  resetUsersCacheForTests,
  setupInitialAdmin,
  signToken,
  verifyPassword,
  verifyToken,
} from "../src/auth.js";
import {
  computeExpenseCoverage,
  deleteExpense,
  exportBackupSnapshot,
  filterLedgerState,
  restoreBackupSnapshot,
  runDemo,
  setFinancialPeriodStatus,
  updateExpense,
} from "../src/engine.js";
import { generateWorkbookBuffer } from "../src/excel.js";
import { computeMatchScore } from "../src/matcher.js";
import { generateExecutivePdfBuffer } from "../src/pdf.js";
import {
  ApprovalStatus,
  CaptureChannel,
  Expense,
  ReceiptStatus,
  makeMoney,
} from "../src/models.js";
import { normalizeReceipt } from "../src/normalizer.js";

describe("Auth, RBAC & Sessions", () => {
  afterEach(() => {
    resetUsersCacheForTests(true);
    delete process.env.ADMIN_PASSCODE;
  });

  it("hashes passwords with unique salts and verifies accurately", () => {
    const h1 = hashPassword("StrongPass!23");
    const h2 = hashPassword("StrongPass!23");
    assert.notEqual(h1, h2);
    assert.equal(verifyPassword("StrongPass!23", h1), true);
    assert.equal(verifyPassword("WrongPass", h1), false);
  });

  it("signs and verifies bearer tokens and rejects tampering", () => {
    const tok = signToken({
      user_id: "usr-1",
      org_id: "org-test",
      email: "a@b.com",
      name: "Alice",
      role: "admin",
    });
    const ok = verifyToken(tok);
    assert.equal(ok?.email, "a@b.com");
    assert.equal(ok?.role, "admin");
    assert.equal(verifyToken(tok.slice(0, -1) + (tok.endsWith("a") ? "b" : "a")), null);
    assert.equal(verifyToken("malformed"), null);
  });

  it("allows one-time first-run admin setup then locks itself and enforces RBAC", () => {
    assert.equal(getAuthStatus().setup_available, true);
    const setup = setupInitialAdmin({
      name: "Owner",
      email: "owner@example.com",
      password: "OwnerPassword!9",
    });
    assert.equal(setup.user.role, "admin");
    assert.equal(getAuthStatus().setup_available, false);
    assert.equal(getAuthStatus().auth_mode, "enforced");

    assert.throws(() =>
      setupInitialAdmin({ name: "Hijack", email: "bad@example.com", password: "Password123!" })
    );

    const login = loginWithCredentials({ email: "owner@example.com", password: "OwnerPassword!9" });
    assert.ok(login?.token);
    assert.equal(loginWithCredentials({ email: "owner@example.com", password: "nope" }), null);

    const reviewer = createUser({
      org_id: setup.user.org_id,
      name: "Rev",
      email: "rev@example.com",
      role: "finance_reviewer",
      password: "ReviewerPassword!9",
    });
    assert.equal(reviewer.role, "finance_reviewer");

    // Cannot deactivate last admin
    assert.throws(() => deactivateUser(setup.user.id, setup.user.org_id));
    assert.equal(deactivateUser(reviewer.id, setup.user.org_id), true);
  });
});

describe("Coverage, Expense Editing, Periods, Backup & Excel", () => {
  it("computes multi-receipt missing, partial, covered, and overpaid states", () => {
    const now = new Date().toISOString();
    const baseExp: Expense = {
      id: "exp-1",
      project_id: null,
      department_id: null,
      description: "Travel bundle",
      amount: makeMoney("100.00"),
      tax_amount: null,
      expense_date: "2026-12-10",
      merchant_hint: null,
      transaction_ref: null,
      category: "Travel",
      status: "open",
      approval_status: ApprovalStatus.PENDING,
      reimbursement_status: "none",
      is_recurring: false,
      created_at: now,
    };
    const rA = normalizeReceipt("a.txt", CaptureChannel.MOBILE_PHOTO, "Uber\n2026-12-10\nTOTAL $40.00");
    const rB = normalizeReceipt("b.txt", CaptureChannel.PAPER_SCAN, "Uber\n2026-12-10\nTOTAL $60.00");
    const rC = normalizeReceipt("c.txt", CaptureChannel.PDF_UPLOAD, "Uber\n2026-12-10\nTOTAL $20.00");
    rA.matched_expense_id = "exp-1"; rA.status = ReceiptStatus.PARTIAL;
    rB.matched_expense_id = "exp-1"; rB.status = ReceiptStatus.PARTIAL;
    rC.matched_expense_id = "exp-1"; rC.status = ReceiptStatus.PARTIAL;

    assert.equal(computeExpenseCoverage([baseExp], [])["exp-1"].coverage_state, "missing");
    assert.equal(computeExpenseCoverage([baseExp], [rA])["exp-1"].coverage_state, "partial");
    assert.equal(computeExpenseCoverage([baseExp], [rA, rB])["exp-1"].coverage_state, "covered");
    assert.equal(computeExpenseCoverage([baseExp], [rA, rB, rC])["exp-1"].coverage_state, "overpaid");
  });

  it("supports expense edits, period locking (409), backup/restore, and native .xlsx workbook", async () => {
    const state = runDemo();
    const targetExp = state.expenses[0];
    const updated = updateExpense(targetExp.id, {
      approval_status: ApprovalStatus.APPROVED,
      reimbursement_status: "reimbursed",
      is_recurring: true,
    });
    assert.equal(updated?.expense.approval_status, ApprovalStatus.APPROVED);
    assert.equal(updated?.expense.reimbursement_status, "reimbursed");
    assert.equal(updated?.expense.is_recurring, true);

    const period = targetExp.expense_date.slice(0, 7);
    setFinancialPeriodStatus(period, "closed", "Test Admin");
    assert.throws(
      () => updateExpense(targetExp.id, { description: "Should fail" }),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 409
    );
    assert.throws(
      () => deleteExpense(targetExp.id),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 409
    );
    setFinancialPeriodStatus(period, "open", "Test Admin");

    const backup = exportBackupSnapshot(updated!.state);
    assert.equal(backup.schema_version, 2);
    assert.throws(() => restoreBackupSnapshot({ schema_version: 1 }));
    const restored = restoreBackupSnapshot(backup, "Test Admin");
    assert.equal(restored.receipts.length, 9);

    const buf = await generateWorkbookBuffer(restored);
    // Valid zip/xlsx magic bytes PK\x03\x04
    assert.equal(buf[0], 0x50);
    assert.equal(buf[1], 0x4b);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
    const sheetNames = wb.worksheets.map((ws) => ws.name);
    assert.deepEqual(sheetNames, [
      "Summary",
      "Audit Ledger",
      "Expenses",
      "Tax Summary",
      "Exceptions",
      "Budgets",
      "Audit Logs",
    ]);

    // Native PDF export check (%PDF- magic header)
    const pdfBuf = await generateExecutivePdfBuffer(restored);
    assert.equal(pdfBuf.subarray(0, 5).toString("ascii"), "%PDF-");
    assert.ok(pdfBuf.length > 1500, `PDF should contain rendered content (got ${pdfBuf.length} bytes)`);

    // Leave clean demo state
    runDemo();
  });

  it("applies configurable amountTolerance in match scoring", () => {
    const now = new Date().toISOString();
    const rec = normalizeReceipt("lunch.txt", CaptureChannel.MOBILE_PHOTO, "Olive Garden\n2026-12-10\nTOTAL $51.50");
    const exp: Expense = {
      id: "exp-tol",
      project_id: null,
      department_id: null,
      description: "Team lunch",
      amount: makeMoney("50.00"),
      tax_amount: null,
      expense_date: "2026-12-10",
      merchant_hint: "Olive Garden",
      transaction_ref: null,
      category: "Meals",
      status: "open",
      approval_status: ApprovalStatus.PENDING,
      reimbursement_status: "none",
      is_recurring: false,
      created_at: now,
    };
    const [, , tight] = computeMatchScore(rec, exp, undefined, undefined, 0.05);
    const [, , wide] = computeMatchScore(rec, exp, undefined, undefined, 2.00);
    assert.ok(tight.amount < 1.0, `Expected tight tolerance < 1.0, got ${tight.amount}`);
    assert.equal(wide.amount, 1.0);
  });

  it("filters ledger exports cleanly by project_id and date range without mutating live state", () => {
    const state = runDemo();
    const totalExp = state.expenses.length;
    const firstProj = state.projects[0].id;
    const byProj = filterLedgerState(state, { project_id: firstProj });
    assert.ok(byProj.expenses.length > 0 && byProj.expenses.length < totalExp);
    assert.ok(byProj.expenses.every((e) => e.project_id === firstProj));
    assert.ok(byProj.receipts.every((r) => r.matched_project_id === firstProj));

    const futureOnly = filterLedgerState(state, { from: "2099-01-01" });
    assert.equal(futureOnly.expenses.length, 0);
    assert.equal(futureOnly.receipts.length, 0);
    // Original state unaffected
    assert.equal(state.expenses.length, totalExp);
  });
});
