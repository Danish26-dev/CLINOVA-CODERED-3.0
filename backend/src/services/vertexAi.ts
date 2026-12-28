// =====================================================================
// Vertex AI integration via the Google Gen AI SDK (`@google/genai`) in
// Vertex AI mode. Two responsibilities only:
//
//   1. Hospital knowledge grounding — answer a question using ONLY
//      approved Firestore knowledge documents for the calling hospital.
//   2. Structured conversation intelligence — post-call extraction and
//      summarisation, returned as validated JSON.
//
// Vapi owns real-time voice generation and transcription. Nothing here
// touches audio frames or the live voice turn — this is intentionally
// out of the realtime voice path (see README "What's real vs simulated").
//
// GOOGLE_GENAI_USE_VERTEXAI must be "true" and GOOGLE_CLOUD_PROJECT /
// GOOGLE_CLOUD_LOCATION must be set. There is NO fallback to a Gemini
// Developer API key — if Vertex AI isn't configured or a request fails,
// callers get a typed failure, never a silently-degraded response.
// =====================================================================
import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import { z } from "zod";
import { listApprovedKnowledge } from "./domainStore.js";

let client: GoogleGenAI | null = null;
let initError: Error | null = null;

function isVertexConfigured(): boolean {
  return process.env.GOOGLE_GENAI_USE_VERTEXAI === "true" && !!process.env.GOOGLE_CLOUD_PROJECT && !!process.env.GOOGLE_CLOUD_LOCATION;
}

function getClient(): GoogleGenAI {
  if (client) return client;
  if (initError) throw initError;
  if (!isVertexConfigured()) {
    initError = new Error(
      "Vertex AI is not configured: GOOGLE_GENAI_USE_VERTEXAI, GOOGLE_CLOUD_PROJECT, and GOOGLE_CLOUD_LOCATION must all be set. Refusing to fall back to a developer API key."
    );
    throw initError;
  }
  try {
    client = new GoogleGenAI({
      vertexai: true,
      project: process.env.GOOGLE_CLOUD_PROJECT,
      location: process.env.GOOGLE_CLOUD_LOCATION,
    });
    return client;
  } catch (err) {
    initError = err instanceof Error ? err : new Error(String(err));
    throw initError;
  }
}

// Verified available in this project via scripts/check-vertex-model.mjs —
// gemini-3.8-flash is served from the "global" location only (404 in
// asia-south1/us-central1 at time of verification). Override via env.
const MODEL = process.env.VERTEX_AI_MODEL || "gemini-3.8-flash";

