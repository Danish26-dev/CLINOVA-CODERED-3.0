import { Router, type Request, type Response } from "express";
import { randomUUID } from "node:crypto";
import { isVapiWebhookBody, type VapiMessage } from "../types/vapi.js";
import { mapVapiStatus, type CallSessionRecord, type TranscriptLine } from "../types/call.js";
import { upsertCallSession, recordCallEvent, isFirestoreConfigured } from "../services/firestore.js";
import { broadcast } from "../services/realtime.js";
import { resolveHospitalId, maskPhoneNumber } from "../services/hospital.js";

export const vapiWebhookRouter = Router();

function requireBearerToken(req: Request, res: Response): boolean {
  const expected = process.env.VAPI_WEBHOOK_BEARER_TOKEN;
  if (!expected) {
    // Misconfiguration must be visible, not silently permissive.
    console.error("[vapi-webhook] VAPI_WEBHOOK_BEARER_TOKEN is not set — rejecting all webhook requests.");
    res.status(500).json({ error: "server_misconfigured" });
    return false;
  }
  const header = req.header("authorization") || "";
  const expectedHeader = `Bearer ${expected}`;
  if (header !== expectedHeader) {
    res.status(401).json({ error: "unauthorized" });
    return false;
  }
  return true;
}

/** Stable, deterministic ID for a webhook delivery, used to deduplicate exact
 *  repeat deliveries (Vapi, like most webhook senders, may retry on timeout).
 *  Falls back to a random ID only when there's genuinely nothing to key on. */
function deriveEventId(callId: string | undefined, message: VapiMessage): string {
  const parts = [callId ?? "no-call", message.type, message.timestamp ?? "", message.transcriptType ?? "", message.transcript ?? message.status ?? ""];
  return Buffer.from(parts.join("|")).toString("base64url").slice(0, 120);
}

export function registerVapiWebhookRoute(): void {
  // express.json() is applied at the app level (see index.ts) before this
  // router is mounted, so req.body is already a parsed object here.
  vapiWebhookRouter.post("/webhook", async (req: Request, res: Response) => {
    if (!requireBearerToken(req, res)) return;

    if (!isVapiWebhookBody(req.body)) {
      res.status(400).json({ error: "invalid_payload", detail: "expected { message: {...} }" });
      return;
    }

    const message = req.body.message;
    const callId = message.call?.id;

    // Acknowledge quickly for informational events even if callId is missing
    // (shouldn't happen per Vapi's docs, but we must not crash on it).
    if (!callId) {
      console.warn(`[vapi-webhook] received "${message.type}" with no call.id — acknowledging without persisting.`);
      res.status(200).json({ received: true });
      return;
    }

    const hospitalId = resolveHospitalId(message.call?.assistantId, message.call?.phoneNumberId);
    const eventId = deriveEventId(callId, message);

    try {
      if (isFirestoreConfigured()) {
        await recordCallEvent({
          eventId,
          callId,
          hospitalId,
          type: message.type,
          payloadSummary: summarisePayload(message),
        });
      }

      await handleMessage(callId, hospitalId, message);
    } catch (err) {
      // A Firestore error must not look like success, but it also shouldn't
      // make Vapi believe the call itself failed — log loudly, ack receipt.
      console.error(`[vapi-webhook] failed to process "${message.type}" for call ${callId}:`, err);
      res.status(200).json({ received: true, processingError: true });
      return;
    }

    res.status(200).json({ received: true });
  });
}

function summarisePayload(message: VapiMessage): Record<string, unknown> {
  // Deliberately exclude full transcript text / caller numbers from the
  // audit-event record's summary — the session document holds the real
  // (masked) data; event history is for delivery/debug tracing only.
  return {
    type: message.type,
    status: message.status,
    transcriptType: message.transcriptType,
    role: message.role,
    endedReason: message.endedReason,
  };
}

async function handleMessage(callId: string, hospitalId: string, message: VapiMessage): Promise<void> {
  switch (message.type) {
    case "status-update":
      await handleStatusUpdate(callId, hospitalId, message);
      return;
    case "transcript":
      await handleTranscript(callId, hospitalId, message);
      return;
    case "speech-update":
      await handleSpeechUpdate(callId, hospitalId, message);
      return;
    case "conversation-update":
      await handleConversationUpdate(callId, hospitalId, message);
      return;
    case "end-of-call-report":
      await handleEndOfCallReport(callId, hospitalId, message);
      return;
    case "hang":
      await handleProviderFailure(callId, hospitalId, message, "hang");
      return;
    default:
      if (message.type === "provider.failed") {
        await handleProviderFailure(callId, hospitalId, message, "provider.failed");
        return;
      }
      // tool-calls and any other message types are intentionally not handled
      // here: this MVP's assistant has no registered server-executed tools,
      // and fabricating a tool response would violate the "do not invent
      // tool responses" requirement. Acknowledge and move on.
      console.log(`[vapi-webhook] no handler for message type "${message.type}" — acknowledged, not processed.`);
  }
}

