import type { Config } from "../config/env.js";
import type { Store } from "../repositories/store.js";
import { COL } from "../repositories/store.js";
import type { AuditLog } from "../models/schemas.js";
import { log, newId, nowIso } from "../utils/util.js";

export type SpatialEventType =
  | "spatial.mapping.session.created"
  | "spatial.mapping.session.connected"
  | "spatial.mapping.progress"
  | "spatial.mapping.submitted"
  | "spatial.mapping.session.revoked"
  | "spatial.mapping.session.expired"
  | "spatial.route.validated"
  | "spatial.route.approved"
  | "spatial.route.rejected"
  | "spatial.route.published"
  | "spatial.route.rolledback"
  | "spatial.anchor.registered"
  | "spatial.route.blocked";

export interface SpatialEvent {
  seq: number;
  eventId: string;
  type: SpatialEventType;
  hospitalId: string;
  buildingId?: string;
  floorId?: string;
  timestamp: string;
  payload: Record<string, unknown>;
}

/**
 * The core CLINOVA backend owns the Socket.IO server. This service does not run a
 * competing one. Events go to (1) a short in-memory ring for polling and (2) an
 * optional webhook the core app can re-emit on its own `hospital:<id>` room.
 * Payloads never contain tokens, secrets or patient data.
 */
export class EventBus {
  private seq = 0;
  private ring: SpatialEvent[] = [];
  constructor(private cfg: Config) {}

  publish(type: SpatialEventType, hospitalId: string, scope: { buildingId?: string; floorId?: string }, payload: Record<string, unknown> = {}): SpatialEvent {
    const ev: SpatialEvent = { seq: ++this.seq, eventId: newId("evt"), type, hospitalId, ...scope, timestamp: nowIso(), payload };
    this.ring.push(ev);
    if (this.ring.length > 500) this.ring.shift();
    log("INFO", "spatial_event", { type, hospitalId, ...scope });
    if (this.cfg.eventWebhookUrl) {
      void fetch(this.cfg.eventWebhookUrl, {
        method: "POST",
        headers: { "content-type": "application/json", ...(this.cfg.eventWebhookToken ? { authorization: `Bearer ${this.cfg.eventWebhookToken}` } : {}) },
        body: JSON.stringify(ev),
        signal: AbortSignal.timeout(4000),
      }).catch((e) => log("WARNING", "event_webhook_failed", { type, error: e instanceof Error ? e.message : String(e) }));
    }
    return ev;
  }

  since(hospitalId: string, afterSeq: number, limit = 100): SpatialEvent[] {
    return this.ring.filter((e) => e.hospitalId === hospitalId && e.seq > afterSeq).slice(0, limit);
  }
}

export async function audit(store: Store, hospitalId: string, actor: string, action: string, entity: string, entityId: string, detail?: Record<string, unknown>) {
  const rec: AuditLog = { id: newId("aud"), hospitalId, actor, action, entity, entityId, at: nowIso(), detail };
  await store.set(COL.audit, rec.id, rec);
}
