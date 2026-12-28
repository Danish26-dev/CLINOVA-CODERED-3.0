import { createHmac } from "node:crypto";
import type { Config } from "../config/env.js";
import type { Store } from "../repositories/store.js";
import { COL } from "../repositories/store.js";
import type { AuditLog } from "../models/schemas.js";
import { log, newId, nowIso } from "../utils/util.js";

export type SpatialEventType =
  | "spatial.map.created"
  | "spatial.mapping.session.created"
  | "spatial.mapping.session.connected"
  | "spatial.mapping.progress"
  | "spatial.mapping.submitted"
  | "spatial.mapping.session.revoked"
  | "spatial.mapping.session.expired"
  | "spatial.pathway.updated"
  | "spatial.route.validated"
  | "spatial.route.approved"
  | "spatial.route.rejected"
  | "spatial.route.published"
  | "spatial.route.rolledback"
  | "spatial.anchor.registered"
  | "spatial.route.blocked";

export interface SpatialEvent {
  /** Increasing per emitter. Based on time, so comparable across instances only approximately. Use eventId for identity. */
  seq: number;
  /** Globally unique. Receivers must deduplicate on this. */
  eventId: string;
  version: 1;
  source: "clinova-spatial-service";
  type: SpatialEventType;
  hospitalId: string;
  buildingId?: string;
  floorId?: string;
  timestamp: string;
  payload: Record<string, unknown>;
}

export interface DeliveryState {
  status: "PENDING" | "DELIVERED" | "FAILED";
  attempts: number;
  nextAttemptAt: string;
  lastError?: string;
  lastStatusCode?: number;
  deliveredAt?: string;
}
export interface OutboxRecord {
  id: string;
  hospitalId: string;
  /** Duplicated at top level so the sweep can query it with a plain equality filter. */
  deliveryStatus: DeliveryState["status"];
  event: SpatialEvent;
  delivery: DeliveryState;
  createdAt: string;
}

/** Delay before retry N (1-based). After the last entry the event is marked FAILED. */
export const RETRY_DELAYS_MS = [5_000, 30_000, 120_000, 600_000, 1_800_000, 7_200_000, 21_600_000];
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;
const LEASE_MS = 60_000;

/**
 * The core CLINOVA backend owns Socket.IO. This service runs no competing server.
 * Every event goes to a short in-memory ring (the Studio activity feed) and, when a webhook URL is
 * configured, to a durable outbox in Firestore that is delivered with HMAC-signed requests and retried.
 * Payloads never contain tokens, keys or patient data.
 */
export class EventBus {
  private counter = 0;
  private ring: SpatialEvent[] = [];
  constructor(private cfg: Config, private store: Store) {}

  get webhookEnabled() {
    return !!this.cfg.eventWebhookUrl;
  }

  async publish(type: SpatialEventType, hospitalId: string, scope: { buildingId?: string; floorId?: string }, payload: Record<string, unknown> = {}): Promise<SpatialEvent> {
    const ev: SpatialEvent = {
      seq: Date.now() * 1000 + (this.counter++ % 1000),
      eventId: newId("evt"),
      version: 1,
      source: "clinova-spatial-service",
      type,
      hospitalId,
      ...scope,
      timestamp: nowIso(),
      payload,
    };
    this.ring.push(ev);
    if (this.ring.length > 500) this.ring.shift();
    log("INFO", "spatial_event", { type, hospitalId, eventId: ev.eventId, ...scope });
    if (this.webhookEnabled) {
      const rec: OutboxRecord = {
        id: ev.eventId, hospitalId, deliveryStatus: "PENDING", event: ev, createdAt: ev.timestamp,
        delivery: { status: "PENDING", attempts: 0, nextAttemptAt: ev.timestamp },
      };
      try {
        await this.store.set(COL.events, rec.id, rec);
        await this.attempt(rec.id);
      } catch (e) {
        log("ERROR", "event_outbox_failed", { eventId: ev.eventId, error: e instanceof Error ? e.message : String(e) });
      }
    }
    return ev;
  }

  since(hospitalId: string, afterSeq: number, limit = 100): SpatialEvent[] {
    return this.ring.filter((e) => e.hospitalId === hospitalId && e.seq > afterSeq).slice(0, limit);
  }

