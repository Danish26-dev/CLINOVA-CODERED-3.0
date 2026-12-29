// =====================================================================
// Internal call-session model. Mirrors the shape of the frontend's
// CallSession/CallEvent types (CLINOVA_LANDING/src/models/index.ts) so the
// two sides of the app agree on vocabulary, extended with the fields a
// real Vapi-backed call needs (assistantId, phoneNumberId, endedReason,
// cost, etc.) that the simulator-only frontend model didn't need yet.
// =====================================================================

export type CallStatus =
  | "ringing"
  | "in-progress"
  | "completed"
  | "failed"
  | "unknown";

export type TranscriptSpeaker = "caller" | "assistant";

export interface TranscriptLine {
  speaker: TranscriptSpeaker;
  text: string;
  isFinal: boolean;
  timestamp: string;
}

export interface ToolActivity {
  toolCallId: string;
  toolName: string;
  status: "started" | "completed" | "failed";
  resultSummary: string | null;
  timestamp: string;
}

export interface CallSessionRecord {
  callId: string; // Vapi call.id — the unique identifier for this session, end to end
  assistantId: string | null;
  phoneNumberId: string | null;
  hospitalId: string;

  source: "VAPI_TWILIO";
  direction: "INBOUND";

  callerNumberMasked: string;
  /** Full caller number from telephony (Twilio via Vapi). Server-side only —
   *  stripped from every REST response and socket payload (see
   *  services/sanitize.ts). Used as the trusted identity anchor for tools. */
  callerNumberProtected?: string | null;
  patientId?: string | null;
  language?: string | null;
  currentIntent?: string | null;
  escalationStatus?: "none" | "open" | "acknowledged" | "resolved";
  /** Set once CLINOVA Guard has raised an emergency escalation for this call. */
  guardTriggered?: boolean;
  /** Emergency transfer to the hospital escalation number (masked). */
  transferStatus?: "requested" | "failed";
  transferredTo?: string | null;
  summaryStatus?: "pending" | "completed" | "failed";
  intelligence?: Record<string, unknown> | null;
  toolActivity?: ToolActivity[];
  status: CallStatus;

  startedAt: string | null;
  endedAt: string | null;
  durationSeconds: number | null;

  transcript: TranscriptLine[];
  summary: string | null;
  endedReason: string | null;
  cost: number | null;

  // internal bookkeeping for idempotency / out-of-order protection — never
  // surfaced to the frontend as-is
  lastEventTimestamp: number;

  createdAt: unknown; // Firestore server timestamp on write
  updatedAt: unknown; // Firestore server timestamp on write
}

export interface CallEventRecord {
  eventId: string;
  callId: string;
  hospitalId: string;
  type: string;
  payloadSummary: Record<string, unknown>;
}

/** Status values actually observed from Vapi, mapped to our internal enum.
 *  Anything unrecognised maps to "unknown" rather than throwing, since Vapi
 *  may add new provider statuses we haven't seen yet. */
export function mapVapiStatus(raw: string | undefined | null): CallStatus {
  switch (raw) {
    case "queued":
    case "ringing":
      return "ringing";
    case "in-progress":
      return "in-progress";
    case "forwarding":
      return "in-progress";
    case "ended":
      return "completed";
    default:
      return "unknown";
  }
}

/** A terminal status (completed/failed) must never be overwritten by a later,
 *  out-of-order "ringing"/"in-progress" event for the same call. */
export function isTerminalStatus(status: CallStatus): boolean {
  return status === "completed" || status === "failed";
}
