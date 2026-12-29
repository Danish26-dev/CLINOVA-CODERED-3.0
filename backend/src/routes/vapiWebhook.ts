import { Router, type Request, type Response } from "express";
import { timingSafeEqual } from "node:crypto";
import { isVapiWebhookBody, type VapiMessage, type VapiToolCall } from "../types/vapi.js";
import { mapVapiStatus, type CallSessionRecord } from "../types/call.js";
import {
  upsertCallSession,
  recordCallEvent,
  isFirestoreConfigured,
  getCallSession,
  appendFinalTranscriptLine,
  recordToolActivity,
} from "../services/firestore.js";
import { broadcast } from "../services/realtime.js";
import { resolveHospitalId, maskPhoneNumber } from "../services/hospital.js";
import { findPatientByPhone, getStoredToolResult, storeToolResult, writeAuditLog } from "../services/domainStore.js";
import { executeTool } from "../services/tools.js";
import { runGuardCheck } from "../services/guard.js";
import { runPostCallIntelligence } from "../services/postCall.js";
import { rememberControlUrl, transferToEscalation } from "../services/callTransfer.js";

export const vapiWebhookRouter = Router();

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/**
 * Vapi authenticates server webhooks with a Custom Credential configured in
 * the Vapi dashboard (Integrations -> Server Configuration), referenced by
 * the assistant's server.credentialId. The two Bearer-Token credential
 * shapes Vapi documents are accepted:
 *   - Authorization: Bearer <token>   (default)
 *   - X-Vapi-Secret: <token>          (legacy inline-secret behaviour)
 * The token is a server-side secret held by Vapi and Secret Manager; it is
 * never in the frontend bundle. Comparison is constant-time.
 */
function requireVapiAuth(req: Request, res: Response): boolean {
  const expected = process.env.VAPI_WEBHOOK_BEARER_TOKEN;
  if (!expected) {
    console.error("[vapi-webhook] VAPI_WEBHOOK_BEARER_TOKEN is not set — rejecting all webhook requests.");
    res.status(500).json({ error: "server_misconfigured" });
    return false;
  }
  const auth = req.header("authorization") || "";
  const legacy = req.header("x-vapi-secret") || "";
  const ok = (auth.startsWith("Bearer ") && safeEqual(auth.slice(7), expected)) || (legacy !== "" && safeEqual(legacy, expected));
  if (!ok) {
    res.status(401).json({ error: "unauthorized" });
    return false;
  }
  return true;
}

/** Stable ID for a webhook delivery, so exact retries dedupe in call_events. */
function deriveEventId(callId: string, message: VapiMessage): string {
  const toolIds = message.toolCallList?.map((t) => t.id).join(",") ?? "";
  const parts = [callId, message.type, message.timestamp ?? "", message.transcriptType ?? "", message.role ?? "", message.transcript ?? message.status ?? "", toolIds];
  return Buffer.from(parts.join("|")).toString("base64url").slice(0, 120);
}

function summarisePayload(message: VapiMessage): Record<string, unknown> {
  // No transcript text or caller numbers in the event log — the session
  // document holds those; this collection is delivery tracing only.
  return {
    type: message.type,
    status: message.status,
    transcriptType: message.transcriptType,
    role: message.role,
    endedReason: message.endedReason,
    toolNames: message.toolCallList?.map((t) => t.function?.name),
  };
}

