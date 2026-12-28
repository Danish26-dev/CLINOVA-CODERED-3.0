import { Component, useEffect, useMemo, useState, type ReactNode } from "react";
import { PhoneIncoming, Radio, Wrench, AlertTriangle, CheckCircle2, Clock, Wifi, WifiOff, ChevronRight, Loader2, XCircle } from "lucide-react";
import { useLiveCallStore } from "../../store/useLiveCallStore";
import type { LiveCallSession, LiveEscalation, JourneyStage } from "../../services/callsApi";

// =====================================================================
// CLINOVA Command — live operations (real Vapi + Twilio calls only).
// Everything rendered here comes from the backend: Socket.IO events from
// the Vapi webhook, plus REST resync from Firestore. No simulated data.
// =====================================================================

const STATUS_LABEL: Record<LiveCallSession["status"], string> = {
  ringing: "INCOMING CALL",
  "in-progress": "CONNECTED",
  completed: "COMPLETED",
  failed: "FAILED",
  unknown: "UNKNOWN",
};

const JOURNEY_STAGES: { id: JourneyStage; label: string }[] = [
  { id: "initial-enquiry", label: "Initial enquiry" },
  { id: "identification", label: "Patient identification" },
  { id: "registration", label: "Registration" },
  { id: "appointment", label: "Appointment" },
  { id: "arrival", label: "Arrival" },
  { id: "consultation", label: "Consultation" },
  { id: "diagnostics", label: "Diagnostics (if applicable)" },
  { id: "billing", label: "Billing / checkout" },
  { id: "follow-up", label: "Follow-up" },
];

const URGENCY_STYLE: Record<LiveEscalation["urgency"], string> = {
  emergency: "bg-bright-red text-pure-white",
  high: "bg-bright-red/15 text-bright-red",
  medium: "bg-cobalt-blue/10 text-cobalt-blue",
  low: "bg-cool-grey text-secondary-text",
};

function toDate(value: LiveEscalation["createdAt"]): Date | null {
  if (!value) return null;
  if (typeof value === "string") return new Date(value);
  if (typeof value === "object" && "_seconds" in value) return new Date(value._seconds * 1000);
  return null;
}

function useElapsed(startedAt: string | null, active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  if (!startedAt) return 0;
  return Math.max(0, Math.floor((now - new Date(startedAt).getTime()) / 1000));
}

/** A call is live only while it's ringing/in progress AND started recently.
 *  A call whose end event never arrived (e.g. an old test) stays in history
 *  instead of showing as "incoming" forever. Matches the backend's
 *  /api/calls/active staleness window. */
const LIVE_WINDOW_MS = 2 * 60 * 60 * 1000;
function isLive(s: LiveCallSession): boolean {
  if (s.status !== "ringing" && s.status !== "in-progress") return false;
  if (!s.startedAt) return true;
  return Date.now() - new Date(s.startedAt).getTime() < LIVE_WINDOW_MS;
}

function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "—";
  const whole = Math.floor(seconds); // Vapi reports fractional seconds
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function toolLabel(name: string): string {
  return name.replace(/_/g, " ");
}

/** Keeps a rendering error in the live panel from blanking the whole app
 *  (React unmounts the entire tree on an uncaught render error). */
class LivePanelBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error("[live-panel] render error:", error);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="rounded-2xl border border-bright-red/30 bg-pure-white p-6 text-sm text-body-text">
        <p className="font-semibold text-bright-red">The live panel hit an error while rendering.</p>
        <p className="mt-1 text-xs text-secondary-text">{this.state.error.message}</p>
        <button onClick={() => this.setState({ error: null })} className="mt-3 rounded-lg bg-cobalt-blue px-3 py-1.5 text-xs font-semibold text-pure-white">
          Try again
        </button>
      </div>
    );
  }
}

export function LiveOperationsPanel() {
  return (
    <LivePanelBoundary>
      <LiveOperationsPanelInner />
    </LivePanelBoundary>
  );
}

