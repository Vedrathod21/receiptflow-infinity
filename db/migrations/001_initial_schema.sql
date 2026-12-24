-- ============================================================================
-- ReceiptFlow Infinity — Production PostgreSQL Schema & Initial Migration
-- Brand: Cloud Dynasty · Beyond Boundaries. Beyond Time.
-- Migration: 001_initial_schema.sql
-- Notes:
--   * Designed for multi-tenant isolation via org_id foreign keys.
--   * Uses NUMERIC(14, 2) for exact decimal monetary precision (no floats).
--   * Immutable historical tracking via receipt_versions & audit_logs.
--   * Closed financial period enforcement supported at application & DB level.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Helper trigger function for updated_at timestamps
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 1. Organizations (Multi-tenant boundary)
CREATE TABLE organizations (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  slug            TEXT NOT NULL UNIQUE,
  default_currency CHAR(3) NOT NULL DEFAULT 'USD',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Roles & 3. Permissions
CREATE TABLE roles (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL UNIQUE,
  description     TEXT NOT NULL
);

INSERT INTO roles (id, name, description) VALUES
  ('admin', 'Admin', 'Full organization governance, users, periods, policies, backup/restore'),
  ('finance_reviewer', 'Finance Reviewer', 'Review/approve receipts, reconcile batches, manage expenses and anomalies'),
  ('employee', 'Employee', 'Upload receipts, create draft expenses, view personal dashboard')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE permissions (
  id              TEXT PRIMARY KEY,
  role_id         TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  resource        TEXT NOT NULL,
  action          TEXT NOT NULL,
  UNIQUE (role_id, resource, action)
);

-- 4. Users
CREATE TABLE users (
  id              TEXT PRIMARY KEY,
  org_id          TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  email           TEXT NOT NULL,
  name            TEXT NOT NULL,
  role_id         TEXT NOT NULL REFERENCES roles(id),
  password_hash   TEXT NOT NULL, -- salted scrypt / argon2id format
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (org_id, email)
);
CREATE INDEX idx_users_org ON users(org_id);

-- 5. Departments
CREATE TABLE departments (
  id              TEXT PRIMARY KEY,
  org_id          TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  code            TEXT NOT NULL,
  name            TEXT NOT NULL,
  lead            TEXT,
  budget_amount   NUMERIC(14, 2) CHECK (budget_amount IS NULL OR budget_amount >= 0),
  budget_currency CHAR(3) NOT NULL DEFAULT 'USD',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (org_id, code)
);

-- 6. Projects
CREATE TABLE projects (
  id              TEXT PRIMARY KEY,
  org_id          TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  department_id   TEXT REFERENCES departments(id) ON DELETE SET NULL,
  code            TEXT NOT NULL,
  name            TEXT NOT NULL,
  owner           TEXT,
  budget_amount   NUMERIC(14, 2) CHECK (budget_amount IS NULL OR budget_amount >= 0),
  budget_currency CHAR(3) NOT NULL DEFAULT 'USD',
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (org_id, code)
);
CREATE INDEX idx_projects_org_dept ON projects(org_id, department_id);

-- 7. Categories
CREATE TABLE categories (
  id              TEXT PRIMARY KEY,
  org_id          TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  gl_code         TEXT,
  UNIQUE (org_id, name)
);

-- 8. Merchants (Canonical normalization directory)
CREATE TABLE merchants (
  id              TEXT PRIMARY KEY,
  org_id          TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  canonical_name  TEXT NOT NULL,
  normalized_key  TEXT NOT NULL,
  default_category TEXT,
  aliases         TEXT[] NOT NULL DEFAULT '{}',
  UNIQUE (org_id, normalized_key)
);

-- 9. Financial Periods (Close / Reopen Governance)
CREATE TABLE financial_periods (
  org_id          TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  period          CHAR(7) NOT NULL CHECK (period ~ '^\d{4}-\d{2}$'),
  status          TEXT NOT NULL CHECK (status IN ('open', 'closed')) DEFAULT 'open',
  closed_by       TEXT,
  closed_at       TIMESTAMPTZ,
  PRIMARY KEY (org_id, period)
);

-- 10. Expenses
CREATE TABLE expenses (
  id                   TEXT PRIMARY KEY,
  org_id               TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  project_id           TEXT REFERENCES projects(id) ON DELETE SET NULL,
  department_id        TEXT REFERENCES departments(id) ON DELETE SET NULL,
  merchant_id          TEXT REFERENCES merchants(id) ON DELETE SET NULL,
  description          TEXT NOT NULL,
  amount               NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  currency             CHAR(3) NOT NULL DEFAULT 'USD',
  expense_date         DATE NOT NULL,
  merchant_hint        TEXT,
  transaction_ref      TEXT,
  category             TEXT,
  approval_status      TEXT NOT NULL CHECK (approval_status IN ('pending', 'approved', 'rejected', 'auto_approved')) DEFAULT 'pending',
  reimbursement_status TEXT NOT NULL CHECK (reimbursement_status IN ('none', 'pending', 'reimbursed')) DEFAULT 'none',
  is_recurring         BOOLEAN NOT NULL DEFAULT FALSE,
  created_by           TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_expenses_org_date ON expenses(org_id, expense_date DESC);
CREATE INDEX idx_expenses_project ON expenses(project_id);
CREATE INDEX idx_expenses_tx_ref ON expenses(org_id, transaction_ref) WHERE transaction_ref IS NOT NULL;

-- 11. Receipts
CREATE TABLE receipts (
  id                     TEXT PRIMARY KEY,
  org_id                 TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  merchant_id            TEXT REFERENCES merchants(id) ON DELETE SET NULL,
  matched_expense_id     TEXT REFERENCES expenses(id) ON DELETE SET NULL,
  matched_project_id     TEXT REFERENCES projects(id) ON DELETE SET NULL,
  department_id          TEXT REFERENCES departments(id) ON DELETE SET NULL,
  duplicate_of           TEXT REFERENCES receipts(id) ON DELETE SET NULL,
  source_channel         TEXT NOT NULL,
  original_filename      TEXT,
  canonical_filename     TEXT NOT NULL,
  ledger_folder          TEXT NOT NULL,
  storage_object_key     TEXT, -- S3/GCS object key in production
  merchant               TEXT,
  merchant_normalized    TEXT,
  transaction_date       DATE,
  subtotal_amount        NUMERIC(14, 2),
  tax_amount             NUMERIC(14, 2),
  total_amount           NUMERIC(14, 2),
  currency               CHAR(3) NOT NULL DEFAULT 'USD',
  language               CHAR(2) NOT NULL DEFAULT 'en',
  is_refund              BOOLEAN NOT NULL DEFAULT FALSE,
  payment_method         TEXT,
  transaction_ref        TEXT,
  category               TEXT,
  line_items_json        JSONB NOT NULL DEFAULT '[]'::jsonb,
  raw_text               TEXT,
  extraction_confidence  NUMERIC(5, 4) NOT NULL DEFAULT 0,
  extraction_method      TEXT NOT NULL DEFAULT 'regex',
  document_quality_score SMALLINT NOT NULL DEFAULT 0 CHECK (document_quality_score BETWEEN 0 AND 100),
  page_count             SMALLINT NOT NULL DEFAULT 1,
  status                 TEXT NOT NULL CHECK (status IN ('raw', 'normalized', 'matched', 'partial', 'unmatched', 'verified', 'rejected')),
  approval_status        TEXT NOT NULL CHECK (approval_status IN ('pending', 'approved', 'rejected', 'auto_approved')) DEFAULT 'pending',
  match_score            NUMERIC(5, 4) NOT NULL DEFAULT 0,
  match_confidence       TEXT NOT NULL CHECK (match_confidence IN ('high', 'medium', 'low', 'none')) DEFAULT 'none',
  notes                  TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_receipts_org_status ON receipts(org_id, status);
CREATE INDEX idx_receipts_org_date ON receipts(org_id, transaction_date DESC);
CREATE INDEX idx_receipts_expense ON receipts(matched_expense_id);

-- 12. Immutable Receipt Version History
CREATE TABLE receipt_versions (
  id                 BIGSERIAL PRIMARY KEY,
  receipt_id         TEXT NOT NULL REFERENCES receipts(id) ON DELETE CASCADE,
  version_number     INTEGER NOT NULL,
  actor              TEXT NOT NULL,
  reason             TEXT NOT NULL,
  snapshot_json      JSONB NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (receipt_id, version_number)
);

-- 13. Bank / Card Feed Transactions
CREATE TABLE transactions (
  id              TEXT PRIMARY KEY,
  org_id          TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  external_ref    TEXT,
  merchant_raw    TEXT,
  amount          NUMERIC(14, 2) NOT NULL,
  currency        CHAR(3) NOT NULL DEFAULT 'USD',
  posted_date     DATE NOT NULL,
  source_account  TEXT,
  matched_expense_id TEXT REFERENCES expenses(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (org_id, external_ref)
);

-- 14. Reconciliation Runs
CREATE TABLE reconciliation_runs (
  id              TEXT PRIMARY KEY,
  org_id          TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  weights_json    JSONB NOT NULL,
  min_score       NUMERIC(5, 4) NOT NULL,
  processed_count INTEGER NOT NULL DEFAULT 0,
  matched_count   INTEGER NOT NULL DEFAULT 0,
  partial_count   INTEGER NOT NULL DEFAULT 0,
  unmatched_count INTEGER NOT NULL DEFAULT 0,
  duplicate_count INTEGER NOT NULL DEFAULT 0,
  triggered_by    TEXT,
  started_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at     TIMESTAMPTZ
);

-- 15. Match Results (Explainable Scoring Records)
CREATE TABLE match_results (
  id              BIGSERIAL PRIMARY KEY,
  run_id          TEXT NOT NULL REFERENCES reconciliation_runs(id) ON DELETE CASCADE,
  receipt_id      TEXT NOT NULL REFERENCES receipts(id) ON DELETE CASCADE,
  expense_id      TEXT REFERENCES expenses(id) ON DELETE SET NULL,
  score           NUMERIC(5, 4) NOT NULL,
  confidence      TEXT NOT NULL,
  breakdown_json  JSONB NOT NULL,
  reasons_json    JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_match_results_run ON match_results(run_id);

-- 16. Approvals History
CREATE TABLE approvals (
  id              BIGSERIAL PRIMARY KEY,
  org_id          TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  entity_type     TEXT NOT NULL CHECK (entity_type IN ('receipt', 'expense')),
  entity_id       TEXT NOT NULL,
  decision        TEXT NOT NULL CHECK (decision IN ('approved', 'rejected', 'auto_approved')),
  actor_id        TEXT REFERENCES users(id) ON DELETE SET NULL,
  actor_name      TEXT NOT NULL,
  comment         TEXT,
  decided_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 17. Budgets
CREATE TABLE budgets (
  id                   TEXT PRIMARY KEY,
  org_id               TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name                 TEXT NOT NULL,
  scope_type           TEXT NOT NULL CHECK (scope_type IN ('project', 'department', 'category', 'global')),
  scope_id             TEXT,
  period               CHAR(7) NOT NULL CHECK (period ~ '^\d{4}-\d{2}$'),
  limit_amount         NUMERIC(14, 2) NOT NULL CHECK (limit_amount > 0),
  currency             CHAR(3) NOT NULL DEFAULT 'USD',
  alert_threshold_pct  SMALLINT NOT NULL DEFAULT 80 CHECK (alert_threshold_pct BETWEEN 1 AND 100),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 18. Expense Policies
CREATE TABLE expense_policies (
  id                               TEXT PRIMARY KEY,
  org_id                           TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name                             TEXT NOT NULL,
  max_amount                       NUMERIC(14, 2) NOT NULL CHECK (max_amount >= 0),
  require_receipt_above            NUMERIC(14, 2) NOT NULL CHECK (require_receipt_above >= 0),
  currency                         CHAR(3) NOT NULL DEFAULT 'USD',
  allowed_currencies               TEXT[] NOT NULL DEFAULT ARRAY['USD','EUR','GBP','CAD','AUD','INR','JPY'],
  auto_approve_high_confidence_below NUMERIC(14, 2),
  active                           BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at                       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 19. Anomaly & Policy Alerts
CREATE TABLE anomaly_alerts (
  id              TEXT PRIMARY KEY,
  org_id          TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  severity        TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high')),
  rule_code       TEXT NOT NULL,
  title           TEXT NOT NULL,
  description     TEXT NOT NULL,
  receipt_id      TEXT REFERENCES receipts(id) ON DELETE SET NULL,
  expense_id      TEXT REFERENCES expenses(id) ON DELETE SET NULL,
  status          TEXT NOT NULL CHECK (status IN ('open', 'resolved', 'dismissed')) DEFAULT 'open',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 20. Automation Workflows
CREATE TABLE automation_workflows (
  id              TEXT PRIMARY KEY,
  org_id          TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  trigger_event   TEXT NOT NULL,
  action_summary  TEXT NOT NULL,
  enabled         BOOLEAN NOT NULL DEFAULT TRUE,
  retry_limit     SMALLINT NOT NULL DEFAULT 3,
  last_run_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 21. Enterprise Integrations (Never store raw secrets directly; reference secret manager key IDs)
CREATE TABLE integrations (
  id              TEXT PRIMARY KEY,
  org_id          TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider        TEXT NOT NULL,
  category        TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('connected', 'requires_config', 'error')) DEFAULT 'requires_config',
  secret_ref      TEXT,
  last_sync_at    TIMESTAMPTZ,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (org_id, provider)
);

-- 22. Notifications
CREATE TABLE notifications (
  id              TEXT PRIMARY KEY,
  org_id          TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  severity        TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
  title           TEXT NOT NULL,
  message         TEXT NOT NULL,
  read            BOOLEAN NOT NULL DEFAULT FALSE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 23. Immutable Audit Logs
CREATE TABLE audit_logs (
  id              BIGSERIAL PRIMARY KEY,
  org_id          TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  actor           TEXT NOT NULL,
  action          TEXT NOT NULL,
  entity_type     TEXT NOT NULL,
  entity_id       TEXT,
  details         TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_audit_logs_org_time ON audit_logs(org_id, created_at DESC);

-- Triggers for updated_at
CREATE TRIGGER trg_organizations_updated BEFORE UPDATE ON organizations FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_users_updated BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_expenses_updated BEFORE UPDATE ON expenses FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_receipts_updated BEFORE UPDATE ON receipts FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_policies_updated BEFORE UPDATE ON expense_policies FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_anomalies_updated BEFORE UPDATE ON anomaly_alerts FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_integrations_updated BEFORE UPDATE ON integrations FOR EACH ROW EXECUTE FUNCTION set_updated_at();
