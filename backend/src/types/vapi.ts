// =====================================================================
// Vapi server-webhook payload types.
//
// Vapi's webhook body is always shaped { message: {...} }, but the fields
// inside `message` vary a lot by `message.type`. We deliberately do NOT
// assume every field exists — every access below is optional-chained and
// validated before use. This file only models the subset of fields this
// MVP actually reads; it is not a complete Vapi SDK type definition.
// =====================================================================

export type VapiMessageType =
  | "status-update"
  | "transcript"
  | "conversation-update"
  | "speech-update"
  | "end-of-call-report"
  | "hang"
  | "tool-calls"
  | string; // Vapi may send other message types we don't currently handle; never throw on unknown types.

export interface VapiCall {
  id?: string;
  assistantId?: string;
  phoneNumberId?: string;
  status?: string;
  endedReason?: string;
  startedAt?: string;
  endedAt?: string;
  customer?: {
    number?: string;
  };
  /** Live call control (controlUrl) and listen URLs. Capability URLs: never log or store. */
  monitor?: {
    controlUrl?: string;
    listenUrl?: string;
  };
}

/** One entry of message.toolCallList (Vapi "tool-calls" server message).
 *  `function.arguments` arrives as an already-parsed object per Vapi's
 *  docs, but is accepted as a JSON string too, defensively. */
export interface VapiToolCall {
  id: string;
  type?: string;
  function: {
    name: string;
    arguments?: Record<string, unknown> | string;
  };
}

export interface VapiArtifact {
  transcript?: string;
  messages?: unknown[];
}

export interface VapiMessage {
  type: VapiMessageType;
  call?: VapiCall;
  timestamp?: number;

  // status-update
  status?: string;

  // transcript
  role?: "user" | "assistant" | string;
  transcript?: string;
  transcriptType?: "partial" | "final" | string;

  // speech-update
  speechStatus?: string; // "started" | "stopped" (role indicates who)

  // conversation-update
  conversation?: unknown[];

  // end-of-call-report
  endedReason?: string;
  summary?: string;
  durationSeconds?: number;
  startedAt?: string;
  endedAt?: string;
  artifact?: VapiArtifact;
  cost?: number;

  // tool-calls
  toolCallList?: VapiToolCall[];

  // provider.failed
  component?: string;
  fallback?: unknown;

  // final caller transcripts: languages reported by the transcriber
  detectedLanguages?: string[];
  // language-change-detected
  language?: string;

  // provider failure (surfaces via status-update with status "failed", or a
  // dedicated message depending on Vapi account config — handled defensively)
  error?: unknown;
}

export interface VapiWebhookBody {
  message: VapiMessage;
}

export function isVapiWebhookBody(body: unknown): body is VapiWebhookBody {
  return (
    typeof body === "object" &&
    body !== null &&
    "message" in body &&
    typeof (body as { message?: unknown }).message === "object" &&
    (body as { message?: unknown }).message !== null
  );
}
