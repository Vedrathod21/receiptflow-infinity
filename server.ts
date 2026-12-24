/**
 * ReceiptFlow Reconcile — Express Server
 * Ported from Python CLI (src/cli.py) to Node.js + Express on port 3000.
 */

import express, { Request, Response } from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DemoRunPayload,
  loadDemoExpenses,
  loadDemoProjects,
  loadDemoReceiptTexts,
  processReceiptInput,
  runDemo,
} from "./src/engine.js";
import { CaptureChannel } from "./src/models.js";
import { normalizeReceipt } from "./src/normalizer.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";

const app = express();
app.use(express.json({ limit: "1mb" }));

const VALID_CHANNELS = new Set<string>(Object.values(CaptureChannel));

// In-memory cache of the latest demo run & custom processed items
let latestDemo: DemoRunPayload | null = null;

function parseChannel(value: unknown): CaptureChannel | undefined {
  if (typeof value === "string" && VALID_CHANNELS.has(value)) {
    return value as CaptureChannel;
  }
  return undefined;
}

app.get("/api/health", (_req: Request, res: Response) => {
  res.json({ status: "ok", service: "ReceiptFlow Reconcile" });
});

app.get("/api/expenses", (_req: Request, res: Response) => {
  res.json({
    expenses: loadDemoExpenses(),
    projects: loadDemoProjects(),
  });
});

app.get("/api/demo/samples", (_req: Request, res: Response) => {
  const samples = loadDemoReceiptTexts().map(([filename, rawText]) => ({
    filename,
    rawText,
  }));
  res.json({ samples });
});

app.get("/api/demo", (_req: Request, res: Response) => {
  try {
    if (!latestDemo) {
      latestDemo = runDemo();
    }
    res.json(latestDemo);
  } catch (err) {
    console.error("Demo run failed:", err);
    res.status(500).json({ error: "Failed to run reconciliation demo" });
  }
});

app.post("/api/demo", (_req: Request, res: Response) => {
  try {
    latestDemo = runDemo();
    res.json(latestDemo);
  } catch (err) {
    console.error("Demo run failed:", err);
    res.status(500).json({ error: "Failed to run reconciliation demo" });
  }
});

app.post("/api/normalize", (req: Request, res: Response) => {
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
  const channel = parseChannel(body?.channel);

  const receipt = normalizeReceipt(filename, channel, rawText);
  res.json({ receipt });
});

app.post("/api/match", (req: Request, res: Response) => {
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
  const channel = parseChannel(body?.channel);
  const minScoreRaw = Number(body?.minScore);
  const minScore =
    Number.isFinite(minScoreRaw) && minScoreRaw >= 0 && minScoreRaw <= 1
      ? minScoreRaw
      : 0.40;

  const expenses = loadDemoExpenses();
  const projects = loadDemoProjects();
  const result = processReceiptInput({
    filename,
    rawText,
    channel,
    expenses,
    projects,
    minScore,
  });

  res.json({
    receipt: result.receipt,
    match: result.match,
    expenses,
    projects,
  });
});

// Serve static frontend files
const publicDir = path.join(__dirname, "public");
app.use(express.static(publicDir));

// Fallback to index.html for browser navigation
app.get("*", (req: Request, res: Response) => {
  if (req.path.startsWith("/api/")) {
    res.status(404).json({ error: "Endpoint not found" });
    return;
  }
  res.sendFile(path.join(publicDir, "index.html"));
});

app.listen(PORT, HOST, () => {
  console.log(`ReceiptFlow Reconcile running at http://${HOST}:${PORT}`);
});