function LiveOperationsPanelInner() {
  const {
    sessions,
    escalations,
    journeys,
    assistantState,
    selectedCallId,
    selectedEvents,
    historyCursor,
    connectionStatus,
    hasLoadedOnce,
    initialize,
    selectCall,
    loadMoreHistory,
    actOnEscalation,
  } = useLiveCallStore();

  useEffect(() => {
    initialize();
  }, [initialize]);

  const active = useMemo(() => sessions.filter(isLive).sort((a, b) => (b.startedAt ?? "").localeCompare(a.startedAt ?? "")), [sessions]);
  const history = useMemo(() => sessions.filter((s) => !isLive(s)).sort((a, b) => (b.startedAt ?? "").localeCompare(a.startedAt ?? "")), [sessions]);
  const openEscalations = escalations.filter((e) => e.status !== "resolved");

  // Auto-focus the newest live call if nothing is selected.
  useEffect(() => {
    if (!selectedCallId && active.length > 0) selectCall(active[0].callId);
  }, [active, selectedCallId, selectCall]);

  const selected = sessions.find((s) => s.callId === selectedCallId) ?? null;
  const anySpeaking = Object.values(assistantState).includes("ASSISTANT_SPEAKING");

  return (
    <div>
      {/* ---- A. Live Reception status ---- */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatusTile
          label="Reception"
          value={connectionStatus === "connected" ? "ONLINE" : connectionStatus === "connecting" ? "CONNECTING" : "OFFLINE"}
          icon={connectionStatus === "connected" ? <Wifi size={16} /> : <WifiOff size={16} />}
          tone={connectionStatus === "connected" ? "blue" : "grey"}
        />
        <StatusTile label="Active calls" value={String(active.length)} icon={<PhoneIncoming size={16} />} tone={active.length ? "red" : "grey"} />
        <StatusTile label="Assistant" value={active.length === 0 ? "IDLE" : anySpeaking ? "SPEAKING" : "LISTENING"} icon={<Radio size={16} />} tone={active.length ? "blue" : "grey"} />
        <StatusTile label="Unresolved escalations" value={String(openEscalations.length)} icon={<AlertTriangle size={16} />} tone={openEscalations.some((e) => e.urgency === "emergency") ? "red" : openEscalations.length ? "blue" : "grey"} />
      </div>

      {/* ---- D. Escalations (shown first when anything is open) ---- */}
      {openEscalations.length > 0 && (
        <div className="mt-6 space-y-2">
          <p className="text-sm font-semibold text-body-text">Escalations</p>
          {openEscalations.map((e) => (
            <EscalationRow key={e.escalationId} escalation={e} onAct={actOnEscalation} onOpenCall={selectCall} />
          ))}
        </div>
      )}

      <div className="mt-6 grid gap-4 lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
        {/* ---- Call list: active + history ---- */}
        <div className="space-y-4">
          <div>
            <p className="mb-2 text-sm font-semibold text-body-text">Live calls</p>
            {active.length === 0 ? (
              <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-cool-grey py-8 text-center">
                <Radio size={20} className="text-secondary-text" />
                <p className="text-xs text-secondary-text">
                  {!hasLoadedOnce ? "Loading from CLINOVA backend…" : connectionStatus === "connected" ? "No active calls. Call the hospital number to start one." : "Reconnecting to CLINOVA backend…"}
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {active.map((s) => (
                  <CallRow key={s.callId} session={s} selected={s.callId === selectedCallId} onSelect={selectCall} live />
                ))}
              </div>
            )}
          </div>

          <div>
            <p className="mb-2 text-sm font-semibold text-body-text">Call history</p>
            {history.length === 0 ? (
              <p className="text-xs text-secondary-text">No completed calls stored yet.</p>
            ) : (
              <div className="space-y-2">
                {history.map((s) => (
                  <CallRow key={s.callId} session={s} selected={s.callId === selectedCallId} onSelect={selectCall} />
                ))}
                {historyCursor && (
                  <button onClick={() => loadMoreHistory()} className="w-full rounded-xl border border-cool-grey py-2 text-xs font-semibold text-cobalt-blue hover:bg-cobalt-blue/5">
                    Load older calls
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* ---- B. Active call detail + C. Journey ---- */}
        {selected ? (
          <CallDetail
            session={selected}
            assistantState={assistantState[selected.callId]}
            journey={selected.patientId ? journeys[selected.patientId] : undefined}
            events={selectedEvents}
            escalations={escalations.filter((e) => e.callId === selected.callId)}
          />
        ) : (
          <div className="flex items-center justify-center rounded-3xl border border-dashed border-cool-grey p-10 text-sm text-secondary-text">
            Select a call to see its transcript, tool activity and patient journey.
          </div>
        )}
      </div>
    </div>
  );
}

function StatusTile({ label, value, icon, tone }: { label: string; value: string; icon: ReactNode; tone: "blue" | "red" | "grey" }) {
  const toneClass = tone === "blue" ? "text-cobalt-blue" : tone === "red" ? "text-bright-red" : "text-secondary-text";
  return (
    <div className="rounded-2xl border border-cool-grey bg-pure-white p-4">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-secondary-text">{label}</p>
      <p className={`mt-1 flex items-center gap-2 font-mono-clinova text-lg font-bold ${toneClass}`}>
        {icon} {value}
      </p>
    </div>
  );
}

function CallRow({ session, selected, onSelect, live = false }: { session: LiveCallSession; selected: boolean; onSelect: (id: string) => void; live?: boolean }) {
  const elapsed = useElapsed(session.startedAt, live);
  return (
    <button
      onClick={() => onSelect(session.callId)}
      className={`flex w-full items-center justify-between rounded-xl border p-3 text-left text-sm transition ${
        selected ? "border-cobalt-blue bg-cobalt-blue/5" : "border-cool-grey bg-pure-white hover:border-cobalt-blue/40"
      }`}
    >
      <span className="min-w-0">
        <span className="flex items-center gap-2 font-semibold text-body-text">
          {live && <span className="h-2 w-2 animate-pulse rounded-full bg-bright-red" />}
          {session.callerNumberMasked}
          {session.escalationStatus === "open" && <AlertTriangle size={13} className="text-bright-red" />}
        </span>
        <span className="mt-0.5 block truncate text-xs text-secondary-text">
          {live ? `${STATUS_LABEL[session.status]} · ${formatDuration(elapsed)}` : `${session.startedAt ? new Date(session.startedAt).toLocaleString() : "—"} · ${formatDuration(session.durationSeconds)} · ${session.status}`}
        </span>
        {!live && session.summary && <span className="mt-0.5 block truncate text-xs text-body-text/70">{session.summary}</span>}
      </span>
      <ChevronRight size={16} className="shrink-0 text-secondary-text" />
    </button>
  );
}

function CallDetail({
  session,
  assistantState,
  journey,
  events,
  escalations,
}: {
  session: LiveCallSession;
  assistantState?: string;
  journey?: { currentStage: JourneyStage; pendingTasks: string[]; appointmentId: string | null };
  events: { eventId: string; type: string }[];
  escalations: LiveEscalation[];
}) {
  const live = session.status === "ringing" || session.status === "in-progress";
  const elapsed = useElapsed(session.startedAt, live);
  const tools = session.toolActivity ?? [];
  const intel = session.intelligence;

  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-3xl border border-cobalt-blue/30 bg-midnight-navy p-6 text-pure-white">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="font-mono-clinova text-sm font-bold">
              {STATUS_LABEL[session.status]}
              {live && assistantState && <span className="ml-2 text-cool-grey">· {assistantState.replace("_", " ")}</span>}
            </p>
            <p className="mt-1 text-xs text-cool-grey">
              {session.callerNumberMasked} · Call {session.callId.slice(0, 12)}… · Hospital {session.hospitalId}
            </p>
          </div>
          <div className="text-right">
            <span className="rounded-full bg-bright-red/20 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-bright-red">VAPI + TWILIO</span>
            <p className="mt-2 font-mono-clinova text-sm text-cool-grey">{live ? formatDuration(elapsed) : formatDuration(session.durationSeconds)}</p>
          </div>
        </div>

        <div className="mt-4 grid gap-2 text-xs sm:grid-cols-4">
          <Field label="Intent" value={session.currentIntent ?? intel?.patientIntent ?? (live ? "Listening…" : "—")} />
          <Field label="Language" value={session.language ? session.language.toUpperCase() : live ? "Detecting…" : "—"} />
          <Field label="Patient" value={session.patientId ? `Verified · ${session.patientId.slice(-6)}` : "Not identified"} />
          <Field label="Escalation" value={session.escalationStatus && session.escalationStatus !== "none" ? session.escalationStatus.toUpperCase() : "None"} alert={session.escalationStatus === "open"} />
        </div>

        {/* Live transcript */}
        <div className="mt-4 max-h-72 space-y-2 overflow-y-auto rounded-2xl bg-pure-white/5 p-4">
          {session.transcript.length === 0 && <p className="text-xs text-cool-grey/70">{live ? "Waiting for transcript events from Vapi…" : "No transcript was captured for this call."}</p>}
          {session.transcript.map((t, i) => (
            <div key={i} className={`flex ${t.speaker === "assistant" ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[80%] rounded-2xl px-3 py-2 text-xs ${t.speaker === "assistant" ? "bg-cobalt-blue" : "bg-pure-white/10"}`}>
                <p className="mb-0.5 text-[10px] uppercase tracking-wide text-pure-white/60">
                  {t.speaker === "assistant" ? "CLINOVA Reception" : "Caller"} · {new Date(t.timestamp).toLocaleTimeString()}
                </p>
                {t.text}
                {!t.isFinal && <span className="ml-1 text-cool-grey/60">…</span>}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Tool activity */}
      <div className="rounded-2xl border border-cool-grey bg-pure-white p-5">
        <p className="flex items-center gap-2 text-sm font-semibold text-body-text">
          <Wrench size={15} className="text-cobalt-blue" /> Tool activity
        </p>
        {tools.length === 0 ? (
          <p className="mt-2 text-xs text-secondary-text">No hospital tools have been called on this call.</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {tools.map((t) => (
              <li key={t.toolCallId} className="flex gap-2 text-xs">
                {t.status === "started" ? <Loader2 size={14} className="mt-0.5 shrink-0 animate-spin text-cobalt-blue" /> : t.status === "completed" ? <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-cobalt-blue" /> : <XCircle size={14} className="mt-0.5 shrink-0 text-bright-red" />}
                <span>
                  <span className="font-semibold capitalize text-body-text">{toolLabel(t.toolName)}</span>
                  <span className="text-secondary-text"> · {t.status}</span>
                  {t.resultSummary && <span className="block text-body-text/80">{t.resultSummary}</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* C. Patient journey */}
      <div className="rounded-2xl border border-cool-grey bg-pure-white p-5">
        <p className="text-sm font-semibold text-body-text">Patient journey</p>
        {!session.patientId ? (
          <p className="mt-2 text-xs text-secondary-text">The caller hasn't been identified yet, so no journey is linked to this call.</p>
        ) : !journey ? (
          <p className="mt-2 text-xs text-secondary-text">Loading journey…</p>
        ) : (
          <>
            <ol className="mt-3 grid gap-1.5 sm:grid-cols-3">
              {JOURNEY_STAGES.map((stage) => {
                const current = stage.id === journey.currentStage;
                return (
                  <li key={stage.id} className={`rounded-lg px-2.5 py-1.5 text-xs ${current ? "bg-cobalt-blue font-semibold text-pure-white" : "bg-soft-white text-secondary-text"}`}>
                    {stage.label}
                    {current && <span className="block text-[10px] font-normal text-pure-white/80">Confirmed by a hospital tool</span>}
                  </li>
                );
              })}
            </ol>
            {journey.pendingTasks.length > 0 && (
              <p className="mt-3 text-xs text-body-text">
                <span className="font-semibold">Pending:</span> {journey.pendingTasks.join(" · ")}
              </p>
            )}
          </>
        )}
      </div>

      {/* Post-call intelligence (Vertex AI) */}
      {!live && (
        <div className="rounded-2xl border border-cool-grey bg-pure-white p-5">
          <p className="flex items-center gap-2 text-sm font-semibold text-body-text">
            <Clock size={15} className="text-cobalt-blue" /> Call summary
            <span className="rounded-full bg-cool-grey px-2 py-0.5 text-[10px] font-bold uppercase text-secondary-text">
              {session.summaryStatus === "completed" ? "Vertex AI" : session.summaryStatus === "failed" ? "Summary failed" : session.summaryStatus === "pending" ? "Generating…" : "Vapi"}
            </span>
          </p>
          <p className="mt-2 text-xs text-body-text">{session.summary ?? intel?.summary ?? "No summary available."}</p>
          {intel && (
            <div className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
              <Detail label="Requested department" value={intel.requestedDepartment} />
              <Detail label="Patient type" value={intel.newOrReturningPatient} />
              <Detail label="Follow-up" value={intel.requiredFollowUp} />
              <Detail label="Unresolved questions" value={intel.unresolvedQuestions.join("; ") || null} />
            </div>
          )}
          {session.endedReason && <p className="mt-2 text-[11px] text-secondary-text">Ended: {session.endedReason}</p>}
        </div>
      )}

      {escalations.length > 0 && (
        <div className="rounded-2xl border border-bright-red/30 bg-pure-white p-5 text-xs">
          <p className="text-sm font-semibold text-bright-red">Escalations on this call</p>
          {escalations.map((e) => (
            <p key={e.escalationId} className="mt-2 text-body-text">
              <span className="font-semibold uppercase">{e.urgency}</span> · {e.status} · {e.reason}
            </p>
          ))}
        </div>
      )}

      {events.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {events.map((e) => (
            <span key={e.eventId} className="font-mono-clinova rounded-full bg-cool-grey px-2 py-0.5 text-[10px] text-secondary-text">
              {e.type}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function Field({ label, value, alert = false }: { label: string; value: string; alert?: boolean }) {
  return (
    <div className="rounded-xl bg-pure-white/5 px-3 py-2">
      <p className="text-[10px] uppercase tracking-wide text-cool-grey">{label}</p>
      <p className={`mt-0.5 truncate font-semibold ${alert ? "text-bright-red" : "text-pure-white"}`}>{value}</p>
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <p className="text-[10px] uppercase tracking-wide text-secondary-text">{label}</p>
      <p className="text-body-text">{value ?? "—"}</p>
    </div>
  );
}

function EscalationRow({
  escalation,
  onAct,
  onOpenCall,
}: {
  escalation: LiveEscalation;
  onAct: (id: string, action: "acknowledge" | "resolve") => void;
  onOpenCall: (callId: string) => void;
}) {
  const raised = toDate(escalation.createdAt);
  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 ${escalation.urgency === "emergency" ? "border-bright-red bg-bright-red/5" : "border-cool-grey bg-pure-white"}`}>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-body-text">
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${URGENCY_STYLE[escalation.urgency]}`}>{escalation.urgency}</span>
          {escalation.reason}
          <span className="text-xs font-normal text-secondary-text">
            · {escalation.status}
            {escalation.assignedStaffId ? ` · ${escalation.assignedStaffId}` : " · unassigned"}
            {raised ? ` · ${raised.toLocaleTimeString()}` : ""}
          </span>
        </p>
        <p className="mt-1 text-xs text-body-text/80">{escalation.summary}</p>
      </div>
      <div className="flex shrink-0 gap-2">
        {escalation.callId && (
          <button onClick={() => onOpenCall(escalation.callId!)} className="rounded-lg border border-cool-grey px-3 py-1.5 text-xs font-semibold text-body-text hover:bg-cool-grey/40">
            Open call
          </button>
        )}
        {escalation.status === "open" && (
          <button onClick={() => onAct(escalation.escalationId, "acknowledge")} className="rounded-lg bg-cobalt-blue px-3 py-1.5 text-xs font-semibold text-pure-white">
            Acknowledge
          </button>
        )}
        <button onClick={() => onAct(escalation.escalationId, "resolve")} className="rounded-lg border border-cobalt-blue px-3 py-1.5 text-xs font-semibold text-cobalt-blue">
          Resolve
        </button>
      </div>
    </div>
  );
}
