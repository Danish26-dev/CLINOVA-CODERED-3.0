// =====================================================================
// Emergency call transfer to the hospital's escalation number.
//
// Deterministic, server-side: when CLINOVA Guard detects emergency language
// or Reception escalates with urgency "emergency"/"high", the server tells
// Vapi to transfer the live call (Vapi live call control: POST
// { type: "transfer" } to call.monitor.controlUrl). It doesn't depend on the
// model choosing a transfer tool.
//
// The controlUrl is a capability URL (it controls the call), so it is kept
// in memory only and never stored or logged.
// =====================================================================
import { getHospital, writeAuditLog } from "./domainStore.js";
import { upsertCallSession } from "./firestore.js";
import { broadcast } from "./realtime.js";

const controlUrls = new Map<string, { url: string; at: number }>();
const transferred = new Set<string>();
const E164 = /^\+\d{8,15}$/;

/** Remember a call's control URL from any webhook message (call.monitor.controlUrl). */
export function rememberControlUrl(callId: string, url: string | undefined | null): void {
  // Vapi control URLs are https; plain http is accepted only for a local test server.
  if (!url || !(/^https:\/\//.test(url) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(url))) return;
  controlUrls.set(callId, { url, at: Date.now() });
  // Keep the map small: drop entries older than 3 hours.
  if (controlUrls.size > 500) for (const [k, v] of controlUrls) if (Date.now() - v.at > 3 * 3600_000) controlUrls.delete(k);
}

export async function escalationNumber(hospitalId: string): Promise<string | null> {
  const hospital = await getHospital(hospitalId);
  const n = (hospital?.escalationContact || process.env.HOSPITAL_ESCALATION_CONTACT || "").replace(/[\s-]/g, "");
  return E164.test(n) ? n : null;
}

export type TransferResult = { ok: true } | { ok: false; reason: "already-transferred" | "no-escalation-number" | "no-control-url" | "vapi-rejected" | "network-error" };

/** Transfer the live call once. Safe to call from several triggers. */
export async function transferToEscalation(params: { callId: string; hospitalId: string; trigger: "guard" | "escalate_to_staff"; urgency: string }): Promise<TransferResult> {
  const { callId, hospitalId } = params;
  if (transferred.has(callId)) return { ok: false, reason: "already-transferred" };
  const number = await escalationNumber(hospitalId);
  if (!number) {
    console.error(`[transfer] no valid escalation number for ${hospitalId}; call ${callId} not transferred`);
    return { ok: false, reason: "no-escalation-number" };
  }
  const control = controlUrls.get(callId)?.url;
  if (!control) {
    console.error(`[transfer] no control URL for call ${callId} (assistant monitorPlan.controlEnabled must be true)`);
    await writeAuditLog({ hospitalId, actor: "transfer", action: "call-transfer-unavailable", entityType: "call", entityId: callId, metadata: { trigger: params.trigger, reason: "no-control-url" } });
    return { ok: false, reason: "no-control-url" };
  }
  transferred.add(callId);
  let result: TransferResult;
  try {
    const r = await fetch(control, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "transfer",
        destination: { type: "number", number },
        content: "I'm connecting you to the hospital's emergency desk right now. Please stay on the line.",
      }),
      signal: AbortSignal.timeout(6000),
    });
    result = r.ok ? { ok: true } : { ok: false, reason: "vapi-rejected" };
    if (!r.ok) console.error(`[transfer] Vapi rejected the transfer for call ${callId}: HTTP ${r.status} ${(await r.text().catch(() => "")).slice(0, 200)}`);
  } catch (err) {
    console.error(`[transfer] transfer request failed for call ${callId}:`, err instanceof Error ? err.message : err);
    result = { ok: false, reason: "network-error" };
  }
  if (!result.ok) transferred.delete(callId);
  const masked = `${number.slice(0, 3)}••••••${number.slice(-4)}`;
  await upsertCallSession(callId, { hospitalId, transferStatus: result.ok ? "requested" : "failed", transferredTo: masked });
  await writeAuditLog({ hospitalId, actor: "transfer", action: result.ok ? "call-transfer-requested" : "call-transfer-failed", entityType: "call", entityId: callId, metadata: { trigger: params.trigger, urgency: params.urgency, to: masked, ...(result.ok ? {} : { reason: result.reason }) } });
  broadcast("clinova:call:updated", callId, hospitalId, { transferStatus: result.ok ? "requested" : "failed", transferredTo: masked });
  console.log(`[transfer] call ${callId} → ${masked}: ${result.ok ? "requested" : `failed (${result.reason})`}`);
  return result;
}
