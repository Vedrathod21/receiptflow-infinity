# 🚀 ReceiptFlow Infinity

**Cloud Dynasty** · *Beyond Boundaries. Beyond Time.*  
*Built on Vision · United by Purpose · Defined by Infinity*

---

## 📌 What is this project?

**ReceiptFlow Infinity** (evolved from *ReceiptFlow Reconcile*) is an enterprise-ready, cross-channel receipt normalization, automated reconciliation, and financial intelligence platform built with **Node.js 22**, **Express**, and **TypeScript**. It helps developers, finance reviewers, small businesses, and traveling teams turn messy receipts across PDFs, scans, photos, and email attachments into structured, audit-ready ledger records with explainable matching and anomaly review.

---

## 🎯 Problem Statement

Many users, teams, and developers face recurring financial-operations challenges such as:

- Receipts scattered across **mixed capture formats** (paper scans, mobile photos, multi-page PDFs, email receipts, and text exports).
- Manual foldering, inconsistent filenames, and repetitive spreadsheet entry just to survive month-end audits.
- Fragile exact-match tools that break on merchant aliases, tax/subtotal differences, rounding variances, refunds, or multi-currency invoices.
- Lack of explainable match scoring, duplicate/split-transaction review flags, and closed-period governance.
- Tools that rely on opaque "auto-approve everything" logic or simulate integrations that are not actually connected.

---

## ✨ Features

- **Cross-Channel Normalization & Canonical Audit Naming** — Extracts merchant, dates (US/ISO/DMY/named months), subtotal, tax/VAT/TVA/GST, total, currency (`USD`, `EUR`, `GBP`, `CAD`, `AUD`, `INR`, `JPY`), payment method, invoice/confirmation ref, language (`en`, `fr`, `de`, `es`), refund flags, quality score, and line items (`unpdf` for multi-page PDFs). Generates deterministic audit paths (`ledger/{YYYY}/{MM}/{PROJECT}/...`).
- **Multi-Factor Reconciliation Engine** — Configurable signal weights (`amount`, `date`, `merchant`, `project`) and configurable **amount tolerance** (`$0.00–$5.00`), fuzzy merchant matching & aliases, transaction-reference bonus, currency mismatch penalty, multi-receipt coverage (`missing`, `partial`, `covered`, `overpaid`), and refund safety guards (uncertain matches always route to human review).
- **11-Rule Explainable Anomaly & Policy Detection** — Flags duplicate receipts, duplicate expenses, subtotal+tax math variances, refunds/credit memos, statistical outliers, unexpected currencies, policy limit violations, missing receipts, possible split transactions, repeated merchant spikes, and budget threshold breaches as neutral review prompts.
- **Financial Intelligence & Period Governance** — Projects, departments, budgets, configurable expense policies, inline expense editing (approval, reimbursement, recurring flags), automation workflows, version history per receipt, immutable audit logs, notifications, and `YYYY-MM` period close/reopen locking (`HTTP 409 Conflict`).
- **Optional Server-Side Gemini AI** — When `GEMINI_API_KEY` is configured, activates multimodal receipt/invoice extraction (`POST /api/ai/extract`) and the grounded Financial Assistant (`POST /api/ai/ask`) via `@google/genai`. Returns honest `HTTP 503` when unset.
- **Report & Export Center (Date-Range & Project Filterable)** — Downloads a styled 7-sheet **Excel workbook (`.xlsx`)**, branded multi-page binary **PDF Executive Reconciliation Statement (`.pdf`)**, printable HTML report, audit/tax/exceptions CSVs, JSON reconciliation report, canonical naming manifest, and validated backup/restore JSON snapshots — all filterable by `?from=YYYY-MM-DD&to=YYYY-MM-DD&project_id=...`.
- **Workspace Security & RBAC** — One-time first-run Admin setup (plus optional `ADMIN_PASSCODE` override), salted `scrypt` password hashing, in-memory HMAC-SHA256 bearer sessions, and org-scoped roles (`admin`, `finance_reviewer`, `employee`).
- **Real Slack/Teams Webhook Test** — Strict HTTPS host-allowlisted alert test (`POST /api/integrations/test-slack`); honestly reports `HTTP 503` when `SLACK_WEBHOOK_URL` is unset.
- **Cloud Dynasty Architecture UI** — 8-view workspace styled with Infinite Black (`#030509`), Midnight Navy glass (`#080F1D`), Dynasty Gold (`#C8A96B`), Cosmic Blue (`#315D91`), Nebula Violet (`#6550A0`), Cloud Silver (`#D9E0E8`), Eternal Ivory (`#F4F3EF`) **Light Realm** mode, `Ctrl/Cmd+K` command palette, celestial scroll progress bar, and full reduced-motion support.
- **PostgreSQL Schema & Docker Ready** — Includes `db/migrations/001_initial_schema.sql` (23 normalized multi-tenant tables using `NUMERIC(14,2)`), `Dockerfile`, `.dockerignore`, and `docker-compose.yml` (with an optional `postgres` profile).

