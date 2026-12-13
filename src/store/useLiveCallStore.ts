import { create } from "zustand";
import { getRealtimeSocket } from "../services/realtimeClient";
import { fetchRecentCalls, fetchActiveCalls, type LiveCallSession } from "../services/callsApi";

// =====================================================================
// LIVE VAPI CALL STORE
//
// Mirrors useCallStore's session shape conceptually, but every session here
// has source "VAPI_TWILIO" and is driven entirely by real Socket.IO events
// broadcast from the backend's Vapi webhook handler — nothing here is
// simulated. Kept as a SEPARATE store from useCallStore (the simulator) so
// the two can never be confused in the UI; CallCentrePage renders both and
// labels each with an explicit source badge.
// =====================================================================

interface LiveCallState {
  sessions: LiveCallSession[];
  connectionStatus: "connecting" | "connected" | "disconnected";
  hasLoadedOnce: boolean;

  initialize: () => void;
  refreshFromServer: () => Promise<void>;
}

function upsertSession(sessions: LiveCallSession[], callId: string, patch: Partial<LiveCallSession>): LiveCallSession[] {
  const existing = sessions.find((s) => s.callId === callId);
  if (!existing) {
    // Minimal shell until the next full refresh fills in the rest — real
    // data arrives via the next event or the periodic REST refresh.
    const shell: LiveCallSession = {
      callId,
      assistantId: null,
      phoneNumberId: null,
      hospitalId: (patch.hospitalId as string) ?? "unknown",
      source: "VAPI_TWILIO",
      direction: "INBOUND",
      callerNumberMasked: patch.callerNumberMasked ?? "+•• ••• •••",
      status: (patch.status as LiveCallSession["status"]) ?? "ringing",
      startedAt: new Date().toISOString(),
      endedAt: null,
      durationSeconds: null,
      transcript: [],
      summary: null,
      endedReason: null,
      cost: null,
      ...patch,
    };
    return [shell, ...sessions];
  }
  return sessions.map((s) => (s.callId === callId ? { ...s, ...patch } : s));
}

export const useLiveCallStore = create<LiveCallState>((set, get) => {
  let initialized = false;

  return {
    sessions: [],
    connectionStatus: "connecting",
    hasLoadedOnce: false,

    refreshFromServer: async () => {
      const [recent, active] = await Promise.all([fetchRecentCalls(25), fetchActiveCalls()]);
      // Active calls take priority in case a session is in both lists with
      // slightly different freshness (active list is always up to date).
      const byId = new Map<string, LiveCallSession>();
      recent.forEach((s) => byId.set(s.callId, s));
      active.forEach((s) => byId.set(s.callId, s));
      set({ sessions: Array.from(byId.values()), hasLoadedOnce: true });
    },

    initialize: () => {
      if (initialized) return;
      initialized = true;

      const socket = getRealtimeSocket();

      socket.on("connect", () => {
        set({ connectionStatus: "connected" });
        // Recovery: whenever we (re)connect, pull current state from the
        // server instead of trusting whatever was in memory before — covers
        // both the first load and reconnection after a dropped WebSocket.
        get().refreshFromServer();
      });

      socket.on("disconnect", () => set({ connectionStatus: "disconnected" }));

      const onIncoming = (env: { callId: string; hospitalId: string; payload: Partial<LiveCallSession> }) =>
        set({ sessions: upsertSession(get().sessions, env.callId, { ...env.payload, hospitalId: env.hospitalId, status: "ringing" }) });

      const onActiveOrUpdated = (env: { callId: string; hospitalId: string; payload: Partial<LiveCallSession> }) =>
        set({ sessions: upsertSession(get().sessions, env.callId, { ...env.payload, hospitalId: env.hospitalId }) });

      const onTranscript = (env: { callId: string; payload: { speaker: "caller" | "assistant"; text: string; isFinal: boolean } }) => {
        set({
          sessions: get().sessions.map((s) => {
            if (s.callId !== env.callId) return s;
            const transcript = [...s.transcript];
            const last = transcript[transcript.length - 1];
            const line = { ...env.payload, timestamp: new Date().toISOString() };
            if (last && last.speaker === line.speaker && !last.isFinal) {
              transcript[transcript.length - 1] = line;
            } else {
              transcript.push(line);
            }
            return { ...s, transcript };
          }),
        });
      };

      const onCompleted = (env: { callId: string; hospitalId: string; payload: Partial<LiveCallSession> }) =>
        set({ sessions: upsertSession(get().sessions, env.callId, { ...env.payload, hospitalId: env.hospitalId, status: "completed" }) });

      const onFailed = (env: { callId: string; hospitalId: string; payload: { reason?: string } }) =>
        set({
          sessions: upsertSession(get().sessions, env.callId, {
            hospitalId: env.hospitalId,
            status: "failed",
            endedReason: env.payload.reason ?? null,
          }),
        });

      socket.on("clinova:call:incoming", onIncoming);
      socket.on("clinova:call:active", onActiveOrUpdated);
      socket.on("clinova:call:updated", onActiveOrUpdated);
      socket.on("clinova:transcript:updated", onTranscript);
      socket.on("clinova:call:completed", onCompleted);
      socket.on("clinova:call:failed", onFailed);

      // Initial load even before the socket connects, so a slow handshake
      // doesn't leave the dashboard blank.
      get().refreshFromServer();
    },
  };
});
