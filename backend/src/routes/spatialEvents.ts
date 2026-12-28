// =====================================================================
// Receiver for spatial-service events — webhook contract v1.1
// (docs/SPATIAL_API_CONTRACT.md §9).
//
//   x-clinova-timestamp: <unix seconds>
//   x-clinova-signature: v1=<hex HMAC-SHA256(SPATIAL_WEBHOOK_SECRET, "<ts>.<raw body>")>
//   authorization: Bearer <SPATIAL_WEBHOOK_TOKEN>     (only if a token is configured)
//
// The signature covers the exact raw bytes, so this handler is mounted with
// express.raw() BEFORE the app-wide express.json() (see index.ts).
// Events are re-emitted on the EXISTING Socket.IO server, in the hospital's
// room — no second Socket.IO server.
//
// Status codes follow the sender's retry rules: 2xx = delivered (including
// duplicates and hospitals this deployment doesn't serve); 401/400 =
// permanent rejection; 5xx = temporary, please retry.
// =====================================================================
import type { Request, Response } from "express";
import { createHmac, timingSafeEqual } from "node:crypto";
import { Firestore, FieldValue } from "@google-cloud/firestore";
import { z } from "zod";
import { broadcast } from "../services/realtime.js";
import { isKnownHospital } from "../services/hospital.js";

const MAX_SKEW_SECONDS = 300;
const SEEN = "spatial_events_seen";

const SpatialEvent = z.object({
  seq: z.number().nonnegative(),
  eventId: z.string().min(1).max(80).regex(/^[A-Za-z0-9_.:-]+$/),
  version: z.number().int().optional(),
  source: z.string().max(60).optional(),
  // Open-ended on purpose: v1.1 added types (map.created, pathway.updated);
  // anything "spatial.*" is forwarded as a hint to re-read state.
  type: z.string().max(80).regex(/^spatial\.[a-z]+(\.[a-z]+)*$/),
  hospitalId: z.string().min(1).max(80),
  buildingId: z.string().max(120).optional(),
  floorId: z.string().max(120).optional(),
  timestamp: z.string().max(40),
  payload: z.record(z.string(), z.unknown()).default({}),
});

let db: Firestore | null = null;
const fs = () => (db ??= new Firestore({ ignoreUndefinedProperties: true }));

function equal(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function verify(req: Request, raw: Buffer, secret: string): { ok: true } | { ok: false; reason: string } {
  const ts = Number(req.header("x-clinova-timestamp"));
  const sig = req.header("x-clinova-signature") ?? "";
  if (!Number.isFinite(ts) || !sig) return { ok: false, reason: "missing_signature" };
  if (Math.abs(Date.now() / 1000 - ts) > MAX_SKEW_SECONDS) return { ok: false, reason: "stale_timestamp" };
  const expected = `v1=${createHmac("sha256", secret).update(`${ts}.`).update(raw).digest("hex")}`;
  if (!equal(sig, expected)) return { ok: false, reason: "bad_signature" };
  const token = process.env.SPATIAL_WEBHOOK_TOKEN;
  if (token && !equal(req.header("authorization") ?? "", `Bearer ${token}`)) return { ok: false, reason: "bad_token" };
  return { ok: true };
}

/** Only scalar, non-sensitive payload fields are forwarded to browsers. */
function safePayload(p: Record<string, unknown>): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(p)) {
    if (/token|secret|key|password|signature/i.test(k)) continue;
    if (v === null || typeof v === "number" || typeof v === "boolean") out[k] = v;
    else if (typeof v === "string") out[k] = v.slice(0, 200);
  }
  return out;
}

export async function spatialEventsHandler(req: Request, res: Response): Promise<void> {
  const secret = process.env.SPATIAL_WEBHOOK_SECRET;
  if (!secret) {
    console.error("[spatial-events] SPATIAL_WEBHOOK_SECRET is not set — rejecting.");
    res.status(503).json({ error: "server_misconfigured" }); // temporary: the sender retries
    return;
  }
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const check = verify(req, raw, secret);
  if (!check.ok) {
    console.warn(`[spatial-events] rejected delivery: ${check.reason}`);
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  let body: unknown;
  try {
    body = JSON.parse(raw.toString("utf8"));
  } catch {
    res.status(400).json({ error: "invalid_json" });
    return;
  }
  const parsed = SpatialEvent.safeParse(body);
  if (!parsed.success) {
    res.status(400).json({ error: "invalid_event", issues: parsed.error.issues.map((i) => i.path.join(".")) });
    return;
  }
  const ev = parsed.data;
  if (!isKnownHospital(ev.hospitalId)) {
    res.status(202).json({ received: true, forwarded: false, reason: "hospital_not_served" });
    return;
  }

  // Durable de-duplication: create() fails if this eventId was already handled.
  try {
    await fs().collection(SEEN).doc(ev.eventId).create({ eventId: ev.eventId, type: ev.type, hospitalId: ev.hospitalId, receivedAt: FieldValue.serverTimestamp() });
  } catch (err) {
    if ((err as { code?: number }).code === 6) {
      res.status(200).json({ received: true, forwarded: false, duplicate: true });
      return;
    }
    console.error("[spatial-events] dedupe store unavailable:", err instanceof Error ? err.message : err);
    res.status(503).json({ error: "temporarily_unavailable" }); // let the sender retry
    return;
  }

  broadcast("clinova:spatial:event", ev.eventId, ev.hospitalId, {
    spatialType: ev.type,
    seq: ev.seq,
    buildingId: ev.buildingId ?? null,
    floorId: ev.floorId ?? null,
    at: ev.timestamp,
    details: safePayload(ev.payload),
  });
  res.status(200).json({ received: true, forwarded: true, duplicate: false });
}