async function handleStatusUpdate(callId: string, hospitalId: string, message: VapiMessage): Promise<void> {
  const status = mapVapiStatus(message.status ?? message.call?.status);
  const patch: Partial<CallSessionRecord> = {
    assistantId: message.call?.assistantId ?? null,
    phoneNumberId: message.call?.phoneNumberId ?? null,
    hospitalId,
    source: "VAPI_TWILIO",
    direction: "INBOUND",
    status,
  };

  if (status === "ringing") {
    patch.callerNumberMasked = maskPhoneNumber(message.call?.customer?.number);
    patch.startedAt = message.call?.startedAt ?? new Date().toISOString();
  }

  if (isFirestoreConfigured()) {
    await upsertCallSession(callId, patch, { protectTerminalStatus: true });
  }

  const eventType = status === "ringing" ? "clinova:call:incoming" : status === "in-progress" ? "clinova:call:active" : "clinova:call:updated";
  broadcast(eventType, callId, hospitalId, { status, callerNumberMasked: patch.callerNumberMasked });
}

// Transcript dedup: Vapi sends repeated "partial" updates for the same
// utterance as the caller/assistant keeps speaking, then one "final". We only
// ever want ONE line per utterance in the persisted transcript array, so we
// replace the last line from the same speaker while it's still partial,
// instead of appending every partial as a new permanent row.
async function handleTranscript(callId: string, hospitalId: string, message: VapiMessage): Promise<void> {
  if (!message.transcript) return;
  const speaker: TranscriptLine["speaker"] = message.role === "assistant" ? "assistant" : "caller";
  const isFinal = message.transcriptType === "final";

  const line: TranscriptLine = {
    speaker,
    text: message.transcript,
    isFinal,
    timestamp: new Date().toISOString(),
  };

  if (isFirestoreConfigured()) {
    const { getCallSession } = await import("../services/firestore.js");
    const existing = await getCallSession(callId);
    const transcript = existing?.transcript ? [...existing.transcript] : [];
    const last = transcript[transcript.length - 1];
    if (last && last.speaker === speaker && !last.isFinal) {
      transcript[transcript.length - 1] = line; // replace the in-progress partial
    } else {
      transcript.push(line);
    }
    await upsertCallSession(callId, { hospitalId, transcript });
  }

  broadcast("clinova:transcript:updated", callId, hospitalId, { speaker, text: message.transcript, isFinal });
}

async function handleSpeechUpdate(callId: string, hospitalId: string, message: VapiMessage): Promise<void> {
  const speaking = message.speechStatus === "started";
  const who: "ASSISTANT_SPEAKING" | "LISTENING" = message.role === "assistant" && speaking ? "ASSISTANT_SPEAKING" : "LISTENING";
  broadcast("clinova:assistant:speaking", callId, hospitalId, { state: who });
}

async function handleConversationUpdate(callId: string, hospitalId: string, message: VapiMessage): Promise<void> {
  // We don't persist the raw conversation blob (transcript array already
  // covers the displayable history); this event mainly exists to let the
  // dashboard know a sync point occurred.
  broadcast("clinova:conversation:updated", callId, hospitalId, { messageCount: Array.isArray(message.conversation) ? message.conversation.length : 0 });
}

async function handleEndOfCallReport(callId: string, hospitalId: string, message: VapiMessage): Promise<void> {
  const patch: Partial<CallSessionRecord> = {
    hospitalId,
    status: "completed",
    endedAt: message.endedAt ?? new Date().toISOString(),
    durationSeconds: typeof message.durationSeconds === "number" ? message.durationSeconds : null,
    summary: message.summary ?? null,
    endedReason: message.endedReason ?? null,
    cost: typeof message.cost === "number" ? message.cost : null,
  };

  // Note: the dashboard already shows "completed" from the earlier
  // status-update ("ended") — this report only enriches the same record
  // with duration/summary/cost once it arrives, per the requirement that
  // the UI must not wait for this report to mark the call as ended.
  if (isFirestoreConfigured()) {
    await upsertCallSession(callId, patch); // final report always wins — no protectTerminalStatus needed, this IS the terminal write
  }

  broadcast("clinova:call:completed", callId, hospitalId, {
    durationSeconds: patch.durationSeconds,
    summary: patch.summary,
    endedReason: patch.endedReason,
  });
}

async function handleProviderFailure(callId: string, hospitalId: string, message: VapiMessage, reason: string): Promise<void> {
  const patch: Partial<CallSessionRecord> = {
    hospitalId,
    status: "failed",
    endedAt: new Date().toISOString(),
    endedReason: message.endedReason ?? reason,
  };
  if (isFirestoreConfigured()) {
    await upsertCallSession(callId, patch);
  }
  broadcast("clinova:call:failed", callId, hospitalId, { reason: patch.endedReason });
}