---

## 🛠️ Tech Stack

- **Runtime & Backend:** Node.js 22 (ESM), TypeScript 5.7, Express 4, `tsx`
- **Document & Report Engines:** `unpdf` (PDF text extraction), `exceljs` (write-only styled `.xlsx`), `pdf-lib` (binary `.pdf`), `docx` (master report `.docx`)
- **AI Integration (Optional):** `@google/genai` (server-side only, `GEMINI_API_KEY`)
- **Frontend:** Semantic HTML5, CSS3 (Cloud Dynasty design tokens, dual Dark/Light theme), Vanilla ES Modules (`public/app.js`), inline geometric SVG charts
- **Persistence:** Atomic JSON files (`demo/infinity_state.json`, `demo/infinity_users.json`) for zero-config local runs + PostgreSQL production migration schema (`db/migrations/001_initial_schema.sql`)
- **Testing & Deployment:** Node.js built-in test runner (`tsx --test`), Docker & Docker Compose

---

## 📥 Installation

```bash
# 1. Clone the repository
git clone https://github.com/Vedrathod21/receiptflow-infinity.git
cd receiptflow-infinity

# 2. Install dependencies
npm install

# 3. Configure environment variables (optional)
cp .env.example .env

# 4. Start the development server (http://0.0.0.0:3000)
npm run dev
```

### Environment Variables (`.env`)

| Variable | Required | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | Optional | Enables server-side Gemini multimodal extraction & Financial Assistant |
| `ADMIN_PASSCODE` | Optional | Server-side Admin passcode enforcing login & overriding first-run setup |
| `SLACK_WEBHOOK_URL` | Optional | HTTPS Slack/Teams webhook for `POST /api/integrations/test-slack` |
| `DATABASE_URL` | Future | Placeholder for PostgreSQL / Cloud SQL migration |
| `PORT` | Optional | HTTP port (default `3000`) |

---

## 🚀 How to Use

1. Open `http://localhost:3000` in your browser.
2. Explore the pre-seeded **Dashboard**, **Ledger Queue**, **Expenses & Budgets**, **Anomalies**, and **Reports & Audit** views (synthetic evaluation data).
3. Use **Batch Intake** to upload receipts (`.pdf`, `.txt`, `.csv`, `.eml`, `.jpg`, `.png`, `.webp`, `.heic`) and inspect extracted fields inside the review drawer.
4. Tune **Minimum Score**, **Amount Tolerance**, and signal weights under **Reports & Audit**, then re-run reconciliation.
5. Filter exports by **From / To / Project** and download `.xlsx`, `.pdf`, CSV, JSON, or a full backup snapshot.
6. Click **Access** in the top bar to claim your Admin account and manage `admin`, `finance_reviewer`, and `employee` users before sharing or deploying.

### CLI Commands

```bash
npm run dev                           # Start server with tsx
npm run build                         # Type-check with tsc --noEmit
npm run lint                          # Run TypeScript lint check
npm test                              # Run all automated tests (20/20)
npm start                             # Start production server
npx tsx docs/build_infinity_docs.ts   # Regenerate DOCX + PDF master reports
```

---

## 🏗️ Project Architecture

The project follows a modular four-layer architecture (version **v2.3.0**, **45** REST endpoints documented at `GET /api/docs`):

