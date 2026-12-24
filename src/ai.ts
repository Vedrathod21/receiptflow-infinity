/**
 * Server-side AI Document Intelligence & Financial Assistant using @google/genai Interactions API.
 * Strictly server-side: API key is read only from process.env.GEMINI_API_KEY.
 * Returns honest errors when GEMINI_API_KEY is not configured or upstream calls fail.
 */

import { GoogleGenAI } from "@google/genai";
import { AnalyticsSnapshot } from "./analytics.js";
import {
  AnomalyAlert,
  Budget,
  Department,
  Expense,
  NormalizedReceipt,
  Project,
} from "./models.js";

const DEFAULT_MODEL = "gemini-helium";

let cachedClient: GoogleGenAI | null = null;
let cachedKey: string | undefined;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    const err = new Error(
      "AI features require GEMINI_API_KEY to be configured in Settings > Secrets."
    ) as Error & { statusCode?: number };
    err.statusCode = 503;
    throw err;
  }
  if (!cachedClient || cachedKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    });
    cachedKey = apiKey;
  }
  return cachedClient;
}

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim());
}

export interface AiExtractedReceipt {
  merchant: string | null;
  transaction_date: string | null;
  subtotal: number | null;
  tax: number | null;
  total: number | null;
  currency: string;
  payment_method: string | null;
  transaction_ref: string | null;
  category_suggestion: string;
  language: string;
  is_refund: boolean;
  quality_score: number;
  quality_notes: string[];
  line_items: Array<{ description: string; amount: number }>;
  raw_transcription: string;
}

export async function extractReceiptWithGemini(params: {
  filename: string;
  mimeType?: string;
  fileBase64?: string;
  rawText?: string;
}): Promise<AiExtractedReceipt> {
  const ai = getAiClient();

  const contentBlocks: Array<
    | { type: "text"; text: string }
    | { type: "image"; mime_type: string; data: string }
    | { type: "document"; mime_type: string; data: string }
  > = [];

  if (params.fileBase64 && params.mimeType) {
    const cleanData = params.fileBase64.includes(",")
      ? params.fileBase64.split(",")[1]
      : params.fileBase64;
    if (params.mimeType === "application/pdf") {
      contentBlocks.push({
        type: "document",
        mime_type: "application/pdf",
        data: cleanData,
      });
    } else if (params.mimeType.startsWith("image/")) {
      contentBlocks.push({
        type: "image",
        mime_type: params.mimeType,
        data: cleanData,
      });
    }
  }

  contentBlocks.push({
    type: "text",
    text: `Extract structured financial receipt/invoice data from "${params.filename}".${
      params.rawText ? `\n\nProvided text content:\n${params.rawText.slice(0, 12000)}` : ""
    }\nReturn null for fields not clearly present. Normalize transaction_date to YYYY-MM-DD. Set quality_score 0-100 based on legibility and completeness. List line items if shown.`,
  });

  const interaction = await ai.interactions.create({
    model: DEFAULT_MODEL,
    input: contentBlocks,
    system_instruction:
      "You are an enterprise financial OCR and receipt extraction engine. Never invent amounts, dates, or merchants that are not present in the document.",
    store: false,
    response_format: {
      type: "text",
      mime_type: "application/json",
      schema: {
        type: "object",
        properties: {
          merchant: { type: ["string", "null"] },
          transaction_date: { type: ["string", "null"] },
          subtotal: { type: ["number", "null"] },
          tax: { type: ["number", "null"] },
          total: { type: ["number", "null"] },
          currency: { type: "string" },
          payment_method: { type: ["string", "null"] },
          transaction_ref: { type: ["string", "null"] },
          category_suggestion: { type: "string" },
          language: { type: "string" },
          is_refund: { type: "boolean" },
          quality_score: { type: "integer" },
          quality_notes: { type: "array", items: { type: "string" } },
          line_items: {
            type: "array",
            items: {
              type: "object",
              properties: {
                description: { type: "string" },
                amount: { type: "number" },
              },
              required: ["description", "amount"],
            },
          },
          raw_transcription: { type: "string" },
        },
        required: ["currency", "category_suggestion", "language", "is_refund", "quality_score", "quality_notes", "line_items", "raw_transcription"],
      },
    },
  });

  const rawJson = interaction.output_text?.trim();
  if (!rawJson) {
    throw new Error("AI extraction returned an empty response.");
  }
  return JSON.parse(rawJson) as AiExtractedReceipt;
}

