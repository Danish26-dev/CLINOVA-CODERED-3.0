import { Router, type Request, type Response } from "express";
import { getCallSession, listRecentCallSessions, listActiveCallSessions, isFirestoreConfigured } from "../services/firestore.js";

export const callsRouter = Router();

callsRouter.get("/calls", async (req: Request, res: Response) => {
  if (!isFirestoreConfigured()) {
    res.status(503).json({ error: "firestore_unavailable" });
    return;
  }
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
  try {
    const sessions = await listRecentCallSessions(limit);
    res.json({ sessions, count: sessions.length });
  } catch (err) {
    console.error("[api] /calls failed:", err);
    res.status(500).json({ error: "internal_error" });
  }
});

callsRouter.get("/calls/active", async (_req: Request, res: Response) => {
  if (!isFirestoreConfigured()) {
    res.status(503).json({ error: "firestore_unavailable" });
    return;
  }
  try {
    const sessions = await listActiveCallSessions();
    res.json({ sessions, count: sessions.length });
  } catch (err) {
    console.error("[api] /calls/active failed:", err);
    res.status(500).json({ error: "internal_error" });
  }
});

callsRouter.get("/calls/:callId", async (req: Request, res: Response) => {
  if (!isFirestoreConfigured()) {
    res.status(503).json({ error: "firestore_unavailable" });
    return;
  }
  try {
    const session = await getCallSession(req.params.callId);
    if (!session) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.json({ session });
  } catch (err) {
    console.error("[api] /calls/:callId failed:", err);
    res.status(500).json({ error: "internal_error" });
  }
});