  /** Claims the record (so concurrent instances do not double deliver), sends once, records the result. */
  async attempt(eventId: string): Promise<DeliveryState | null> {
    let claimed = false;
    const claimedRec = await this.store.update<OutboxRecord>(COL.events, eventId, (cur) => {
      if (!cur) return cur as unknown as OutboxRecord;
      if (cur.deliveryStatus === "PENDING" && Date.parse(cur.delivery.nextAttemptAt) <= Date.now()) {
        claimed = true;
        return { ...cur, delivery: { ...cur.delivery, attempts: cur.delivery.attempts + 1, nextAttemptAt: new Date(Date.now() + LEASE_MS).toISOString() } };
      }
      return cur;
    }).catch(() => null);
    if (!claimed || !claimedRec) return claimedRec?.delivery ?? null;

    const d: DeliveryState = { ...claimedRec.delivery };
    let permanent = false;
    try {
      const res = await this.send(claimedRec);
      d.lastStatusCode = res.status;
      if (res.ok) {
        d.status = "DELIVERED";
        d.deliveredAt = nowIso();
        delete d.lastError;
      } else {
        d.lastError = `HTTP ${res.status}`;
        // Client errors other than timeout/throttle will not fix themselves on retry.
        permanent = res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429;
      }
    } catch (e) {
      d.lastError = (e instanceof Error ? e.message : String(e)).slice(0, 200);
    }
    if (d.status !== "DELIVERED") {
      if (permanent || d.attempts >= MAX_ATTEMPTS) d.status = "FAILED";
      else d.nextAttemptAt = new Date(Date.now() + RETRY_DELAYS_MS[d.attempts - 1]).toISOString();
    }
    await this.store.update<OutboxRecord>(COL.events, eventId, (cur) => ({ ...(cur ?? claimedRec), delivery: d, deliveryStatus: d.status }));
    log(d.status === "DELIVERED" ? "INFO" : "WARNING", "event_delivery", { eventId, status: d.status, attempts: d.attempts, code: d.lastStatusCode, error: d.lastError });
    if (d.status === "PENDING") {
      // Best effort early retry on this instance. The sweep endpoint is the reliable path if the instance is gone.
      const wait = Math.max(0, Date.parse(d.nextAttemptAt) - Date.now());
      if (wait <= 120_000) setTimeout(() => void this.attempt(eventId), wait + 50).unref();
    }
    return d;
  }

  /** Delivers every pending event whose retry time has come. Safe to call from several instances. */
  async sweep(limit = 50): Promise<{ attempted: number; delivered: number; stillPending: number; failed: number }> {
    if (!this.webhookEnabled) return { attempted: 0, delivered: 0, stillPending: 0, failed: 0 };
    const pending = (await this.store.list<OutboxRecord>(COL.events, { deliveryStatus: "PENDING" }, 500))
      .filter((r) => Date.parse(r.delivery.nextAttemptAt) <= Date.now())
      .sort((a, b) => a.event.seq - b.event.seq)
      .slice(0, limit);
    const out = { attempted: 0, delivered: 0, stillPending: 0, failed: 0 };
    for (const r of pending) {
      const d = await this.attempt(r.id);
      if (!d) continue;
      out.attempted++;
      if (d.status === "DELIVERED") out.delivered++;
      else if (d.status === "FAILED") out.failed++;
      else out.stillPending++;
    }
    return out;
  }

  async outbox(hospitalId: string, limit = 100) {
    const rows = await this.store.list<OutboxRecord>(COL.events, { hospitalId }, 1000);
    return rows
      .sort((a, b) => b.event.seq - a.event.seq)
      .slice(0, limit)
      .map((r) => ({ eventId: r.id, type: r.event.type, timestamp: r.event.timestamp, ...r.delivery }));
  }

  private async send(rec: OutboxRecord): Promise<Response> {
    const body = JSON.stringify(rec.event);
    const ts = Math.floor(Date.now() / 1000);
    const headers: Record<string, string> = {
      "content-type": "application/json",
      "user-agent": `clinova-spatial-service/${this.cfg.version}`,
      "x-clinova-event-id": rec.event.eventId,
      "x-clinova-event-type": rec.event.type,
      "x-clinova-delivery-attempt": String(rec.delivery.attempts),
      "x-clinova-timestamp": String(ts),
    };
    // Signature covers the timestamp and the exact body. Receivers should reject timestamps older than ~5 minutes.
    if (this.cfg.eventWebhookSecret) headers["x-clinova-signature"] = `v1=${createHmac("sha256", this.cfg.eventWebhookSecret).update(`${ts}.${body}`).digest("hex")}`;
    if (this.cfg.eventWebhookToken) headers.authorization = `Bearer ${this.cfg.eventWebhookToken}`;
    return fetch(this.cfg.eventWebhookUrl!, { method: "POST", headers, body, signal: AbortSignal.timeout(4000), redirect: "error" });
  }
}

export async function audit(store: Store, hospitalId: string, actor: string, action: string, entity: string, entityId: string, detail?: Record<string, unknown>) {
  const rec: AuditLog = { id: newId("aud"), hospitalId, actor, action, entity, entityId, at: nowIso(), detail };
  await store.set(COL.audit, rec.id, rec);
}
