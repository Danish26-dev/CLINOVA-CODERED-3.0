// =====================================================================
// Receiver for spatial-service events (docs/SPATIAL_API_CONTRACT.md §5).
// The spatial service POSTs each event with
//   Authorization: Bearer <SPATIAL_EVENT_WEBHOOK_TOKEN>
// and the core backend re-emits it on the EXISTING Socket.IO server, in the
// hospital's room (hospital:<id>). No second Socket.IO server is created.
// Payloads never contain tokens, keys or patient data (spatial contract);
// they are still schema-validated and size-limited here.
// =====================================================================
import { Router, type Request, type Response } from "express";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { broadcast } from "../services/realtime.js";
import { isKnownHospital } from "../services/hospital.js";
import { rateLimit } from "../middleware/rateLimit.js";

export const spatialEventsRouter = Router();

const SPATIAL_EVENT_TYPES = [
  "spatial.mapping.session.created",
  "spatial.mapping.session.connected",
  "spatial.mapping.progress",
  "spatial.mapping.submitted",
  "spatial.mapping.session.revoked",
  "spatial.mapping.session.expired",
  "spatial.route.validated",
  "spatial.route.approved",
  "spatial.route.rejected",
  "spatial.route.published",
  "spatial.route.rolledback",
  "spatial.anchor.registered",
  "spatial.route.blocked",
] as const;

const SpatialEvent = z.object({
  seq: z.number().int().nonnegative(),
  eventId: z.string().min(1).max(80),
  type: z.enum(SPATIAL_EVENT_TYPES),
  hospitalId: z.string().min(1).max(80),
  buildingId: z.string().max(120).optional(),
  floorId: z.string().max(120).optional(),
  timestamp: z.string().max(40),
  payload: z.record(z.string(), z.unknown()).default({}),
});

/** Recently seen event ids: the same event delivered twice is re-emitted once. */
const seen = new Map<string, number>();
function firstTime(eventId: string): boolean {
  const now = Date.now();
  if (seen.has(eventId)) return false;
  seen.set(eventId, now);
  if (seen.size > 2000) for (const [k, t] of seen) if (now - t > 10 * 60_000) seen.delete(k);
  return true;
}

function authorised(req: Request): boolean {
  const expected = process.env.SPATIAL_EVENT_WEBHOOK_TOKEN || "";
  const header = req.header("authorization") || "";
  if (!expected || !header.startsWith("Bearer ")) return false;
  const a = Buffer.from(header.slice(7));
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Only scalar, non-sensitive payload fields are forwarded to browsers. */
function safePayload(p: Record<string, unknown>): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(p)) {
    if (/token|secret|key|password/i.test(k)) continue;
    if (v === null || typeof v === "number" || typeof v === "boolean") out[k] = v;
    else if (typeof v === "string") out[k] = v.slice(0, 200);
  }
  return out;
}

spatialEventsRouter.post("/spatial/events", rateLimit({ windowMs: 60_000, max: 600 }), (req: Request, res: Response) => {
  if (!process.env.SPATIAL_EVENT_WEBHOOK_TOKEN) {
    console.error("[spatial-events] SPATIAL_EVENT_WEBHOOK_TOKEN is not set — rejecting.");
    res.status(500).json({ error: "server_misconfigured" });
    return;
  }
  if (!authorised(req)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  const parsed = SpatialEvent.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "invalid_event", issues: parsed.error.issues.map((i) => i.path.join(".")) });
    return;
  }
  const ev = parsed.data;
  if (!isKnownHospital(ev.hospitalId)) {
    // Acknowledge (so the sender doesn't retry) but don't broadcast events
    // for hospitals this deployment doesn't serve (e.g. the spatial demo hospital).
    res.status(202).json({ received: true, forwarded: false, reason: "hospital_not_served" });
    return;
  }
  const forwarded = firstTime(ev.eventId);
  if (forwarded) {
    broadcast("clinova:spatial:event", ev.eventId, ev.hospitalId, {
      spatialType: ev.type,
      seq: ev.seq,
      buildingId: ev.buildingId ?? null,
      floorId: ev.floorId ?? null,
      at: ev.timestamp,
      details: safePayload(ev.payload),
    });
  }
  res.status(200).json({ received: true, forwarded, duplicate: !forwarded });
});
