// REST client for the backend's live-operations endpoints. Used for the
// initial dashboard load and for resynchronising after a Socket.IO
// reconnection (never rely on in-memory socket state alone for history).

export type LiveCallStatus = "ringing" | "in-progress" | "completed" | "failed" | "unknown";

export interface LiveTranscriptLine {
  speaker: "caller" | "assistant";
  text: string;
  isFinal: boolean;
  timestamp: string;
}

export interface LiveToolActivity {
  toolCallId: string;
  toolName: string;
  status: "started" | "completed" | "failed";
  resultSummary: string | null;
  timestamp: string;
}

export interface CallIntelligence {
  patientIntent: string | null;
  requestedDepartment: string | null;
  appointmentPreference: string | null;
  newOrReturningPatient: "new" | "returning" | "unknown";
  requiredFollowUp: string | null;
  unresolvedQuestions: string[];
  administrativeTasks: string[];
  escalationIndicators: string[];
  summary: string;
}

export interface LiveCallSession {
  callId: string;
  assistantId: string | null;
  phoneNumberId: string | null;
  hospitalId: string;
  source: "VAPI_TWILIO";
  direction: "INBOUND";
  callerNumberMasked: string;
  status: LiveCallStatus;
  startedAt: string | null;
  endedAt: string | null;
  durationSeconds: number | null;
  transcript: LiveTranscriptLine[];
  summary: string | null;
  endedReason: string | null;
  cost: number | null;
  patientId?: string | null;
  language?: string | null;
  currentIntent?: string | null;
  escalationStatus?: "none" | "open" | "acknowledged" | "resolved";
  summaryStatus?: "pending" | "completed" | "failed";
  intelligence?: CallIntelligence | null;
  toolActivity?: LiveToolActivity[];
}

export type EscalationUrgency = "low" | "medium" | "high" | "emergency";

export interface LiveEscalation {
  escalationId: string;
  hospitalId: string;
  callId: string | null;
  patientId: string | null;
  reason: string;
  urgency: EscalationUrgency;
  summary: string;
  status: "open" | "acknowledged" | "resolved";
  assignedStaffId: string | null;
  createdAt: { _seconds: number } | string | null;
}

export type JourneyStage =
  | "initial-enquiry"
  | "identification"
  | "registration"
  | "appointment"
  | "arrival"
  | "consultation"
  | "diagnostics"
  | "billing"
  | "follow-up";

export interface LiveJourney {
  journeyId: string;
  patientId: string;
  currentStage: JourneyStage;
  currentIntent: string | null;
  appointmentId: string | null;
  pendingTasks: string[];
}

export interface CallEventRecord {
  eventId: string;
  type: string;
  receivedAt?: { _seconds: number } | string;
  payloadSummary?: Record<string, unknown>;
}

const API_BASE = import.meta.env.VITE_BACKEND_URL || "";

function headers(): HeadersInit {
  const token = typeof window !== "undefined" ? window.sessionStorage.getItem("clinova_staff_token") : null;
  return token ? { "x-clinova-staff-token": token } : {};
}

function withHospital(path: string, hospitalId: string | null): string {
  if (!hospitalId) return path;
  return `${path}${path.includes("?") ? "&" : "?"}hospitalId=${encodeURIComponent(hospitalId)}`;
}

async function getJSON<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`${API_BASE}${path}`, { headers: headers() });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null; // backend unreachable — callers degrade gracefully, never throw into the UI
  }
}

export async function fetchPublicConfig(): Promise<{ hospitalId: string } | null> {
  return getJSON<{ hospitalId: string }>("/api/config/public");
}

export async function fetchRecentCalls(hospitalId: string | null, limit = 25, cursor?: string): Promise<{ sessions: LiveCallSession[]; nextCursor: string | null }> {
  const q = `/api/calls?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
  const result = await getJSON<{ sessions: LiveCallSession[]; nextCursor: string | null }>(withHospital(q, hospitalId));
  return { sessions: result?.sessions ?? [], nextCursor: result?.nextCursor ?? null };
}

export async function fetchActiveCalls(hospitalId: string | null): Promise<LiveCallSession[]> {
  const result = await getJSON<{ sessions: LiveCallSession[] }>(withHospital("/api/calls/active", hospitalId));
  return result?.sessions ?? [];
}

export async function fetchCall(hospitalId: string | null, callId: string): Promise<LiveCallSession | null> {
  const result = await getJSON<{ session: LiveCallSession }>(withHospital(`/api/calls/${encodeURIComponent(callId)}`, hospitalId));
  return result?.session ?? null;
}

export async function fetchCallEvents(hospitalId: string | null, callId: string): Promise<CallEventRecord[]> {
  const result = await getJSON<{ events: CallEventRecord[] }>(withHospital(`/api/calls/${encodeURIComponent(callId)}/events`, hospitalId));
  return result?.events ?? [];
}

export async function fetchEscalations(hospitalId: string | null): Promise<LiveEscalation[]> {
  const result = await getJSON<{ escalations: LiveEscalation[] }>(withHospital("/api/escalations", hospitalId));
  return result?.escalations ?? [];
}

export async function fetchJourney(hospitalId: string | null, patientId: string): Promise<LiveJourney | null> {
  const result = await getJSON<{ journey: LiveJourney }>(withHospital(`/api/journeys/${encodeURIComponent(patientId)}`, hospitalId));
  return result?.journey ?? null;
}

export async function updateEscalation(hospitalId: string | null, escalationId: string, action: "acknowledge" | "resolve"): Promise<LiveEscalation | null> {
  try {
    const res = await fetch(`${API_BASE}${withHospital(`/api/escalations/${encodeURIComponent(escalationId)}`, hospitalId)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers() },
      body: JSON.stringify({ action, staffId: "command-staff" }),
    });
    if (!res.ok) return null;
    return ((await res.json()) as { escalation: LiveEscalation }).escalation;
  } catch {
    return null;
  }
}
