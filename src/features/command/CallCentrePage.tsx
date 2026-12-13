import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { PhoneIncoming, PhoneOff, Mic, Wrench, AlertTriangle, CheckCircle2, Radio, Wifi, WifiOff } from "lucide-react";
import { useAppStore } from "../../store/useAppStore";
import { useCallStore } from "../../store/useCallStore";
import { useLiveCallStore } from "../../store/useLiveCallStore";
import { useReducedMotion } from "../../hooks/useReducedMotion";
import { DemoBadge, ModeIndicator } from "../../components/ui/Badges";
import { PrimaryButton, SecondaryButton } from "../../components/ui/Form";
import type { CallSession } from "../../models";
import type { LiveCallSession } from "../../services/callsApi";

const SAMPLE_CALLER_LINES = [
  "Hi, I'd like to book an appointment with a cardiologist.",
  "Can you tell me if Dr. Rao is available tomorrow?",
  "I need to check my test results.",
];
const SAMPLE_ASSISTANT_LINES = [
  "Sure, I can help with that. May I have your name and preferred time?",
  "Let me check that for you right away.",
  "I'll connect you with the diagnostics desk for that update.",
];

export function CallCentrePage() {
  const session = useAppStore((s) => s.session);
  const reception = useAppStore((s) => s.receptionConfigs.find((r) => r.hospitalId === session.activeHospitalId));
  const {
    sessions,
    activeCallId,
    simulateIncomingCall,
    simulateAnswer,
    simulateCallerSpeech,
    simulateAssistantResponse,
    simulateToolExecution,
    simulateEscalation,
    simulateCallEnd,
  } = useCallStore();
  const reducedMotion = useReducedMotion();

  const activeCall = sessions.find((s) => s.id === activeCallId);
  const history = sessions.filter((s) => s.id !== activeCallId);

  const { sessions: liveSessions, connectionStatus, initialize: initLiveCalls } = useLiveCallStore();
  useEffect(() => {
    initLiveCalls();
  }, [initLiveCalls]);
  const liveActive = liveSessions.filter((s) => s.status === "ringing" || s.status === "in-progress");
  const liveHistory = liveSessions.filter((s) => s.status === "completed" || s.status === "failed");

  const handleSimulateIncoming = () => {
    if (!session.activeHospitalId) return;
    simulateIncomingCall(session.activeHospitalId, reception?.importedPhoneNumber || "+91 80 4567 8901");
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold text-midnight-navy">Call Centre</h1>
        <div className="flex items-center gap-2">
          {connectionStatus === "connected" ? (
            <Wifi size={16} className="text-cobalt-blue" />
          ) : (
            <WifiOff size={16} className="text-secondary-text" />
          )}
          <ModeIndicator connected={false} />
          <DemoBadge label="Simulator" />
        </div>
      </div>

      {/* ---- Real Vapi + Twilio calls ---- */}
      <div className="mt-8">
        <div className="mb-3 flex items-center gap-2">
          <p className="text-sm font-semibold text-body-text">Live Calls</p>
          <span className="rounded-full bg-cobalt-blue/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-cobalt-blue">
            VAPI + TWILIO
          </span>
        </div>
        {liveActive.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-cool-grey py-10 text-center">
            <Radio size={22} className="text-secondary-text" />
            <p className="text-sm text-secondary-text">
              {connectionStatus === "connected" ? "No active real calls right now." : "Connecting to CLINOVA backend…"}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {liveActive.map((call) => (
              <LiveCallCard key={call.callId} call={call} />
            ))}
          </div>
        )}
        {liveHistory.length > 0 && (
          <div className="mt-4 space-y-2">
            {liveHistory.slice(0, 5).map((s) => (
              <div key={s.callId} className="flex items-center justify-between rounded-xl border border-cool-grey bg-pure-white p-4 text-sm">
                <span className="text-body-text">{s.callerNumberMasked}</span>
                <span className="text-xs text-secondary-text">
                  {s.durationSeconds ? `${s.durationSeconds}s` : "—"} · {s.status}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="mt-10 border-t border-cool-grey pt-8">
        <div className="mb-3 flex items-center gap-2">
          <p className="text-sm font-semibold text-body-text">Simulator</p>
          <span className="rounded-full bg-cool-grey px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-secondary-text">
            SIMULATOR
          </span>
        </div>
      </div>

      {!activeCall ? (
        <div className="mt-8 flex flex-col items-center gap-4 rounded-2xl border border-dashed border-cool-grey py-16 text-center">
          <Radio size={28} className="text-cobalt-blue" />
          <p className="font-mono-clinova text-sm font-bold text-midnight-navy">CLINOVA RECEPTION</p>
          <p className="font-mono-clinova text-xs text-cobalt-blue">ONLINE — WAITING FOR CALLS</p>
          <PrimaryButton onClick={handleSimulateIncoming} className="mt-4">
            <PhoneIncoming size={16} /> Simulate Incoming Call
          </PrimaryButton>
        </div>
      ) : (
        <ActiveCallCard
          call={activeCall}
          reducedMotion={reducedMotion}
          onAnswer={() => simulateAnswer(activeCall.id)}
          onCallerSpeech={() =>
            simulateCallerSpeech(activeCall.id, SAMPLE_CALLER_LINES[Math.floor(Math.random() * SAMPLE_CALLER_LINES.length)])
          }
          onAssistantResponse={() =>
            simulateAssistantResponse(activeCall.id, SAMPLE_ASSISTANT_LINES[Math.floor(Math.random() * SAMPLE_ASSISTANT_LINES.length)])
          }
          onToolExecution={() => simulateToolExecution(activeCall.id, "check_appointment_availability", "3 slots found for Dr. Rao")}
          onEscalate={() => simulateEscalation(activeCall.id, "Caller requested to speak with a human staff member")}
          onEnd={(status) => simulateCallEnd(activeCall.id, status)}
        />
      )}

      {history.length > 0 && (
        <div className="mt-8">
          <p className="mb-3 text-sm font-semibold text-body-text">Call History</p>
          <div className="space-y-2">
            {history.map((s) => (
              <div key={s.id} className="flex items-center justify-between rounded-xl border border-cool-grey bg-pure-white p-4 text-sm">
                <span className="text-body-text">{s.fromMasked}</span>
                <span className="text-xs text-secondary-text">
                  {s.durationSeconds ? `${s.durationSeconds}s` : "—"} · {s.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function ActiveCallCard({
  call,
  reducedMotion,
  onAnswer,
  onCallerSpeech,
  onAssistantResponse,
  onToolExecution,
  onEscalate,
  onEnd,
}: {
  call: CallSession;
  reducedMotion: boolean;
  onAnswer: () => void;
  onCallerSpeech: () => void;
  onAssistantResponse: () => void;
  onToolExecution: () => void;
  onEscalate: () => void;
  onEnd: (status: "completed" | "failed" | "no-answer") => void;
}) {
  const [elapsed, setElapsed] = useState(0);
  useState(() => {
    const interval = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(interval);
  });

  const statusLabel: Record<CallSession["status"], string> = {
    incoming: "INCOMING CALL",
    ringing: "RINGING",
    answered: "CALL CONNECTED",
    "assistant-speaking": "ASSISTANT SPEAKING",
    active: "CALL CONNECTED — RECEPTION IS ACTIVE",
    completed: "CALL COMPLETED",
    failed: "CALL FAILED",
    "no-answer": "NO ANSWER",
  };

  const isEnded = ["completed", "failed", "no-answer"].includes(call.status);

  return (
    <motion.div
      initial={reducedMotion ? undefined : { opacity: 0, y: 16 }}
      animate={reducedMotion ? undefined : { opacity: 1, y: 0 }}
      className="mt-8 overflow-hidden rounded-3xl border border-cool-grey bg-midnight-navy p-6 text-pure-white md:p-8"
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <motion.span
            animate={reducedMotion || isEnded ? {} : { scale: [1, 1.15, 1] }}
            transition={{ repeat: Infinity, duration: 1.4 }}
            className={`flex h-10 w-10 items-center justify-center rounded-full ${
              isEnded ? "bg-pure-white/10" : "bg-cobalt-blue"
            }`}
          >
            <PhoneIncoming size={18} />
          </motion.span>
          <div>
            <p className="font-mono-clinova text-sm font-bold">{statusLabel[call.status]}</p>
            <p className="text-xs text-cool-grey">
              {call.fromMasked} → {call.to}
            </p>
          </div>
        </div>
        <span className="font-mono-clinova text-sm text-cool-grey">{elapsed}s</span>
      </div>

      {/* activity waveform — explicitly labelled, not real audio analysis */}
      {!isEnded && (
        <div className="mt-6 flex h-12 items-end gap-1">
          {Array.from({ length: 28 }).map((_, i) => (
            <motion.span
              key={i}
              className="w-1.5 rounded-full bg-cobalt-blue/70"
              animate={reducedMotion ? { height: 10 } : { height: [6, 24, 10, 32, 8][i % 5] }}
              transition={{ repeat: Infinity, duration: 0.6, delay: i * 0.03 }}
            />
          ))}
        </div>
      )}
      <p className="mt-1 text-[11px] text-cool-grey/70">Activity animation — not real audio analysis or transcription.</p>

      {/* transcript */}
      <div className="mt-6 max-h-56 space-y-2 overflow-y-auto rounded-2xl bg-pure-white/5 p-4">
        {call.transcript.length === 0 && (
          <p className="text-xs text-cool-grey/70">CONVERSATION INTELLIGENCE: NOT ENABLED IN THIS DEMONSTRATION</p>
        )}
        <AnimatePresence initial={false}>
          {call.transcript.map((t, i) => (
            <motion.div
              key={i}
              initial={{ opacity: 0, x: t.speaker === "caller" ? -10 : 10 }}
              animate={{ opacity: 1, x: 0 }}
              className={`flex ${t.speaker === "assistant" ? "justify-end" : "justify-start"}`}
            >
              <div
                className={`max-w-[80%] rounded-2xl px-3 py-2 text-xs ${
                  t.speaker === "assistant" ? "bg-cobalt-blue" : "bg-pure-white/10"
                }`}
              >
                {t.text}
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      {/* event timeline */}
      <div className="mt-4 flex flex-wrap gap-1.5">
        {call.eventHistory.map((e) => (
          <span key={e.id} className="font-mono-clinova rounded-full bg-pure-white/10 px-2 py-0.5 text-[10px] text-cool-grey">
            {e.eventType}
          </span>
        ))}
      </div>

      {/* simulator controls */}
      {!isEnded && (
        <div className="mt-6 flex flex-wrap gap-2">
          {call.status === "incoming" && (
            <PrimaryButton onClick={onAnswer}>Simulate Answer</PrimaryButton>
          )}
          {call.status !== "incoming" && (
            <>
              <SecondaryButton onClick={onCallerSpeech} className="!border-pure-white/20 !text-pure-white">
                <Mic size={14} /> Simulate Caller Speech
              </SecondaryButton>
              <SecondaryButton onClick={onAssistantResponse} className="!border-pure-white/20 !text-pure-white">
                Simulate Assistant Response
              </SecondaryButton>
              <SecondaryButton onClick={onToolExecution} className="!border-pure-white/20 !text-pure-white">
                <Wrench size={14} /> Simulate Tool Execution
              </SecondaryButton>
              <SecondaryButton onClick={onEscalate} className="!border-bright-red/50 !text-bright-red">
                <AlertTriangle size={14} /> Simulate Escalation
              </SecondaryButton>
            </>
          )}
          <SecondaryButton onClick={() => onEnd("completed")} className="!border-pure-white/20 !text-pure-white">
            <PhoneOff size={14} /> Simulate Call End
          </SecondaryButton>
        </div>
      )}

      {isEnded && (
        <div className="mt-6 rounded-2xl bg-pure-white/5 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <CheckCircle2 size={16} className="text-cobalt-blue" /> Call summary
          </p>
          <p className="mt-2 text-xs text-cool-grey">
            Started {new Date(call.startedAt).toLocaleTimeString()}
            {call.endedAt && ` · Ended ${new Date(call.endedAt).toLocaleTimeString()}`}
            {call.durationSeconds !== undefined && ` · Duration ${call.durationSeconds}s`}
          </p>
        </div>
      )}
    </motion.div>
  );
}

/** Card for a real Vapi + Twilio call session, driven by Socket.IO events
 *  relayed from the backend's webhook handler — never simulated data. */
function LiveCallCard({ call }: { call: LiveCallSession }) {
  const statusLabel: Record<LiveCallSession["status"], string> = {
    ringing: "INCOMING CALL",
    "in-progress": "CALL CONNECTED — RECEPTION IS ACTIVE",
    completed: "CALL COMPLETED",
    failed: "CALL FAILED",
    unknown: "STATUS UNKNOWN",
  };

  return (
    <div className="overflow-hidden rounded-3xl border border-cobalt-blue/30 bg-midnight-navy p-6 text-pure-white md:p-8">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-bright-red">
            <PhoneIncoming size={18} />
          </span>
          <div>
            <p className="font-mono-clinova text-sm font-bold">{statusLabel[call.status]}</p>
            <p className="text-xs text-cool-grey">{call.callerNumberMasked}</p>
          </div>
        </div>
        <span className="rounded-full bg-bright-red/20 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-bright-red">
          VAPI + TWILIO
        </span>
      </div>

      <div className="mt-6 max-h-56 space-y-2 overflow-y-auto rounded-2xl bg-pure-white/5 p-4">
        {call.transcript.length === 0 && (
          <p className="text-xs text-cool-grey/70">Waiting for transcript events…</p>
        )}
        {call.transcript.map((t, i) => (
          <div key={i} className={`flex ${t.speaker === "assistant" ? "justify-end" : "justify-start"}`}>
            <div className={`max-w-[80%] rounded-2xl px-3 py-2 text-xs ${t.speaker === "assistant" ? "bg-cobalt-blue" : "bg-pure-white/10"}`}>
              {t.text}
              {!t.isFinal && <span className="ml-1 text-cool-grey/60">…</span>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
