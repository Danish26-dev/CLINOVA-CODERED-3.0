import { Router, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { Firestore } from "@google-cloud/firestore";
import { isVertexAiAvailable, answerFromHospitalKnowledge } from "../services/vertexAi.js";
import { spatialHealth } from "../services/spatialClient.js";
import { DEMO_HOSPITAL_ID } from "../services/hospital.js";

export const healthRouter = Router();

let probeDb: Firestore | null = null;

// Liveness: never depends on external services.
healthRouter.get("/health", (_req: Request, res: Response) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

// Readiness: performs a real Firestore read (not just client construction)
// and reports whether Vertex AI is configured. Vertex AI is not called here
// (it would cost a model request per probe) — see /api/diagnostics/vertex.
healthRouter.get("/ready", async (_req: Request, res: Response) => {
  let firestore: "connected" | "unavailable" = "unavailable";
  try {
    probeDb ??= new Firestore();
    await probeDb.collection("hospitals").doc(DEMO_HOSPITAL_ID).get();
    firestore = "connected";
  } catch (err) {
    console.error("[ready] firestore probe failed:", err instanceof Error ? err.message : err);
  }
  const vertexAi = isVertexAiAvailable() ? "configured" : "not_configured";
  // Spatial is optional for readiness: routing degrades to a staff escalation.
  const spatial = await spatialHealth();
  const spatialEvents = process.env.SPATIAL_EVENT_WEBHOOK_TOKEN ? "configured" : "not_configured";
  const ready = firestore === "connected";
  res.status(ready ? 200 : 503).json({
    status: ready ? "ready" : "not_ready",
    firestore,
    vertexAi,
    vertexAiModel: process.env.VERTEX_AI_MODEL || "gemini-3.8-flash",
    vapiWebhookAuth: process.env.VAPI_WEBHOOK_BEARER_TOKEN ? "configured" : "missing",
    spatialService: spatial,
    spatialEvents,
    timestamp: new Date().toISOString(),
  });
});

healthRouter.get("/config/public", (_req: Request, res: Response) => {
  res.json({ appName: "CLINOVA", mode: "production", hospitalId: DEMO_HOSPITAL_ID });
});

function requireStaffToken(req: Request, res: Response, next: NextFunction): void {
  const expected = process.env.DASHBOARD_ACCESS_TOKEN || process.env.VAPI_WEBHOOK_BEARER_TOKEN;
  const provided = req.header("x-clinova-staff-token") || (req.header("authorization") || "").replace(/^Bearer /, "");
  if (!expected || provided !== expected) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  next();
}

const KnowledgeQuestion = z.object({ question: z.string().min(2).max(300) });

// Real Vertex AI grounding request against approved Firestore knowledge.
// Token-gated so it can't be used to run up model costs.
healthRouter.post("/diagnostics/vertex", requireStaffToken, async (req: Request, res: Response) => {
  const parsed = KnowledgeQuestion.safeParse(req.body ?? {});
  const question = parsed.success ? parsed.data.question : "What are the hospital's operating hours?";
  if (!isVertexAiAvailable()) {
    res.status(503).json({ ok: false, error: "vertex_ai_not_configured" });
    return;
  }
  try {
    const started = Date.now();
    const answer = await answerFromHospitalKnowledge(DEMO_HOSPITAL_ID, question);
    res.json({ ok: true, question, ...answer, latencyMs: Date.now() - started });
  } catch (err) {
    res.status(502).json({ ok: false, error: err instanceof Error ? err.message : "unknown_error" });
  }
});