- **Input Layer:** `public/index.html`, `public/app.js`, and upload/intake APIs (`POST /api/ingest`, `POST /api/ai/extract`, `POST /api/expenses`) accepting multi-channel documents with strict extension allowlists, batch limits (`25`), and rate limiting.
- **Processing Layer:** `src/normalizer.ts` (`unpdf` extraction, multilingual regex parsing, refund/ref detection, document quality scoring, canonical audit naming) and optional server-side `src/ai.ts`.
- **Logic Layer:** `src/matcher.ts` (configurable weights & amount tolerance, fuzzy matching, duplicate detection), `src/anomalies.ts` (11 explainable rules), `src/analytics.ts` (KPIs, trends, budgets), `src/auth.ts` (`scrypt`, HMAC-SHA256 bearer sessions, RBAC), and `src/engine.ts` (state orchestration, period locks, multi-receipt coverage, export filtering, backup/restore).
- **Output Layer:** `src/excel.ts` (7-sheet `.xlsx`), `src/pdf.ts` (multi-page binary `.pdf`), CSV/JSON/manifest/HTML exporters, real HTTPS allowlisted Slack/Teams alerts, REST API responses, and the Cloud Dynasty dual-theme dashboard.

```text
receiptflow-infinity/
├── server.ts
├── src/                # models, auth, normalizer, matcher, anomalies, analytics, ai, excel, pdf, engine
├── public/             # index.html, app.js (Cloud Dynasty UI)
├── db/                 # migrations/001_initial_schema.sql, README.md
├── docs/               # ARCHITECTURE_AUDIT.md, build_infinity_docs.ts, generated DOCX + PDF
├── tests/              # engine.test.ts, next_phase.test.ts (20 automated tests)
├── .github/            # ISSUE_TEMPLATE/bug_report.md
├── AUTHOR/             # ABOUT.md
├── Dockerfile / .dockerignore / docker-compose.yml
├── FAQ.md / CONTRIBUTING.md / README.md
└── .env.example / package.json / tsconfig.json
```

---

## 💡 Why use this project?

- **Audit-First & Explainable:** Every match score displays its exact signal breakdown and human-readable reasons; uncertain matches and refunds never auto-approve.
- **Zero Lock-In / Zero Fake Integrations:** Runs locally out of the box with zero mandatory external services, and returns honest `HTTP 503` / `requires_config` statuses when AI keys, webhooks, or OAuth connectors are unset.
- **Security & Data Integrity Built In:** Salted `scrypt` password hashing, in-memory bearer tokens, HTTP `409` period locking, CSV/Excel formula neutralization, WinAnsi-safe PDF rendering, and HTML-escaped print reports.
- **Commercial-Grade Path to Scale:** Ready-to-apply 23-table PostgreSQL schema and Docker Compose configuration provide a clean migration path from local evaluation to multi-node deployment.

---

## ❓ Frequently Asked Questions (FAQ)

**What is this project?**  
ReceiptFlow Infinity is an intelligent receipt normalization, reconciliation, anomaly review, and financial reporting platform under the Cloud Dynasty brand.

**Is this project free?**  
The source repository is freely available to explore, run locally, and learn from. Optional external APIs (such as Gemini AI, hosted PostgreSQL, or third-party OAuth services) depend on your own provider accounts and quotas.

**How can I install it?**  
Clone the repo, run `npm install`, optionally copy `.env.example` to `.env`, and run `npm run dev` to launch at `http://localhost:3000`.

**Can developers contribute?**  
Yes! Please follow the fork → branch → test → PR workflow described in [CONTRIBUTING.md](CONTRIBUTING.md).

**Is it suitable for beginners?**  
Yes — it uses clean TypeScript modules, zero complex build bundlers, pre-seeded demo data, and straightforward `npm test` verification. See [FAQ.md](FAQ.md) for more answers.

---

## 🤝 Contributing

Contributions, bug fixes, tests, and documentation improvements are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a Pull Request.

---

## 🐛 Issues and Feedback

Found a bug or have an idea? Open an issue using the [Bug Report Template](.github/ISSUE_TEMPLATE/bug_report.md) on GitHub Issues with reproduction steps and logs.

---

## 📄 License

No formal `LICENSE` file is currently committed in this repository. Please check with the repository owner or add an explicit license (for example, MIT or Apache-2.0) before public commercial redistribution.

---

## ⭐ Support

If ReceiptFlow Infinity helps you or inspires your work, consider starring the repository on GitHub and sharing feedback!

- **Author Profile:** [AUTHOR/ABOUT.md](AUTHOR/ABOUT.md)
- **Keywords:** `receiptflow-infinity` · `cloud-dynasty` · `receipt-reconciliation` · `financial-intelligence` · `expense-management` · `anomaly-detection` · `ocr-normalization` · `document-intelligence` · `typescript` · `nodejs` · `express` · `excel-export` · `pdf-generation` · `postgresql-schema` · `rbac-auth` · `audit-trail` · `fintech-saas` · `gemini-ai` · `open-source`