export function isVertexAiAvailable(): boolean {
  try {
    getClient();
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------
// 1. Hospital knowledge grounding
// ---------------------------------------------------------------------
export interface GroundedAnswer {
  answer: string;
  sourceDocumentIds: string[];
  confident: boolean;
}

/**
 * Answers a question using only approved knowledge documents for this
 * hospital. If no approved document plausibly covers the question, the
 * model is instructed to say it cannot confirm and recommend a staff
 * handoff — it must never invent policy, hours, or doctor availability.
 */
export async function answerFromHospitalKnowledge(hospitalId: string, question: string): Promise<GroundedAnswer> {
  const docs = await listApprovedKnowledge(hospitalId);
  if (docs.length === 0) {
    return { answer: "I don't have approved information on that yet. Let me connect you with a staff member who can confirm.", sourceDocumentIds: [], confident: false };
  }

  const context = docs.map((d) => `[${d.documentId}] (${d.category}) ${d.title}:\n${d.content}`).join("\n\n");

  const prompt = `You are CLINOVA Reception, a hospital administrative assistant. Answer the patient's question using ONLY the approved hospital documents below. Never invent a policy, doctor name, availability, or hours that are not in these documents. If the documents do not contain the answer, say you cannot confirm it and that you will connect the caller to a staff member.

APPROVED DOCUMENTS:
${context}

PATIENT QUESTION: ${question}

Respond with a short, direct answer (2-3 sentences max) suitable for a phone conversation. Then on a new line, list the document IDs you used, comma-separated, as: SOURCES: doc1,doc2`;

  const client = getClient();
  const response = await client.models.generateContent({
    model: MODEL,
    contents: prompt,
    // This answer is spoken mid-call, so latency matters more than depth.
    config: { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } },
  });

  const text = response.text ?? "";
  const sourcesMatch = text.match(/SOURCES:\s*(.*)/i);
  const sourceDocumentIds = sourcesMatch
    ? sourcesMatch[1]
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  const answer = text.replace(/SOURCES:\s*(.*)/i, "").trim();
  const confident = sourceDocumentIds.length > 0 && !/cannot confirm|can't confirm|not sure|don't have/i.test(answer);

  return { answer: answer || "I cannot confirm that right now — let me connect you with a staff member.", sourceDocumentIds, confident };
}

// ---------------------------------------------------------------------
// 2. Structured conversation intelligence (post-call extraction)
// ---------------------------------------------------------------------
const CallIntelligenceSchema = z.object({
  patientIntent: z.string().nullable(),
  requestedDepartment: z.string().nullable(),
  appointmentPreference: z.string().nullable(),
  newOrReturningPatient: z.enum(["new", "returning", "unknown"]),
  requiredFollowUp: z.string().nullable(),
  unresolvedQuestions: z.array(z.string()),
  administrativeTasks: z.array(z.string()),
  escalationIndicators: z.array(z.string()),
  /** Language(s) the caller spoke, as ISO 639-1 codes, e.g. "en", "hi", "kn", "hi+en". */
  callerLanguage: z.string().max(20).nullable().default(null),
  summary: z.string(),
});

export type CallIntelligence = z.infer<typeof CallIntelligenceSchema>;

export type CallIntelligenceResult =
  | { ok: true; data: CallIntelligence }
  | { ok: false; error: string };

/**
 * Runs structured extraction + summarisation over a full call transcript.
 * Returns a validated result or a typed failure — the caller (webhook
 * end-of-call handler) must NOT let a Vertex AI failure destroy the
 * already-persisted call record; it marks the summary as failed/pending
 * and the raw transcript stays intact regardless.
 */
export async function extractCallIntelligence(transcriptText: string): Promise<CallIntelligenceResult> {
  if (!transcriptText.trim()) {
    return { ok: false, error: "empty_transcript" };
  }

  try {
    const client = getClient();
    const prompt = `You are extracting structured operational data from a hospital reception phone call transcript. Return ONLY a single valid JSON object (no markdown fences, no commentary) matching exactly this shape:

{
  "patientIntent": string or null,
  "requestedDepartment": string or null,
  "appointmentPreference": string or null,
  "newOrReturningPatient": "new" | "returning" | "unknown",
  "requiredFollowUp": string or null,
  "unresolvedQuestions": string[],
  "administrativeTasks": string[],
  "escalationIndicators": string[],
  "callerLanguage": string or null (ISO 639-1 code of the language the CALLER spoke, e.g. "en", "hi", "kn"; join with "+" if they mixed languages, e.g. "hi+en"),
  "summary": string (2-3 sentences, factual, no invented details, in English)
}

Do not diagnose, do not recommend treatment, do not interpret medical results. Only extract what was actually said.

TRANSCRIPT:
${transcriptText}`;

    const response = await client.models.generateContent({
      model: MODEL,
      contents: prompt,
      config: { responseMimeType: "application/json" },
    });

    const raw = response.text ?? "";
    const parsed = JSON.parse(raw);
    const validated = CallIntelligenceSchema.safeParse(parsed);
    if (!validated.success) {
      console.error("[vertex-ai] extractCallIntelligence: schema validation failed", validated.error.flatten());
      return { ok: false, error: "schema_validation_failed" };
    }
    return { ok: true, data: validated.data };
  } catch (err) {
    console.error("[vertex-ai] extractCallIntelligence failed:", err);
    return { ok: false, error: err instanceof Error ? err.message : "unknown_error" };
  }
}