export function registerVapiWebhookRoute(): void {
  vapiWebhookRouter.post("/webhook", async (req: Request, res: Response) => {
    if (!requireVapiAuth(req, res)) return;

    if (!isVapiWebhookBody(req.body)) {
      res.status(400).json({ error: "invalid_payload", detail: "expected { message: {...} }" });
      return;
    }

    const message = req.body.message;
    const callId = message.call?.id;
    if (!callId) {
      console.warn(`[vapi-webhook] "${message.type}" with no call.id — acknowledged without persisting.`);
      if (message.type === "tool-calls") {
        res.status(200).json({ results: (message.toolCallList ?? []).map((t) => ({ toolCallId: t.id, error: "No call context — cannot run this action." })) });
        return;
      }
      res.status(200).json({ received: true });
      return;
    }

    if (!isFirestoreConfigured()) {
      console.error("[vapi-webhook] Firestore unavailable — cannot persist.");
      if (message.type === "tool-calls") {
        res.status(200).json({ results: (message.toolCallList ?? []).map((t) => ({ toolCallId: t.id, error: "The hospital system is unavailable right now." })) });
        return;
      }
      res.status(200).json({ received: true, processingError: true });
      return;
    }

    const hospitalId = resolveHospitalId(message.call?.assistantId, message.call?.phoneNumberId);
    rememberControlUrl(callId, message.call?.monitor?.controlUrl);

    try {
      await recordCallEvent({ eventId: deriveEventId(callId, message), callId, hospitalId, type: message.type, payloadSummary: summarisePayload(message) });

      // tool-calls is the one synchronous request/response message: Vapi
      // waits for the results array, so it's handled and answered inline.
      if (message.type === "tool-calls") {
        const results = await handleToolCalls(callId, hospitalId, message);
        res.status(200).json({ results });
        return;
      }

      if (message.type === "end-of-call-report") {
        await handleEndOfCallReport(callId, hospitalId, message);
        // Acknowledge first; Vertex AI summarisation runs afterwards.
        res.status(200).json({ received: true });
        runPostCallIntelligence(callId).catch((err) => console.error(`[post-call] ${callId}:`, err));
        return;
      }

      await handleMessage(callId, hospitalId, message);
    } catch (err) {
      console.error(`[vapi-webhook] failed to process "${message.type}" for call ${callId}:`, err instanceof Error ? err.message : err);
      if (!res.headersSent) res.status(200).json({ received: true, processingError: true });
      return;
    }

    if (!res.headersSent) res.status(200).json({ received: true });
  });
}

async function handleMessage(callId: string, hospitalId: string, message: VapiMessage): Promise<void> {
  switch (message.type) {
    case "status-update":
      return handleStatusUpdate(callId, hospitalId, message);
    case "transcript":
    case 'transcript[transcriptType="final"]':
      return handleTranscript(callId, hospitalId, message);
    case "speech-update":
      return handleSpeechUpdate(callId, hospitalId, message);
    case "conversation-update":
      broadcast("clinova:conversation:updated", callId, hospitalId, { messageCount: Array.isArray(message.conversation) ? message.conversation.length : 0 });
      return;
    case "hang":
      // A delay notification, not a failure — the call is still live.
      broadcast("clinova:call:updated", callId, hospitalId, { notice: "assistant-delayed" });
      return;
    case "provider.failed":
      // Vapi may have installed a fallback provider and the call continues;
      // the real outcome arrives via status-update / end-of-call-report.
      console.warn(`[vapi-webhook] provider.failed on call ${callId}: component=${message.component ?? "?"} fallback=${message.fallback ? "installed" : "none"}`);
      broadcast("clinova:call:updated", callId, hospitalId, { notice: message.fallback ? "provider-fallback" : "provider-failed" });
      return;
    case "language-change-detected":
      if (message.language) {
        await upsertCallSession(callId, { hospitalId, language: message.language });
        broadcast("clinova:call:updated", callId, hospitalId, { language: message.language });
      }
      return;
    default:
      console.log(`[vapi-webhook] no handler for "${message.type}" — acknowledged.`);
  }
}

/** Ensures the session has the trusted caller number + resolved patient. */
async function ensureCallerContext(callId: string, hospitalId: string, message: VapiMessage): Promise<CallSessionRecord | null> {
  const existing = await getCallSession(callId);
  const number = message.call?.customer?.number ?? existing?.callerNumberProtected ?? null;
  if (existing?.callerNumberProtected || !number) return existing;
  const patient = await findPatientByPhone(hospitalId, number);
  await upsertCallSession(callId, {
    hospitalId,
    callerNumberProtected: number,
    callerNumberMasked: maskPhoneNumber(number),
    patientId: patient?.patientId ?? existing?.patientId ?? null,
  });
  return getCallSession(callId);
}