export interface AssistantCitation {
  type: "receipt" | "expense" | "anomaly" | "project";
  id: string;
  label: string;
}

export interface AssistantReply {
  answer: string;
  citations: AssistantCitation[];
  suggested_followups: string[];
  model: string;
}

export async function askFinancialAssistant(params: {
  question: string;
  receipts: NormalizedReceipt[];
  expenses: Expense[];
  projects: Project[];
  departments: Department[];
  budgets: Budget[];
  anomalies: AnomalyAlert[];
  analytics: AnalyticsSnapshot;
}): Promise<AssistantReply> {
  const ai = getAiClient();

  const compactContext = {
    totals: params.analytics.totals,
    projects: params.projects.map((p) => ({
      id: p.id,
      code: p.code,
      name: p.name,
      budget: p.budget?.amount ?? null,
    })),
    departments: params.departments.map((d) => ({
      id: d.id,
      code: d.code,
      name: d.name,
      budget: d.budget?.amount ?? null,
    })),
    budget_utilization: params.analytics.budget_utilization,
    expenses: params.expenses.slice(0, 60).map((e) => ({
      id: e.id,
      description: e.description,
      merchant: e.merchant_hint,
      amount: `${e.amount.currency} ${e.amount.amount}`,
      date: e.expense_date,
      category: e.category,
      project_id: e.project_id,
      department_id: e.department_id,
    })),
    receipts: params.receipts.slice(0, 60).map((r) => ({
      id: r.id,
      file: r.original_filename,
      canonical: r.canonical_filename,
      merchant: r.merchant,
      date: r.transaction_date,
      total: r.total ? `${r.currency} ${r.total.amount}` : null,
      subtotal: r.subtotal?.amount ?? null,
      tax: r.tax?.amount ?? null,
      status: r.status,
      score: r.match_score,
      matched_expense_id: r.matched_expense_id,
      matched_project_id: r.matched_project_id,
      duplicate_of: r.duplicate_of,
      is_refund: r.is_refund,
      reasons: r.match_reasons,
    })),
    open_anomalies: params.anomalies
      .filter((a) => a.status === "open")
      .slice(0, 30)
      .map((a) => ({
        id: a.id,
        severity: a.severity,
        rule: a.rule_code,
        title: a.title,
        description: a.description,
        receipt_id: a.receipt_id,
        expense_id: a.expense_id,
      })),
  };

  const interaction = await ai.interactions.create({
    model: DEFAULT_MODEL,
    input: `Live Ledger Snapshot:\n${JSON.stringify(compactContext)}\n\nUser Question: ${params.question}`,
    system_instruction:
      "You are the ReceiptFlow Infinity Financial Intelligence Assistant for Cloud Dynasty. Answer strictly using the provided Live Ledger Snapshot. Every numerical claim or conclusion must reference exact record IDs (receipt IDs, expense IDs, anomaly IDs, or project codes). Return clean, concise plain-text answers (no markdown headings) and include matching record citations in the citations array. Frame anomalies neutrally as review items, never automatic fraud accusations.",
    store: false,
    response_format: {
      type: "text",
      mime_type: "application/json",
      schema: {
        type: "object",
        properties: {
          answer: { type: "string" },
          citations: {
            type: "array",
            items: {
              type: "object",
              properties: {
                type: { type: "string", enum: ["receipt", "expense", "anomaly", "project"] },
                id: { type: "string" },
                label: { type: "string" },
              },
              required: ["type", "id", "label"],
            },
          },
          suggested_followups: { type: "array", items: { type: "string" } },
        },
        required: ["answer", "citations", "suggested_followups"],
      },
    },
  });

  const rawJson = interaction.output_text?.trim();
  if (!rawJson) {
    throw new Error("Assistant returned an empty response.");
  }
  const parsed = JSON.parse(rawJson) as Omit<AssistantReply, "model">;
  return {
    ...parsed,
    model: DEFAULT_MODEL,
  };
}
