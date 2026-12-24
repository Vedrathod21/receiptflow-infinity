# Contributing Guidelines

Thank you for your interest in contributing to **ReceiptFlow Infinity**!

## How to Contribute

1. Fork the repository.
2. Clone your fork (`git clone https://github.com/<your-username>/receiptflow-infinity.git`).
3. Create a new branch (`git checkout -b feat/your-feature-name`).
4. Make your changes cleanly in small, focused commits.
5. Test your changes (`npm run lint`, `npm run build`, and `npm test`).
6. Commit your changes with clear commit messages.
7. Open a Pull Request describing the change, motivation, and verification results.

## Code Guidelines

- Write clean and readable TypeScript/JavaScript code.
- Follow existing coding conventions and modular layering (`src/` for business logic, `server.ts` for API routes, `public/` for UI).
- Add comments only where rationale is non-obvious.
- Update documentation (`README.md`, `FAQ.md`, `docs/ARCHITECTURE_AUDIT.md`) when behavior or endpoints change.
- Never commit secrets, API keys, or real customer financial data.
- Never simulate fake API success when an integration or secret is not configured.
- Test before submitting changes (`npm test` must pass).

## Reporting Issues

Use GitHub Issues with the [Bug Report Template](.github/ISSUE_TEMPLATE/bug_report.md) to report bugs or suggest features.

Thank you for helping improve this project!