async function handleStatusUpdate(callId: string, hospitalId: string, message: VapiMessage): Promise<void> {
  const status = mapVapiStatus(message.status ?? message.call?.status);
  const number = message.call?.customer?.number ?? null;
  const patch: Partial<CallSessionRecord> = {
    assistantId: message.call?.assistantId ?? null,
    phoneNumberId: message.call?.phoneNumberId ?? null,
    hospitalId,
    source: "VAPI_TWILIO",
    direction: "INBOUND",
    status,
  };
  if (number) {
    patch.callerNumberProtected = number;
    patch.callerNumberMasked = maskPhoneNumber(number);
    const patient = await findPatientByPhone(hospitalId, number);
    if (patient) patch.patientId = patient.patientId;
  }
  if (status === "ringing" || status === "in-progress") {
    const existing = await getCallSession(callId);
    if (!existing?.startedAt) patch.startedAt = message.call?.startedAt ?? new Date().toISOString();
    if (!existing) patch.escalationStatus = "none";
  }
  if (status === "completed" && message.call?.endedReason) {
    patch.endedReason = message.call.endedReason;
    if (isFailureReason(message.call.endedReason)) patch.status = "failed";
  }

  await upsertCallSession(callId, patch, { protectTerminalStatus: true });

  // Broadcast the status Firestore actually holds: a late, out-of-order
  // "ringing" for a finished call must not reappear on the dashboard as a
  // new incoming call.
  const stored = await getCallSession(callId);
  const finalStatus = stored?.status ?? patch.status ?? status;
  const eventType =
    finalStatus === "ringing" ? "clinova:call:incoming" : finalStatus === "in-progress" ? "clinova:call:active" : finalStatus === "completed" ? "clinova:call:completed" : finalStatus === "failed" ? "clinova:call:failed" : "clinova:call:updated";
  broadcast(eventType, callId, hospitalId, { status: finalStatus, callerNumberMasked: patch.callerNumberMasked, patientId: patch.patientId ?? null, startedAt: patch.startedAt, reason: patch.endedReason });
}

/** Vapi ended reasons that mean the call itself failed (provider/pipeline
 *  errors, telephony failures) rather than ending normally. */
function isFailureReason(reason: string | null | undefined): boolean {
  return !!reason && /error|failed|fault|unavailable/i.test(reason);
}

async function handleTranscript(callId: string, hospitalId: string, message: VapiMessage): Promise<void> {
  if (!message.transcript) return;
  const speaker = message.role === "assistant" ? "assistant" : "caller";
  const isFinal = message.transcriptType === "final" || message.type === 'transcript[transcriptType="final"]';
  const timestamp = new Date().toISOString();

  // Partials: live broadcast only (the dashboard replaces the in-progress line).
  if (!isFinal) {
    broadcast("clinova:transcript:updated", callId, hospitalId, { speaker, text: message.transcript, isFinal: false, timestamp });
    return;
  }

  const appended = await appendFinalTranscriptLine(callId, hospitalId, { speaker, text: message.transcript, timestamp });
  broadcast("clinova:transcript:updated", callId, hospitalId, { speaker, text: message.transcript, isFinal: true, timestamp });

  // Persist the transcriber-reported language of the caller's speech.
  const language = Array.isArray(message.detectedLanguages) && message.detectedLanguages.length ? message.detectedLanguages.join("+") : null;
  if (speaker === "caller" && language) {
    await upsertCallSession(callId, { hospitalId, language });
    broadcast("clinova:call:updated", callId, hospitalId, { language });
  }

  // CLINOVA Guard runs on every new final caller line, independent of any
  // tool call or model decision.
  if (appended && speaker === "caller") {
    const session = await ensureCallerContext(callId, hospitalId, message);
    if (!session?.guardTriggered) {
      const flagged = await runGuardCheck({ hospitalId, callId, patientId: session?.patientId ?? null, text: message.transcript });
      if (flagged) {
        await upsertCallSession(callId, { escalationStatus: "open", guardTriggered: true });
        // Emergency language: connect the caller to the hospital's escalation number now.
        await transferToEscalation({ callId, hospitalId, trigger: "guard", urgency: "emergency" });
      }
    }
  }
}

async function handleSpeechUpdate(callId: string, hospitalId: string, message: VapiMessage): Promise<void> {
  const started = message.speechStatus === "started";
  const state = message.role === "assistant" && started ? "ASSISTANT_SPEAKING" : message.role === "user" && started ? "USER_SPEAKING" : "LISTENING";
  broadcast("clinova:assistant:speaking", callId, hospitalId, { state });
}

function parseArgs(args: VapiToolCall["function"]["arguments"]): unknown {
  if (typeof args === "string") {
    try {
      return JSON.parse(args);
    } catch {
      return {};
    }
  }
  return args ?? {};
}

