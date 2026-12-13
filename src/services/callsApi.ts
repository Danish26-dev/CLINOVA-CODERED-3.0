// REST client for the backend's call-history endpoints. Used both for the
// initial dashboard load and for "fetch current calls" after a Socket.IO
// reconnection, per the recovery requirement (never rely on in-memory state
// alone for history).

export interface LiveCallSession {
  callId: string;
  assistantId: string | null;
  phoneNumberId: string | null;
  hospitalId: string;
  source: "VAPI_TWILIO";
  direction: "INBOUND";
  callerNumberMasked: string;
  status: "ringing" | "in-progress" | "completed" | "failed" | "unknown";
  startedAt: string | null;
  endedAt: string | null;
  durationSeconds: number | null;
  transcript: { speaker: "caller" | "assistant"; text: string; isFinal: boolean; timestamp: string }[];
  summary: string | null;
  endedReason: string | null;
  cost: number | null;
}

const API_BASE = import.meta.env.VITE_BACKEND_URL || "";

async function getJSON<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`${API_BASE}${path}`);
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null; // backend unreachable — callers must degrade gracefully, never throw into the UI
  }
}

export async function fetchRecentCalls(limit = 25): Promise<LiveCallSession[]> {
  const result = await getJSON<{ sessions: LiveCallSession[] }>(`/api/calls?limit=${limit}`);
  return result?.sessions ?? [];
}

export async function fetchActiveCalls(): Promise<LiveCallSession[]> {
  const result = await getJSON<{ sessions: LiveCallSession[] }>("/api/calls/active");
  return result?.sessions ?? [];
}
