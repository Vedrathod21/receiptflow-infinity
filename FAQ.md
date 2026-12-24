# Frequently Asked Questions (FAQ)

## General Questions

### What is ReceiptFlow Infinity?
**ReceiptFlow Infinity** (by **Cloud Dynasty**) is a cross-channel receipt normalization, automated reconciliation, anomaly review, budget tracking, and financial reporting platform built with Node.js 22, Express, and TypeScript.

### Why was this project created?
Teams, freelancers, and developers still waste hours manually renaming, sorting, and matching mixed-format receipts (scans, photos, PDFs, email receipts) to expense records. ReceiptFlow Infinity automates normalization, provides explainable multi-factor matching, flags review items transparently, and produces audit-ready reports.

### Who can use this project?
- Small businesses and finance reviewers managing receipts, budgets, and month-end closes.
- Independent professionals and traveling workers organizing multi-currency receipts.
- Developers and learners studying TypeScript REST APIs, document parsing, reconciliation engines, RBAC security, and financial reporting.

---

## Installation Questions

### How do I install this project?
```bash
git clone https://github.com/Vedrathod21/receiptflow-infinity.git
cd receiptflow-infinity
npm install
cp .env.example .env   # Optional
npm run dev
```
Then open `http://localhost:3000`.

### What are the requirements?
- **Node.js 22+** (or compatible modern Node LTS with ESM support)
- **npm** (or **bun**)
- Optional: `GEMINI_API_KEY` for AI extraction/assistant, `SLACK_WEBHOOK_URL` for Slack/Teams webhook alerts, `ADMIN_PASSCODE` to enforce passcode-protected admin access, and **Docker** if deploying via containers.

---

## Technical Questions

### Which technologies are used?
- **Backend:** Node.js 22, TypeScript 5.7, Express 4, `tsx`
- **Parsing & Exports:** `unpdf`, `exceljs` (write-only `.xlsx`), `pdf-lib` (binary `.pdf`), `docx`
- **AI (Optional):** `@google/genai` (server-side only)
- **Frontend:** HTML5, CSS3 (Cloud Dynasty design system, Dark & Light Realm themes), Vanilla ES Modules (`public/app.js`)
- **Database Blueprint:** Atomic JSON persistence for local runtime + 23-table PostgreSQL schema (`db/migrations/001_initial_schema.sql`)
- **Testing:** Node.js built-in test runner (`npm test` → 20 passing tests)

### Can I modify the source code?
Yes, you can modify the code locally for learning, testing, and custom workflows. Please ensure you review repository licensing terms before public redistribution (no formal `LICENSE` file is currently included).

### Does it support APIs?
Yes. The server exposes **45 REST API endpoints** (documented live at `GET /api/docs`), covering auth/RBAC, receipt ingestion, reconciliation with configurable weights & amount tolerance, expenses, periods, budgets, policies, anomalies, automations, Slack/Teams webhook tests, AI extraction/assistant, backup/restore, and filtered `.xlsx` / `.pdf` / CSV / JSON exports.

---

## Contribution Questions

### How can I contribute?
Fork the repository, create a feature branch, make your changes, verify with `npm run lint` and `npm test`, and submit a Pull Request. Full instructions are in [CONTRIBUTING.md](CONTRIBUTING.md).

### How can I report bugs?
Open a GitHub Issue using [.github/ISSUE_TEMPLATE/bug_report.md](.github/ISSUE_TEMPLATE/bug_report.md) with clear reproduction steps, expected vs. actual behavior, environment details, and error logs.

---

## Support

- Read [README.md](README.md) for quick-start commands and architecture details.
- Check [docs/ARCHITECTURE_AUDIT.md](docs/ARCHITECTURE_AUDIT.md) for the live feature-gap matrix and roadmap.
- Connect with the author via [AUTHOR/ABOUT.md](AUTHOR/ABOUT.md) or open a GitHub Issue.