async function handleToolCalls(callId: string, hospitalId: string, message: VapiMessage): Promise<Array<{ toolCallId: string; result?: string; error?: string }>> {
  const session = await ensureCallerContext(callId, hospitalId, message);
  const ctx = { callId, hospitalId, callerNumber: session?.callerNumberProtected ?? message.call?.customer?.number ?? null };
  const results: Array<{ toolCallId: string; result?: string; error?: string }> = [];

  for (const call of message.toolCallList ?? []) {
    const name = call.function?.name ?? "unknown";

    // Idempotency: a retried delivery returns the stored outcome instead of
    // executing again (prevents a duplicate booking on retry).
    const stored = await getStoredToolResult(call.id);
    if (stored) {
      results.push(stored.ok ? { toolCallId: call.id, result: stored.output } : { toolCallId: call.id, error: stored.output });
      continue;
    }

    const startedAt = new Date().toISOString();
    await recordToolActivity(callId, { toolCallId: call.id, toolName: name, status: "started", resultSummary: null, timestamp: startedAt });
    broadcast("clinova:tool:started", callId, hospitalId, { toolCallId: call.id, toolName: name });

    const outcome = await executeTool(name, ctx, parseArgs(call.function?.arguments));

    await storeToolResult({ toolCallId: call.id, callId, hospitalId, toolName: name, ok: outcome.ok, output: outcome.message });
    await recordToolActivity(callId, { toolCallId: call.id, toolName: name, status: outcome.ok ? "completed" : "failed", resultSummary: outcome.message, timestamp: new Date().toISOString() });
    if (outcome.patientId && !session?.patientId) await upsertCallSession(callId, { patientId: outcome.patientId });
    if (name === "escalate_to_staff" && outcome.ok) {
      await upsertCallSession(callId, { escalationStatus: "open" });
      const urgency = String((parseArgs(call.function?.arguments) as { urgency?: string }).urgency ?? "");
      // Urgent escalations are handed to a person: transfer the live call (after this reply is sent).
      if (urgency === "emergency" || urgency === "high") setTimeout(() => void transferToEscalation({ callId, hospitalId, trigger: "escalate_to_staff", urgency }).catch((e) => console.error("[transfer]", e)), 300);
    }

    await writeAuditLog({ hospitalId, actor: `vapi-tool:${name}`, action: outcome.ok ? "tool-executed" : "tool-failed", entityType: "call", entityId: callId, metadata: { toolCallId: call.id } });
    broadcast("clinova:tool:completed", callId, hospitalId, { toolCallId: call.id, toolName: name, ok: outcome.ok, result: outcome.message });

    results.push(outcome.ok ? { toolCallId: call.id, result: outcome.message } : { toolCallId: call.id, error: outcome.message });
  }
  return results;
}

async function handleEndOfCallReport(callId: string, hospitalId: string, message: VapiMessage): Promise<void> {
  const existing = await getCallSession(callId);
  const patch: Partial<CallSessionRecord> = {
    hospitalId,
    status: isFailureReason(message.endedReason) ? "failed" : "completed",
    endedAt: message.endedAt ?? new Date().toISOString(),
    durationSeconds: typeof message.durationSeconds === "number" ? message.durationSeconds : existing?.durationSeconds ?? null,
    summary: message.summary ?? existing?.summary ?? null,
    endedReason: message.endedReason ?? existing?.endedReason ?? null,
    cost: typeof message.cost === "number" ? message.cost : null,
    summaryStatus: "pending",
  };
  if (message.call?.customer?.number && !existing?.callerNumberProtected) {
    patch.callerNumberProtected = message.call.customer.number;
    patch.callerNumberMasked = maskPhoneNumber(message.call.customer.number);
  }

  // Backfill the transcript from the report's artifact if live transcript
  // events weren't delivered (e.g. transcript not in the assistant's
  // serverMessages). Only when nothing was captured live.
  if ((!existing?.transcript || existing.transcript.length === 0) && Array.isArray(message.artifact?.messages)) {
    const lines = (message.artifact!.messages as Array<{ role?: string; message?: string }>)
      .filter((m) => (m.role === "user" || m.role === "bot" || m.role === "assistant") && typeof m.message === "string" && m.message.trim())
      .map((m) => ({ speaker: (m.role === "user" ? "caller" : "assistant") as "caller" | "assistant", text: m.message as string, isFinal: true, timestamp: new Date().toISOString() }));
    if (lines.length) patch.transcript = lines;
  }

  await upsertCallSession(callId, patch);
  broadcast("clinova:call:completed", callId, hospitalId, { durationSeconds: patch.durationSeconds, summary: patch.summary, endedReason: patch.endedReason, summaryStatus: "pending" });
}


