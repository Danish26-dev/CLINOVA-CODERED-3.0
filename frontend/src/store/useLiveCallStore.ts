import { create } from "zustand";
import { getRealtimeSocket } from "../services/realtimeClient";
import {
  fetchPublicConfig,
  fetchRecentCalls,
  fetchActiveCalls,
  fetchCall,
  fetchCallEvents,
  fetchEscalations,
  fetchJourney,
  updateEscalation,
  type LiveCallSession,
  type LiveEscalation,
  type LiveJourney,
  type CallEventRecord,
  type LiveToolActivity,
} from "../services/callsApi";

// =====================================================================
// LIVE VAPI CALL STORE
//
// Every session here comes from the backend's Vapi webhook handler, via
// Socket.IO events or REST resync — nothing is simulated. Kept separate
// from useCallStore (the simulator) so the two can never be confused.
// =====================================================================

type AssistantState = "ASSISTANT_SPEAKING" | "USER_SPEAKING" | "LISTENING";

interface Envelope<T = Record<string, unknown>> {
  callId: string;
  hospitalId: string;
  timestamp: string;
  payload: T;
}

interface LiveCallState {
  hospitalId: string | null;
  sessions: LiveCallSession[];
  escalations: LiveEscalation[];
  journeys: Record<string, LiveJourney>;
  assistantState: Record<string, AssistantState>;
  selectedCallId: string | null;
  selectedEvents: CallEventRecord[];
  historyCursor: string | null;
  connectionStatus: "connecting" | "connected" | "disconnected";
  hasLoadedOnce: boolean;
  lastSyncAt: string | null;

  initialize: () => void;
  refreshFromServer: () => Promise<void>;
  loadMoreHistory: () => Promise<void>;
  selectCall: (callId: string | null) => Promise<void>;
  actOnEscalation: (escalationId: string, action: "acknowledge" | "resolve") => Promise<void>;
}

function shell(callId: string, hospitalId: string): LiveCallSession {
  return {
    callId,
    assistantId: null,
    phoneNumberId: null,
    hospitalId,
    source: "VAPI_TWILIO",
    direction: "INBOUND",
    callerNumberMasked: "+•• ••• •••",
    status: "ringing",
    startedAt: new Date().toISOString(),
    endedAt: null,
    durationSeconds: null,
    transcript: [],
    summary: null,
    endedReason: null,
    cost: null,
    toolActivity: [],
  };
}

/** Firestore only has the fields that events have written so far — a call
 *  that has just started has no transcript or toolActivity yet. Fill the
 *  defaults the UI relies on. */
function normalize(s: LiveCallSession): LiveCallSession {
  return { ...s, transcript: Array.isArray(s.transcript) ? s.transcript : [], toolActivity: Array.isArray(s.toolActivity) ? s.toolActivity : [] };
}

function clean<T extends object>(patch: T): Partial<T> {
  return Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as Partial<T>;
}

function upsert(sessions: LiveCallSession[], callId: string, hospitalId: string, patch: Partial<LiveCallSession>): LiveCallSession[] {
  const existing = sessions.find((s) => s.callId === callId);
  if (!existing) return [normalize({ ...shell(callId, hospitalId), ...clean(patch) }), ...sessions];
  return sessions.map((s) => (s.callId === callId ? normalize({ ...s, ...clean(patch) }) : s));
}

