import { Router, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { getCallSession, listCallSessionsPage, listActiveCallSessions, listCallEvents, isFirestoreConfigured, upsertCallSession } from "../services/firestore.js";
import { listEscalations, updateEscalationStatus, getJourney, listAuditLogs, writeAuditLog } from "../services/domainStore.js";
import { toPublicCallSession } from "../services/sanitize.js";
import { isKnownHospital, DEMO_HOSPITAL_ID } from "../services/hospital.js";
import { runPostCallIntelligence } from "../services/postCall.js";
import { broadcast } from "../services/realtime.js";

export const callsRouter = Router();

/** Optional staff-token gate for dashboard data. Enforced only when
 *  DASHBOARD_ACCESS_TOKEN is set (see docs/SECURITY.md). */
export function requireStaff(req: Request, res: Response, next: NextFunction): void {
  const expected = process.env.DASHBOARD_ACCESS_TOKEN;
  if (!expected) return next();
  if (req.header("x-clinova-staff-token") !== expected) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  next();
}

export function requireFirestore(_req: Request, res: Response, next: NextFunction): void {
  if (!isFirestoreConfigured()) {
    res.status(503).json({ error: "firestore_unavailable" });
    return;
  }
  next();
}

/** Hospital scope for every read. Only configured hospitals are accepted. */
export function hospitalScope(req: Request, res: Response): string | null {
  const raw = typeof req.query.hospitalId === "string" && req.query.hospitalId ? req.query.hospitalId : DEMO_HOSPITAL_ID;
  if (!isKnownHospital(raw)) {
    res.status(404).json({ error: "unknown_hospital" });
    return null;
  }
  return raw;
}

callsRouter.use(["/calls", "/escalations", "/journeys", "/audit"], requireStaff, requireFirestore);

callsRouter.get("/calls", async (req, res) => {
  const hospitalId = hospitalScope(req, res);
  if (!hospitalId) return;
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
  const cursor = typeof req.query.cursor === "string" ? req.query.cursor : undefined;
  try {
    const page = await listCallSessionsPage(hospitalId, limit, cursor);
    res.json({ sessions: page.sessions.map(toPublicCallSession), count: page.sessions.length, nextCursor: page.nextCursor });
  } catch (err) {
    console.error("[api] /calls failed:", err instanceof Error ? err.message : err);
    res.status(500).json({ error: "internal_error" });
  }
});

// REST resync endpoint used by the dashboard on load and every reconnect.
callsRouter.get("/calls/active", async (req, res) => {
  const hospitalId = hospitalScope(req, res);
  if (!hospitalId) return;
  try {
    // A call with no webhook activity for STALE_MS is not shown as live:
    // its end event was missed (e.g. ended mid-deploy). It remains in history.
    const STALE_MS = 2 * 60 * 60 * 1000;
    const now = Date.now();
    const sessions = (await listActiveCallSessions(hospitalId)).filter((s) => {
      const updated = s.updatedAt as { toMillis?: () => number } | undefined;
      return !updated?.toMillis || now - updated.toMillis() < STALE_MS;
    });
    res.json({ sessions: sessions.map(toPublicCallSession), count: sessions.length });
  } catch (err) {
    console.error("[api] /calls/active failed:", err instanceof Error ? err.message : err);
    res.status(500).json({ error: "internal_error" });
  }
});

callsRouter.get("/calls/:callId", async (req, res) => {
  const hospitalId = hospitalScope(req, res);
  if (!hospitalId) return;
  try {
    const session = await getCallSession(req.params.callId);
    if (!session || session.hospitalId !== hospitalId) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.json({ session: toPublicCallSession(session) });
  } catch (err) {
    console.error("[api] /calls/:callId failed:", err instanceof Error ? err.message : err);
    res.status(500).json({ error: "internal_error" });
  }
});

callsRouter.get("/calls/:callId/events", async (req, res) => {
  const hospitalId = hospitalScope(req, res);
  if (!hospitalId) return;
  try {
    const session = await getCallSession(req.params.callId);
    if (!session || session.hospitalId !== hospitalId) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    const events = await listCallEvents(req.params.callId);
    res.json({ events, count: events.length });
  } catch (err) {
    console.error("[api] /calls/:callId/events failed:", err instanceof Error ? err.message : err);
    res.status(500).json({ error: "internal_error" });
  }
});

callsRouter.post("/calls/:callId/summary/retry", async (req, res) => {
  const hospitalId = hospitalScope(req, res);
  if (!hospitalId) return;
  const session = await getCallSession(req.params.callId);
  if (!session || session.hospitalId !== hospitalId) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  const result = await runPostCallIntelligence(req.params.callId);
  res.status(result.ok ? 200 : 502).json(result);
});

callsRouter.get("/escalations", async (req, res) => {
  const hospitalId = hospitalScope(req, res);
  if (!hospitalId) return;
  try {
    const escalations = await listEscalations(hospitalId, Math.min(100, Number(req.query.limit) || 50));
    res.json({ escalations, count: escalations.length });
  } catch (err) {
    console.error("[api] /escalations failed:", err instanceof Error ? err.message : err);
    res.status(500).json({ error: "internal_error" });
  }
});

const EscalationAction = z.object({
  action: z.enum(["acknowledge", "resolve"]),
  staffId: z.string().min(1).max(60).optional(),
});

callsRouter.post("/escalations/:escalationId", async (req, res) => {
  const hospitalId = hospitalScope(req, res);
  if (!hospitalId) return;
  const parsed = EscalationAction.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "invalid_body", issues: parsed.error.issues });
    return;
  }
  const status = parsed.data.action === "acknowledge" ? "acknowledged" : "resolved";
  const updated = await updateEscalationStatus(req.params.escalationId, hospitalId, status, parsed.data.staffId ?? "command-staff");
  if (!updated) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  if (updated.callId) await upsertCallSession(updated.callId, { escalationStatus: status });
  await writeAuditLog({ hospitalId, actor: parsed.data.staffId ?? "command-staff", action: `escalation-${status}`, entityType: "escalation", entityId: req.params.escalationId, metadata: {} });
  broadcast("clinova:escalation:updated", updated.callId ?? "none", hospitalId, { escalationId: req.params.escalationId, status, assignedStaffId: updated.assignedStaffId });
  res.json({ escalation: updated });
});

callsRouter.get("/journeys/:patientId", async (req, res) => {
  const hospitalId = hospitalScope(req, res);
  if (!hospitalId) return;
  const journey = await getJourney(hospitalId, req.params.patientId);
  if (!journey) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  res.json({ journey });
});

callsRouter.get("/audit", async (req, res) => {
  const hospitalId = hospitalScope(req, res);
  if (!hospitalId) return;
  const logs = await listAuditLogs(hospitalId, Number(req.query.limit) || 50);
  res.json({ logs, count: logs.length });
});
