// =====================================================================
// Post-call intelligence. Runs AFTER the end-of-call-report webhook has
// already been acknowledged, so Vertex AI latency never blocks Vapi.
//
// Failure handling: the call session and transcript are persisted before
// this runs. If Vertex AI fails, only `summaryStatus` changes to "failed"
// — nothing already stored is lost, and POST /api/calls/:id/summary/retry
// re-runs this.
// =====================================================================
import { getCallSession, upsertCallSession } from "./firestore.js";
import { extractCallIntelligence, isVertexAiAvailable } from "./vertexAi.js";
import { upsertJourney, writeAuditLog } from "./domainStore.js";
import { broadcast } from "./realtime.js";

export async function runPostCallIntelligence(callId: string): Promise<{ ok: boolean; error?: string }> {
  const session = await getCallSession(callId);
  if (!session) return { ok: false, error: "call_not_found" };

  if (!isVertexAiAvailable()) {
    await upsertCallSession(callId, { summaryStatus: "failed" });
    return { ok: false, error: "vertex_ai_not_configured" };
  }

  const transcriptText = (session.transcript ?? [])
    .filter((l) => l.isFinal)
    .map((l) => `${l.speaker === "assistant" ? "Receptionist" : "Caller"}: ${l.text}`)
    .join("\n");

  const result = await extractCallIntelligence(transcriptText);
  if (!result.ok) {
    await upsertCallSession(callId, { summaryStatus: "failed" });
    console.error(`[post-call] intelligence failed for ${callId}: ${result.error}`);
    return { ok: false, error: result.error };
  }

  const data = result.data;
  await upsertCallSession(callId, {
    summaryStatus: "completed",
    intelligence: data as unknown as Record<string, unknown>,
    currentIntent: data.patientIntent,
    // The transcriber's own detection wins; otherwise use the model's reading.
    language: session.language ?? data.callerLanguage ?? null,
    // Prefer Vertex AI's structured summary; keep Vapi's own summary if present.
    summary: session.summary ?? data.summary,
  });

  if (session.patientId) {
    const pendingTasks = [...data.administrativeTasks, ...(data.requiredFollowUp ? [data.requiredFollowUp] : [])].slice(0, 10);
    // Intent and pending tasks are informational. The journey *stage* only
    // advances from tool-confirmed events (booking etc.), never from the
    // model's reading of the conversation.
    const journey = await upsertJourney(session.hospitalId, session.patientId, { currentIntent: data.patientIntent, pendingTasks });
    broadcast("clinova:journey:updated", callId, session.hospitalId, { patientId: session.patientId, currentStage: journey.currentStage, pendingTasks });
  }

  await writeAuditLog({
    hospitalId: session.hospitalId,
    actor: "vertex-ai",
    action: "call-intelligence-extracted",
    entityType: "call",
    entityId: callId,
    metadata: { escalationIndicators: data.escalationIndicators.length, unresolvedQuestions: data.unresolvedQuestions.length },
  });

  broadcast("clinova:call:completed", callId, session.hospitalId, {
    summary: session.summary ?? data.summary,
    summaryStatus: "completed",
    intelligence: data,
    language: session.language ?? data.callerLanguage ?? null,
  });
  return { ok: true };
}
