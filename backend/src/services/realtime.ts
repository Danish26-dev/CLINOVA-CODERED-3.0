import type { Server as SocketIOServer } from "socket.io";
import { randomUUID } from "node:crypto";

let io: SocketIOServer | null = null;

export function attachRealtimeServer(server: SocketIOServer): void {
  io = server;
}

export type ClinovaEventType =
  | "clinova:call:incoming"
  | "clinova:call:updated"
  | "clinova:call:active"
  | "clinova:transcript:updated"
  | "clinova:assistant:speaking"
  | "clinova:conversation:updated"
  | "clinova:tool:started"
  | "clinova:tool:completed"
  | "clinova:call:completed"
  | "clinova:call:failed"
  | "clinova:escalation:created"
  | "clinova:escalation:updated"
  | "clinova:journey:updated"
  | "clinova:navix:route"
  | "clinova:spatial:event"
  | "clinova:airgents:deployed"
  | "clinova:appointment:updated";

export interface ClinovaEventEnvelope<TPayload = Record<string, unknown>> {
  eventId: string;
  callId: string;
  hospitalId: string;
  timestamp: string;
  type: ClinovaEventType;
  payload: TPayload;
}

/** Room name for hospital-scoped broadcast. A client joins this room after
 *  announcing which hospital it's viewing (see index.ts connection handler),
 *  so one hospital's calls are never delivered to another hospital's
 *  dashboard session. */
export function hospitalRoom(hospitalId: string): string {
  return `hospital:${hospitalId}`;
}

/** Broadcasts one typed, sanitised event to clients subscribed to this
 *  hospital's room only (hospital-level isolation for live events). */
export function broadcast<TPayload = Record<string, unknown>>(
  type: ClinovaEventType,
  callId: string,
  hospitalId: string,
  payload: TPayload
): void {
  if (!io) return; // no realtime server attached yet (e.g. during tests) — never throw
  const envelope: ClinovaEventEnvelope<TPayload> = {
    eventId: randomUUID(),
    callId,
    hospitalId,
    timestamp: new Date().toISOString(),
    type,
    payload,
  };
  io.to(hospitalRoom(hospitalId)).emit(type, envelope);
}
