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
  | "clinova:escalation:created";

export interface ClinovaEventEnvelope<TPayload = Record<string, unknown>> {
  eventId: string;
  callId: string;
  hospitalId: string;
  timestamp: string;
  type: ClinovaEventType;
  payload: TPayload;
}

/** Broadcasts one typed, sanitised event to every connected CLINOVA Command client. */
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
  io.emit(type, envelope);
}
