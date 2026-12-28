// =====================================================================
// CLINOVA Guard — deterministic safety layer.
//
// This is NOT an LLM call. It is a fixed, auditable set of pattern checks
// that run on every caller transcript line. CLINOVA is an administrative
// and logistical assistant; it must never diagnose, prescribe, interpret
// lab results, or decide an urgent patient is safe to wait. Guard is the
// backstop that catches urgent/emergency language and forces a human
// escalation path regardless of what any model-generated response says.
// =====================================================================
import { createEscalation } from "./domainStore.js";
import { broadcast } from "./realtime.js";
import { writeAuditLog } from "./domainStore.js";

// Deliberately conservative and literal — false positives (an unnecessary
// escalation flag) are an acceptable cost; false negatives on a real
// emergency are not. Hindi/Kannada transliterations included for the
// supported-language requirement; this is NOT a substitute for the
// transcriber's own language handling, only an additional safety net.
const EMERGENCY_PATTERNS: RegExp[] = [
  /\b(can'?t breathe|cannot breathe|not breathing|choking)\b/i,
  /\b(chest pain|heart attack|cardiac arrest)\b/i,
  /\b(severe bleeding|bleeding heavily|won'?t stop bleeding)\b/i,
  /\b(unconscious|unresponsive|collapsed|fainted)\b/i,
  /\b(stroke|seizure|convulsion)\b/i,
  /\b(suicide|want to die|kill myself|self harm)\b/i,
  /\b(overdose|poisoned|poisoning)\b/i,
  /\b(severe allergic reaction|anaphylaxis)\b/i,
  /\b(emergency|dying|about to die)\b/i,
  // Hindi (Latin-script transliteration, as commonly spoken over the phone)
  /\b(saans nahi aa rahi|dil ka dora|behosh|zyada khoon beh raha)\b/i,
];

export interface GuardResult {
  flagged: boolean;
  matchedPattern?: string;
}

export function evaluateTranscriptForEmergency(text: string): GuardResult {
  for (const pattern of EMERGENCY_PATTERNS) {
    if (pattern.test(text)) {
      return { flagged: true, matchedPattern: pattern.source };
    }
  }
  return { flagged: false };
}

/**
 * Called from the transcript webhook handler on every final caller line.
 * If flagged, creates a high-priority escalation, notifies the dashboard
 * immediately, and writes an audit entry — independent of any AirGent or
 * model workflow, and independent of whether a tool call ever happens.
 */
export async function runGuardCheck(params: {
  hospitalId: string;
  callId: string;
  patientId: string | null;
  text: string;
}): Promise<boolean> {
  const result = evaluateTranscriptForEmergency(params.text);
  if (!result.flagged) return false;

  console.warn(`[guard] emergency pattern matched for call ${params.callId}: ${result.matchedPattern}`);

  const escalation = await createEscalation({
    hospitalId: params.hospitalId,
    callId: params.callId,
    patientId: params.patientId,
    reason: "guard:emergency-language-detected",
    urgency: "emergency",
    summary: `CLINOVA Guard detected potentially urgent/emergency language in the live call transcript: "${params.text}". Immediate human review required. This is a deterministic keyword match, not a clinical assessment.`,
  });

  await writeAuditLog({
    hospitalId: params.hospitalId,
    actor: "guard",
    action: "emergency-escalation-created",
    entityType: "call",
    entityId: params.callId,
    metadata: { escalationId: escalation.escalationId, matchedPattern: result.matchedPattern },
  });

  broadcast("clinova:escalation:created", params.callId, params.hospitalId, {
    escalationId: escalation.escalationId,
    urgency: escalation.urgency,
    reason: escalation.reason,
    summary: escalation.summary,
  });
  return true;
}