export const useLiveCallStore = create<LiveCallState>((set, get) => {
  let initialized = false;

  const loadJourney = async (patientId: string | null | undefined) => {
    if (!patientId) return;
    const journey = await fetchJourney(get().hospitalId, patientId);
    if (journey) set({ journeys: { ...get().journeys, [patientId]: journey } });
  };

  return {
    hospitalId: null,
    sessions: [],
    escalations: [],
    journeys: {},
    assistantState: {},
    selectedCallId: null,
    selectedEvents: [],
    historyCursor: null,
    connectionStatus: "connecting",
    hasLoadedOnce: false,
    lastSyncAt: null,

    refreshFromServer: async () => {
      if (!get().hospitalId) {
        const config = await fetchPublicConfig();
        if (config?.hospitalId) set({ hospitalId: config.hospitalId });
      }
      const hospitalId = get().hospitalId;
      const [recent, active, escalations] = await Promise.all([fetchRecentCalls(hospitalId, 25), fetchActiveCalls(hospitalId), fetchEscalations(hospitalId)]);
      const byId = new Map<string, LiveCallSession>();
      recent.sessions.forEach((s) => byId.set(s.callId, normalize(s)));
      active.forEach((s) => byId.set(s.callId, normalize(s))); // active list is the freshest
      set({ sessions: Array.from(byId.values()), escalations, historyCursor: recent.nextCursor, hasLoadedOnce: true, lastSyncAt: new Date().toISOString() });
      const selected = get().selectedCallId;
      if (selected) {
        const s = byId.get(selected);
        if (s) loadJourney(s.patientId);
      }
    },

    loadMoreHistory: async () => {
      const cursor = get().historyCursor;
      if (!cursor) return;
      const page = await fetchRecentCalls(get().hospitalId, 25, cursor);
      const known = new Set(get().sessions.map((s) => s.callId));
      set({ sessions: [...get().sessions, ...page.sessions.filter((s) => !known.has(s.callId)).map(normalize)], historyCursor: page.nextCursor });
    },

    selectCall: async (callId) => {
      set({ selectedCallId: callId, selectedEvents: [] });
      if (!callId) return;
      const hospitalId = get().hospitalId;
      const [session, events] = await Promise.all([fetchCall(hospitalId, callId), fetchCallEvents(hospitalId, callId)]);
      if (session) set({ sessions: upsert(get().sessions, callId, session.hospitalId, session) });
      set({ selectedEvents: events });
      loadJourney(session?.patientId);
    },

    actOnEscalation: async (escalationId, action) => {
      const updated = await updateEscalation(get().hospitalId, escalationId, action);
      if (updated)
        set({
          escalations: get().escalations.map((e) => (e.escalationId === escalationId ? { ...e, ...updated } : e)),
          sessions: get().sessions.map((s) => (s.callId === updated.callId ? { ...s, escalationStatus: updated.status } : s)),
        });
    },

    initialize: () => {
      if (initialized) return;
      initialized = true;
      const socket = getRealtimeSocket();

      socket.on("connect", async () => {
        set({ connectionStatus: "connected" });
        if (!get().hospitalId) {
          const config = await fetchPublicConfig();
          if (config?.hospitalId) set({ hospitalId: config.hospitalId });
        }
        socket.emit("hospital:subscribe", get().hospitalId);
        // Resync on every (re)connect instead of trusting events missed while disconnected.
        get().refreshFromServer();
      });
      socket.on("disconnect", () => set({ connectionStatus: "disconnected" }));

      const patchCall = (env: Envelope<Partial<LiveCallSession>>, extra: Partial<LiveCallSession> = {}) =>
        set({ sessions: upsert(get().sessions, env.callId, env.hospitalId, { ...env.payload, ...extra }) });

      socket.on("clinova:call:incoming", (env: Envelope<Partial<LiveCallSession>>) => patchCall(env, { status: "ringing" }));
      socket.on("clinova:call:active", (env: Envelope<Partial<LiveCallSession>>) => patchCall(env, { status: "in-progress" }));
      socket.on("clinova:call:updated", (env: Envelope<Partial<LiveCallSession>>) => patchCall(env));
      socket.on("clinova:call:completed", (env: Envelope<Partial<LiveCallSession>>) => {
        patchCall(env, { status: "completed" });
        const { [env.callId]: _removed, ...rest } = get().assistantState;
        set({ assistantState: rest });
      });
      socket.on("clinova:call:failed", (env: Envelope<{ reason?: string }>) =>
        set({ sessions: upsert(get().sessions, env.callId, env.hospitalId, { status: "failed", endedReason: env.payload.reason ?? null }) })
      );

      socket.on("clinova:transcript:updated", (env: Envelope<{ speaker: "caller" | "assistant"; text: string; isFinal: boolean; timestamp?: string }>) => {
        const line = { ...env.payload, timestamp: env.payload.timestamp ?? env.timestamp };
        const sessions = upsert(get().sessions, env.callId, env.hospitalId, {});
        set({
          sessions: sessions.map((s) => {
            if (s.callId !== env.callId) return s;
            const transcript = [...s.transcript];
            const last = transcript[transcript.length - 1];
            // Replace the in-progress partial from the same speaker; append otherwise.
            if (last && last.speaker === line.speaker && !last.isFinal) transcript[transcript.length - 1] = line;
            else if (!(last && last.isFinal && line.isFinal && last.speaker === line.speaker && last.text === line.text)) transcript.push(line);
            return { ...s, transcript };
          }),
        });
      });

      socket.on("clinova:assistant:speaking", (env: Envelope<{ state: AssistantState }>) =>
        set({ assistantState: { ...get().assistantState, [env.callId]: env.payload.state } })
      );

      const upsertTool = (env: Envelope<{ toolCallId: string; toolName: string; ok?: boolean; result?: string }>, status: LiveToolActivity["status"]) => {
        const sessions = upsert(get().sessions, env.callId, env.hospitalId, {});
        set({
          sessions: sessions.map((s) => {
            if (s.callId !== env.callId) return s;
            const list = [...(s.toolActivity ?? [])];
            const entry: LiveToolActivity = { toolCallId: env.payload.toolCallId, toolName: env.payload.toolName, status, resultSummary: env.payload.result ?? null, timestamp: env.timestamp };
            const idx = list.findIndex((t) => t.toolCallId === entry.toolCallId);
            if (idx >= 0) list[idx] = entry;
            else list.push(entry);
            return { ...s, toolActivity: list };
          }),
        });
      };
      socket.on("clinova:tool:started", (env) => upsertTool(env, "started"));
      socket.on("clinova:tool:completed", (env: Envelope<{ toolCallId: string; toolName: string; ok: boolean; result?: string }>) => upsertTool(env, env.payload.ok ? "completed" : "failed"));

      socket.on("clinova:journey:updated", (env: Envelope<{ patientId: string }>) => {
        // Journey events also come from on-site navigation, where the
        // envelope id is a journey id, not a call id: only update calls
        // that already exist, never create a phantom call.
        if (get().sessions.some((s) => s.callId === env.callId)) {
          set({ sessions: get().sessions.map((s) => (s.callId === env.callId ? { ...s, patientId: env.payload.patientId } : s)) });
        }
        loadJourney(env.payload.patientId);
      });

      socket.on("clinova:escalation:created", (env: Envelope<{ escalationId: string; urgency: LiveEscalation["urgency"]; reason: string; summary: string }>) => {
        const isCall = get().sessions.some((s) => s.callId === env.callId) || !env.payload.reason.startsWith("navix:");
        const escalation: LiveEscalation = {
          escalationId: env.payload.escalationId,
          hospitalId: env.hospitalId,
          callId: isCall ? env.callId : null,
          patientId: null,
          reason: env.payload.reason,
          urgency: env.payload.urgency,
          summary: env.payload.summary,
          status: "open",
          assignedStaffId: null,
          createdAt: env.timestamp,
        };
        set({
          escalations: [escalation, ...get().escalations.filter((e) => e.escalationId !== escalation.escalationId)],
          // NAVIX escalations belong to an on-site journey, not a call.
          sessions: isCall ? upsert(get().sessions, env.callId, env.hospitalId, { escalationStatus: "open" }) : get().sessions,
        });
      });
      socket.on("clinova:escalation:updated", (env: Envelope<{ escalationId: string; status: LiveEscalation["status"]; assignedStaffId: string | null }>) =>
        set({
          escalations: get().escalations.map((e) => (e.escalationId === env.payload.escalationId ? { ...e, status: env.payload.status, assignedStaffId: env.payload.assignedStaffId } : e)),
          sessions: get().sessions.map((s) => (s.callId === env.callId ? { ...s, escalationStatus: env.payload.status } : s)),
        })
      );

      get().refreshFromServer();
    },
  };
});
