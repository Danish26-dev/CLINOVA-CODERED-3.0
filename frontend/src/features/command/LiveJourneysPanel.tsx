import { Component, useCallback, useEffect, useState, type ReactNode } from "react";
import { Navigation, MapPin, CheckCircle2, Accessibility, AlertTriangle, Link2, Radio, Copy } from "lucide-react";
import { getRealtimeSocket } from "../../services/realtimeClient";
import { staffJourneyApi, JourneyApiError, type AirGent, type StaffJourneyRow } from "../../services/journeyApi";
import { QrImage } from "../spatial-studio/QrTools";

// =====================================================================
// CLINOVA Command — live on-site journeys (ARRIVA -> NAVIX -> CONSULTA ->
// SERVIX -> CONTINUA), backed by Firestore through the core backend, with
// routes from the deployed spatial service. Live via the existing
// Socket.IO connection (hospital room).
// =====================================================================

const AGENTS: AirGent[] = ["ARRIVA", "NAVIX", "CONSULTA", "SERVIX", "CONTINUA"];
const AGENT_ROLE: Record<AirGent, string> = {
  ARRIVA: "Arrival & identity",
  NAVIX: "Navigation",
  CONSULTA: "Consultation",
  SERVIX: "Diagnostics & services",
  CONTINUA: "Checkout & follow-up",
};

interface SpatialEventRow {
  id: string;
  type: string;
  at: string;
  details: Record<string, string | number | boolean | null>;
}

class PanelBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return <p className="rounded-2xl border border-bright-red/30 bg-pure-white p-4 text-sm text-bright-red">Live journeys hit an error: {this.state.error.message}</p>;
  }
}

export function LiveJourneysPanel() {
  return (
    <PanelBoundary>
      <LiveJourneysInner />
    </PanelBoundary>
  );
}

