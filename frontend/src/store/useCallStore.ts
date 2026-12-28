import { create } from "zustand";
import type { CallSession, CallEvent, CallStatus } from "../models";

// =====================================================================
// CALL SIMULATOR ENGINE
//
// This store is the single source of truth for call state in the UI.
// It is deliberately shaped so that a future live event adapter (Vapi
// webhooks relayed through a backend + Socket.IO) could dispatch into
// the exact same actions used by the simulator below. Nothing here
// represents a real phone call unless CallSession.source === "VAPI".
// In this frontend-only build, source is always "SIMULATOR".
// =====================================================================

function id() {
  return Math.random().toString(36).slice(2, 10);
}

function nowIso() {
  return new Date().toISOString();
}

function maskNumber(raw: string): string {
  // keep country code + last 3 digits visible only
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 6) return "+•• ••• •••";
  const cc = digits.slice(0, 2);
  const last = digits.slice(-3);
  return `+${cc} XXXX XX${last}`;
}

const DEMO_CALLER_POOL = ["+919812345678", "+919734567890", "+919945612378"];

interface CallState {
  sessions: CallSession[];
  activeCallId: string | null;
  backendConnected: false; // always false in this frontend-only build — never flip this to true without a real backend event bridge

  simulateIncomingCall: (hospitalId: string, toNumber: string) => string;
  simulateAnswer: (callId: string) => void;
  simulateCallerSpeech: (callId: string, text: string) => void;
  simulateAssistantResponse: (callId: string, text: string) => void;
  simulateToolExecution: (callId: string, toolName: string, result: string) => void;
  simulateEscalation: (callId: string, reason: string) => void;
  simulateCallEnd: (callId: string, status: Extract<CallStatus, "completed" | "failed" | "no-answer">) => void;
  clearSessions: () => void;
}

function pushEvent(session: CallSession, eventType: CallEvent["eventType"], metadata?: Record<string, string>): CallSession {
  const event: CallEvent = {
    id: id(),
    callSessionId: session.id,
    hospitalId: session.hospitalId,
    eventType,
    timestamp: nowIso(),
    metadata,
  };
  return { ...session, eventHistory: [...session.eventHistory, event] };
}

export const useCallStore = create<CallState>((set, get) => ({
  sessions: [],
  activeCallId: null,
  backendConnected: false,

  simulateIncomingCall: (hospitalId, toNumber) => {
    const callId = id();
    const caller = DEMO_CALLER_POOL[Math.floor(Math.random() * DEMO_CALLER_POOL.length)];
    let session: CallSession = {
      id: callId,
      hospitalId,
      callSid: `SIM-${callId}`,
      fromMasked: maskNumber(caller),
      to: toNumber,
      startedAt: nowIso(),
      status: "incoming",
      source: "SIMULATOR",
      transcript: [],
      eventHistory: [],
    };
    session = pushEvent(session, "incoming-call-detected", { to: toNumber });
    session = pushEvent(session, "reception-activated");
    set({ sessions: [session, ...get().sessions], activeCallId: callId });
    return callId;
  },

  simulateAnswer: (callId) => {
    set({
      sessions: get().sessions.map((s) => {
        if (s.id !== callId) return s;
        let next: CallSession = { ...s, status: "active", answeredAt: nowIso() };
        next = pushEvent(next, "call-connected");
        return next;
      }),
    });
  },

  simulateCallerSpeech: (callId, text) => {
    set({
      sessions: get().sessions.map((s) => {
        if (s.id !== callId) return s;
        let next: CallSession = {
          ...s,
          transcript: [...s.transcript, { speaker: "caller" as const, text, timestamp: nowIso() }],
        };
        next = pushEvent(next, "caller-speech", { text });
        return next;
      }),
    });
  },

  simulateAssistantResponse: (callId, text) => {
    set({
      sessions: get().sessions.map((s) => {
        if (s.id !== callId) return s;
        let next: CallSession = {
          ...s,
          status: "assistant-speaking",
          transcript: [...s.transcript, { speaker: "assistant" as const, text, timestamp: nowIso() }],
        };
        next = pushEvent(next, "assistant-response", { text });
        return next;
      }),
    });
    // return to "active" shortly after, so the UI doesn't stay stuck on "assistant speaking"
    setTimeout(() => {
      set({
        sessions: get().sessions.map((s) => (s.id === callId && s.status === "assistant-speaking" ? { ...s, status: "active" } : s)),
      });
    }, 1800);
  },

  simulateToolExecution: (callId, toolName, result) => {
    set({
      sessions: get().sessions.map((s) => {
        if (s.id !== callId) return s;
        return pushEvent(s, "tool-execution", { tool: toolName, result });
      }),
    });
  },

  simulateEscalation: (callId, reason) => {
    set({
      sessions: get().sessions.map((s) => {
        if (s.id !== callId) return s;
        return pushEvent(s, "escalation-requested", { reason });
      }),
    });
  },

  simulateCallEnd: (callId, status) => {
    set({
      sessions: get().sessions.map((s) => {
        if (s.id !== callId) return s;
        const endedAt = nowIso();
        const startedMs = new Date(s.startedAt).getTime();
        const durationSeconds = Math.max(0, Math.round((new Date(endedAt).getTime() - startedMs) / 1000));
        let next: CallSession = { ...s, status, endedAt, durationSeconds };
        next = pushEvent(next, "call-disconnected", { finalStatus: status });
        return next;
      }),
      activeCallId: get().activeCallId === callId ? null : get().activeCallId,
    });
  },

  clearSessions: () => set({ sessions: [], activeCallId: null }),
}));
