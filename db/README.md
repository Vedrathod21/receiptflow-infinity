# Database Schema & Migrations — ReceiptFlow Infinity

This directory contains the production relational **PostgreSQL** schema (`migrations/001_initial_schema.sql`) mirroring the live ReceiptFlow Infinity domain model (`src/models.ts`).

## Runtime Status (Honest Disclosure)

- The **current running server** persists data atomically to JSON files under `demo/infinity_state.json` and `demo/infinity_users.json` so the app runs cleanly with zero external database setup.
- When moving to multi-node production or **Cloud SQL (PostgreSQL)**, start the optional `postgres` profile in `docker-compose.yml` or provision Cloud SQL, set `DATABASE_URL`, and apply the migration below.

## Applying the Migration

```bash
psql "$DATABASE_URL" -f db/migrations/001_initial_schema.sql
```

## Key Design Decisions

- **Multi-Tenant Isolation**: Every domain table includes `org_id REFERENCES organizations(id)`.
- **Decimal-Safe Monetary Columns**: All amounts use `NUMERIC(14, 2)` rather than binary floats.
- **Immutable Audit Trail**: `receipt_versions`, `approvals`, and `audit_logs` are append-only.
- **Governance & Secret Hygiene**: `financial_periods` enforce `YYYY-MM` period locking; `integrations` stores `secret_ref` pointers rather than raw OAuth tokens or API keys.