function LiveJourneysInner() {
  const [journeys, setJourneys] = useState<StaffJourneyRow[]>([]);
  const [status, setStatus] = useState<{ configured: boolean; spatialService: string } | null>(null);
  const [events, setEvents] = useState<SpatialEventRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [list, st] = await Promise.all([staffJourneyApi.list(), staffJourneyApi.status()]);
      // Only journeys that have reached the on-site part, newest activity first.
      setJourneys(list.journeys.filter((j) => j.arrival || j.navigation || j.activeAgent).sort((a, b) => lastAt(b).localeCompare(lastAt(a))));
      setStatus(st);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load journeys");
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    refresh();
    const socket = getRealtimeSocket();
    const onJourney = () => refresh();
    const onSpatial = (env: { callId: string; payload: { spatialType: string; at: string; details: SpatialEventRow["details"] } }) =>
      setEvents((prev) => [{ id: env.callId, type: env.payload.spatialType, at: env.payload.at, details: env.payload.details ?? {} }, ...prev.filter((e) => e.id !== env.callId)].slice(0, 12));
    socket.on("clinova:journey:updated", onJourney);
    socket.on("clinova:navix:route", onJourney);
    socket.on("clinova:spatial:event", onSpatial);
    socket.on("connect", onJourney); // resync after reconnect
    return () => {
      socket.off("clinova:journey:updated", onJourney);
      socket.off("clinova:navix:route", onJourney);
      socket.off("clinova:spatial:event", onSpatial);
      socket.off("connect", onJourney);
    };
  }, [refresh]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-semibold text-body-text">Live on-site journeys</p>
        <span className="rounded-full bg-cobalt-blue/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-cobalt-blue">Firestore · NAVIX</span>
        {status && (
          <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${status.spatialService === "ok" ? "bg-cobalt-blue/10 text-cobalt-blue" : "bg-bright-red/10 text-bright-red"}`}>
            Spatial service: {status.spatialService}
          </span>
        )}
      </div>
      {error && <p className="rounded-xl border border-bright-red/30 bg-bright-red/5 p-3 text-xs text-bright-red">{error}</p>}
      {loaded && journeys.length === 0 && !error && (
        <p className="rounded-2xl border border-dashed border-cool-grey p-6 text-center text-xs text-secondary-text">
          No patient is on site yet. Issue a navigation link from a booked journey below, or book an appointment by phone first.
        </p>
      )}
      {journeys.map((j) => (
        <JourneyCard key={j.journeyId} j={j} onChange={refresh} />
      ))}
      <PendingJourneys onIssued={refresh} />
      <SpatialEventFeed events={events} />
    </div>
  );
}

function lastAt(j: StaffJourneyRow): string {
  return j.agentTimeline?.at(-1)?.at ?? "";
}

function AgentChain({ active, visited }: { active?: AirGent | null; visited: Set<AirGent> }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {AGENTS.map((a, i) => (
        <span key={a} className="flex items-center gap-1.5">
          <span
            title={AGENT_ROLE[a]}
            className={`rounded-full px-2.5 py-1 font-mono-clinova text-[10px] font-bold ${a === active ? "bg-cobalt-blue text-pure-white" : visited.has(a) ? "bg-cobalt-blue/10 text-cobalt-blue" : "bg-cool-grey text-secondary-text"}`}
          >
            {a}
          </span>
          {i < AGENTS.length - 1 && <span className="text-secondary-text">›</span>}
        </span>
      ))}
    </div>
  );
}

function JourneyCard({ j, onChange }: { j: StaffJourneyRow; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const nav = j.navigation;
  const visited = new Set((j.agentTimeline ?? []).map((t) => t.agent));
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      onChange();
    } catch (e) {
      setMsg(e instanceof JourneyApiError ? e.message : "Action failed");
    } finally {
      setBusy(false);
    }
  };
  const arrival = j.arrival?.status ?? "NOT_ARRIVED";

  return (
    <div className="rounded-2xl border border-cool-grey bg-pure-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-body-text">{j.patientName ?? `Patient ${j.patientId.slice(-6)}`}</p>
          <p className="text-xs text-secondary-text">
            {j.appointment ? `${j.appointment.departmentId} · ${j.appointment.date} ${j.appointment.time}` : "No active appointment"} · stage: {j.currentStage}
          </p>
        </div>
        <AgentChain active={j.activeAgent} visited={visited} />
      </div>

      <div className="mt-3 grid gap-2 text-xs sm:grid-cols-3">
        <div className="rounded-xl bg-soft-white px-3 py-2">
          <p className="text-[10px] uppercase tracking-wide text-secondary-text">Arrival (ARRIVA)</p>
          <p className={`mt-0.5 font-semibold ${arrival === "CONFIRMED" ? "text-cobalt-blue" : "text-body-text"}`}>
            {arrival === "CONFIRMED" ? `Confirmed (${j.arrival?.confirmedBy === "QR_ANCHOR" ? "QR scan" : "staff"})` : arrival === "NEAR_HOSPITAL" ? `Near hospital — not confirmed${j.arrival?.geofenceSource === "DEMO_SIMULATION" ? " (simulated)" : ""}` : "Not arrived"}
          </p>
        </div>
        <div className="rounded-xl bg-soft-white px-3 py-2">
          <p className="text-[10px] uppercase tracking-wide text-secondary-text">Navigation (NAVIX)</p>
          <p className={`mt-0.5 font-semibold ${nav?.status === "UNAVAILABLE" ? "text-bright-red" : "text-body-text"}`}>
            {!nav ? "—" : nav.status === "ROUTED" ? `To ${nav.destinationName} · ${nav.directions.length} steps` : nav.status === "COMPLETED" ? `Reached ${nav.destinationName}` : `Unavailable: ${nav.routeStatus}`}
          </p>
        </div>
        <div className="rounded-xl bg-soft-white px-3 py-2">
          <p className="text-[10px] uppercase tracking-wide text-secondary-text">Accessibility</p>
          <p className="mt-0.5 flex items-center gap-1 font-semibold text-body-text">
            {j.accessibility?.wheelchairAccessible ? (
              <>
                <Accessibility size={13} /> Wheelchair route
              </>
            ) : (
              "Standard route"
            )}
          </p>
        </div>
      </div>

      {nav && nav.status === "ROUTED" && (
        <ol className="mt-3 space-y-1 rounded-xl border border-cool-grey p-3 text-xs text-body-text">
          {nav.directions.map((d) => (
            <li key={d.step}>
              <span className="font-mono-clinova text-secondary-text">{d.step}.</span> {d.text}
            </li>
          ))}
          <li className="pt-1 text-[11px] text-secondary-text">
            Map v{nav.mapVersion}
            {nav.knownWalkingDistanceMetres != null && ` · ${Math.round(nav.knownWalkingDistanceMetres)} m measured walking`}
            {nav.estimatedWalkingSeconds != null && ` · ~${Math.max(1, Math.round(nav.estimatedWalkingSeconds / 60))} min walking (excludes lifts and waiting)`}
            {nav.estimateComplete === false && " · partial: some segments (e.g. lift) are not measured"}
          </li>
        </ol>
      )}
      {nav?.status === "UNAVAILABLE" && nav.reason && (
        <p className="mt-3 flex items-start gap-2 rounded-xl bg-bright-red/5 p-3 text-xs text-bright-red">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" /> {nav.reason} Staff have been alerted.
        </p>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        {arrival !== "CONFIRMED" && (
          <button disabled={busy} onClick={() => act(() => staffJourneyApi.checkIn(j.patientId))} className="rounded-lg bg-cobalt-blue px-3 py-1.5 text-xs font-semibold text-pure-white disabled:opacity-50">
            <MapPin size={12} className="mr-1 inline" /> Staff check-in
          </button>
        )}
        {nav?.status === "ROUTED" && (
          <button disabled={busy} onClick={() => act(() => staffJourneyApi.destinationReached(j.patientId))} className="rounded-lg bg-cobalt-blue px-3 py-1.5 text-xs font-semibold text-pure-white disabled:opacity-50">
            <CheckCircle2 size={12} className="mr-1 inline" /> Confirm reached {nav.destinationName}
          </button>
        )}
        {arrival === "CONFIRMED" && nav?.status !== "ROUTED" && j.activeAgent !== "CONTINUA" && j.currentStage !== "follow-up" && (
          <button disabled={busy} onClick={() => act(() => staffJourneyApi.handOff(j.patientId, "SERVIX"))} className="rounded-lg border border-cobalt-blue px-3 py-1.5 text-xs font-semibold text-cobalt-blue disabled:opacity-50">
            Hand off to SERVIX (Diagnostics)
          </button>
        )}
        {arrival === "CONFIRMED" && nav?.status !== "ROUTED" && j.currentStage !== "follow-up" && j.currentStage !== "billing" && (
          <button disabled={busy} onClick={() => act(() => staffJourneyApi.handOff(j.patientId, "CONTINUA", "Billing"))} className="rounded-lg border border-cobalt-blue px-3 py-1.5 text-xs font-semibold text-cobalt-blue disabled:opacity-50">
            Hand off to CONTINUA (Billing)
          </button>
        )}
        {j.activeAgent === "CONTINUA" && nav?.status !== "ROUTED" && j.currentStage !== "follow-up" && (
          <button disabled={busy} onClick={() => act(() => staffJourneyApi.handOff(j.patientId, "COMPLETE"))} className="rounded-lg border border-cool-grey px-3 py-1.5 text-xs font-semibold text-body-text disabled:opacity-50">
            Complete visit
          </button>
        )}
      </div>
      {msg && <p className="mt-2 text-xs text-bright-red">{msg}</p>}

      {(j.agentTimeline ?? []).length > 0 && (
        <details className="mt-3 text-xs">
          <summary className="cursor-pointer text-secondary-text">Agent timeline ({j.agentTimeline!.length})</summary>
          <ul className="mt-2 space-y-1">
            {j.agentTimeline!.map((t, i) => (
              <li key={i} className="text-body-text">
                <span className="font-mono-clinova text-[10px] font-bold text-cobalt-blue">{t.agent}</span> {new Date(t.at).toLocaleTimeString()} — {t.detail ?? t.action}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** Booked journeys not yet on site: staff can issue the patient's navigation link. */
function PendingJourneys({ onIssued }: { onIssued: () => void }) {
  const [rows, setRows] = useState<StaffJourneyRow[]>([]);
  const [link, setLink] = useState<{ patientId: string; url: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    staffJourneyApi
      .list()
      .then((r) => setRows(r.journeys.filter((j) => j.appointment && !j.arrival && !j.navigation).slice(0, 8)))
      .catch(() => setRows([]));
  }, [link]);
  if (rows.length === 0 && !link) return null;
  const issue = async (patientId: string) => {
    setErr(null);
    try {
      const r = await staffJourneyApi.issueLink(patientId);
      setLink({ patientId, url: `${window.location.origin}${r.path}` });
      onIssued();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not issue link");
    }
  };
  return (
    <div className="rounded-2xl border border-cool-grey bg-pure-white p-5">
      <p className="flex items-center gap-2 text-sm font-semibold text-body-text">
        <Link2 size={15} className="text-cobalt-blue" /> Booked, not yet on site
      </p>
      <ul className="mt-2 space-y-2">
        {rows.map((j) => (
          <li key={j.journeyId} className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-body-text">
              {j.patientName ?? `Patient ${j.patientId.slice(-6)}`} · {j.appointment?.departmentId} · {j.appointment?.date} {j.appointment?.time}
            </span>
            <button onClick={() => issue(j.patientId)} className="rounded-lg border border-cobalt-blue px-3 py-1 font-semibold text-cobalt-blue">
              Issue navigation link
            </button>
          </li>
        ))}
      </ul>
      {link && (
        <div className="mt-4 flex flex-wrap items-center gap-4 rounded-xl bg-soft-white p-3">
          <QrImage value={link.url} size={120} />
          <div className="min-w-0 flex-1 text-xs">
            <p className="font-semibold text-body-text">Patient navigation link (valid 12 hours)</p>
            <p className="mt-1 break-all text-secondary-text">{link.url}</p>
            <button onClick={() => navigator.clipboard?.writeText(link.url)} className="mt-2 inline-flex items-center gap-1 rounded-lg border border-cool-grey px-2 py-1 text-[11px] font-semibold text-body-text">
              <Copy size={11} /> Copy
            </button>
          </div>
        </div>
      )}
      {err && <p className="mt-2 text-xs text-bright-red">{err}</p>}
    </div>
  );
}

function SpatialEventFeed({ events }: { events: SpatialEventRow[] }) {
  return (
    <div className="rounded-2xl border border-cool-grey bg-pure-white p-5">
      <p className="flex items-center gap-2 text-sm font-semibold text-body-text">
        <Radio size={15} className="text-cobalt-blue" /> Spatial activity (live)
      </p>
      {events.length === 0 ? (
        <p className="mt-2 text-xs text-secondary-text">Mapping, validation and publishing events from Spatial Studio appear here as they happen.</p>
      ) : (
        <ul className="mt-2 space-y-1 text-xs">
          {events.map((e) => (
            <li key={e.id} className="flex flex-wrap gap-2 text-body-text">
              <span className="font-mono-clinova text-[10px] font-bold text-cobalt-blue">{e.type.replace("spatial.", "")}</span>
              <span className="text-secondary-text">{new Date(e.at).toLocaleTimeString()}</span>
              <span>
                {Object.entries(e.details)
                  .slice(0, 4)
                  .map(([k, v]) => `${k}: ${v}`)
                  .join(" · ")}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 flex items-center gap-1 text-[11px] text-secondary-text">
        <Navigation size={11} /> Routes always come from the latest published map; drafts are never used for patients.
      </p>
    </div>
  );
}
