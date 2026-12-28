import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { Accessibility, CheckCircle2, MapPin, Navigation, QrCode, ArrowUpDown } from "lucide-react";
import { patientJourneyApi, JourneyApiError, type Journey } from "../../services/journeyApi";
import { QrScanner } from "../spatial-studio/QrTools";

// =====================================================================
// Patient navigation (opened from the link reception issues). Talks only
// to the core backend with the link token; the core backend asks the
// spatial service for routes. Arrival and "reached" are confirmed by
// scanning the hospital's QR markers, never assumed.
// =====================================================================

const AGENT_SAYS: Record<string, string> = {
  ARRIVA: "ARRIVA is expecting you.",
  NAVIX: "NAVIX is guiding you.",
  CONSULTA: "CONSULTA has you for your consultation.",
  SERVIX: "SERVIX is handling your tests.",
  CONTINUA: "CONTINUA is handling checkout and follow-up.",
};

type Scan = "arrive" | "reached" | null;

export function PatientNavigatePage() {
  const { token = "" } = useParams();
  const api = patientJourneyApi(token);
  const [journey, setJourney] = useState<Journey | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [appointment, setAppointment] = useState<{ departmentId: string; date: string; time: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [scan, setScan] = useState<Scan>(null);
  const [busy, setBusy] = useState(false);
  const scannerSupported = typeof window !== "undefined" && "BarcodeDetector" in window;

  const load = useCallback(async () => {
    try {
      const r = await patientJourneyApi(token).get();
      setJourney(r.journey);
      setName(r.patientFirstName);
      setAppointment(r.appointment);
      setError(null);
    } catch (e) {
      setError(e instanceof JourneyApiError ? e.message : "Could not load your visit.");
    }
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  const run = async (fn: () => Promise<{ journey: Journey }>) => {
    setBusy(true);
    setNotice(null);
    try {
      setJourney((await fn()).journey);
    } catch (e) {
      if (e instanceof JourneyApiError) {
        if (e.journey) setJourney(e.journey);
        setNotice(e.message);
      } else setNotice("Something went wrong. Please ask a staff member.");
    } finally {
      setBusy(false);
    }
  };

  const onCode = (raw: string) => {
    const mode = scan;
    setScan(null);
    // The scanner also accepts the short code printed under the QR (cla_�).
    const code = raw.trim();
    const payload = code.startsWith("clinova://anchor/") ? code : `clinova://anchor/${code}`;
    if (mode === "arrive") run(() => api.arrive(payload));
    if (mode === "reached") run(() => api.reached(payload));
  };

  if (error) {
    return (
      <Shell>
        <p className="rounded-2xl bg-bright-red/5 p-5 text-sm text-bright-red">{error}</p>
      </Shell>
    );
  }
  if (!journey) {
    return (
      <Shell>
        <p className="text-sm text-secondary-text">Loading your visit…</p>
      </Shell>
    );
  }

  const arrival = journey.arrival?.status ?? "NOT_ARRIVED";
  const nav = journey.navigation;
  const wheelchair = !!journey.accessibility?.wheelchairAccessible;

  return (
    <Shell>
      <p className="text-lg font-semibold text-midnight-navy">{name ? `Hello, ${name}` : "Your hospital visit"}</p>
      {appointment && (
        <p className="mt-1 text-sm text-secondary-text">
          {appointment.departmentId} · {appointment.date} at {appointment.time}
        </p>
      )}
      {journey.activeAgent && <p className="mt-3 text-xs font-semibold text-cobalt-blue">{AGENT_SAYS[journey.activeAgent]}</p>}

      {notice && <p className="mt-4 rounded-xl bg-bright-red/5 p-3 text-sm text-bright-red">{notice}</p>}

      {scan && (
        <div className="mt-4">
          <QrScanner supported={scannerSupported} onCode={onCode} onCancel={() => setScan(null)} />
        </div>
      )}

      {!scan && arrival !== "CONFIRMED" && (
        <div className="mt-6 space-y-3">
          <Step icon={<MapPin size={18} />} title={arrival === "NEAR_HOSPITAL" ? "You're near the hospital" : "On your way?"}>
            {arrival === "NEAR_HOSPITAL"
              ? "When you're inside, scan the QR code at the entrance or reception to check in."
              : "When you reach the hospital, scan the QR code at the entrance or reception."}
          </Step>
          {arrival === "NOT_ARRIVED" && (
            <button disabled={busy} onClick={() => run(() => api.geofence("DEMO_SIMULATION"))} className="w-full rounded-xl border border-cool-grey py-3 text-sm font-semibold text-body-text">
              I'm near the hospital <span className="text-xs font-normal text-secondary-text">(demo: simulates a geofence signal)</span>
            </button>
          )}
          <button disabled={busy} onClick={() => setScan("arrive")} className="w-full rounded-xl bg-cobalt-blue py-3 text-sm font-semibold text-pure-white">
            <QrCode size={16} className="mr-2 inline" /> Scan entrance QR to check in
          </button>
        </div>
      )}

      {!scan && arrival === "CONFIRMED" && nav && (
        <div className="mt-6 space-y-4">
          {nav.status === "ROUTED" && (
            <>
              <div className="rounded-2xl bg-midnight-navy p-5 text-pure-white">
                <p className="flex items-center gap-2 text-xs uppercase tracking-wide text-cool-grey">
                  <Navigation size={14} /> Route to
                </p>
                <p className="mt-1 text-xl font-semibold">{nav.destinationName}</p>
                <p className="mt-1 text-xs text-cool-grey">
                  {/* Only state a total when every segment was measured (contract v1.1: estimateComplete). */}
                  {nav.estimateComplete && nav.distanceMetres != null ? `About ${Math.round(nav.distanceMetres)} m` : "Follow the steps below"}
                  {nav.floorTransitions.length > 0 && ` · ${nav.floorTransitions.length} floor change`}
                  {wheelchair && " · wheelchair accessible"}
                </p>
              </div>
              <ol className="space-y-2">
                {nav.directions.map((d) => (
                  <li key={d.step} className={`flex gap-3 rounded-xl border p-3 text-sm ${d.kind === "FLOOR_TRANSITION" ? "border-cobalt-blue/40 bg-cobalt-blue/5" : "border-cool-grey bg-pure-white"}`}>
                    <span className="font-mono-clinova text-xs font-bold text-cobalt-blue">{d.step}</span>
                    <span className="text-body-text">
                      {d.kind === "FLOOR_TRANSITION" && <ArrowUpDown size={13} className="mr-1 inline text-cobalt-blue" />}
                      {d.text}
                    </span>
                  </li>
                ))}
              </ol>
              <button disabled={busy} onClick={() => run(() => api.accessibility(!wheelchair))} className="w-full rounded-xl border border-cool-grey py-3 text-sm font-semibold text-body-text">
                <Accessibility size={16} className="mr-2 inline" /> {wheelchair ? "Use the standard route" : "I need a wheelchair-accessible route"}
              </button>
              <button disabled={busy} onClick={() => setScan("reached")} className="w-full rounded-xl bg-cobalt-blue py-3 text-sm font-semibold text-pure-white">
                <QrCode size={16} className="mr-2 inline" /> I've arrived — scan the QR at {nav.destinationName}
              </button>
            </>
          )}
          {nav.status === "COMPLETED" && (
            <Step icon={<CheckCircle2 size={18} />} title={`You're at ${nav.destinationName}`}>
              Please take a seat. Staff will call you. If you're sent somewhere else next, your new route will appear here.
            </Step>
          )}
          {nav.status === "UNAVAILABLE" && (
            <Step icon={<MapPin size={18} />} title="Please ask at reception">
              We can't show a route to {nav.destinationName} right now. A staff member has been alerted and will guide you.
            </Step>
          )}
          <button onClick={load} className="w-full text-xs text-secondary-text underline">
            Refresh
          </button>
        </div>
      )}
      <p className="mt-8 text-[11px] text-secondary-text">Directions come from the hospital's published map. If anything looks different from what you see, ask any staff member.</p>
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-soft-white px-4 py-6">
      <div className="mx-auto max-w-md">
        <p className="mb-5 font-heading text-base font-bold text-midnight-navy">
          CLINOVA<span className="text-bright-red">.</span> <span className="text-xs font-normal text-secondary-text">Hospital navigation</span>
        </p>
        {children}
      </div>
    </div>
  );
}

function Step({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="flex gap-3 rounded-2xl border border-cool-grey bg-pure-white p-4">
      <span className="mt-0.5 text-cobalt-blue">{icon}</span>
      <div>
        <p className="text-sm font-semibold text-body-text">{title}</p>
        <p className="mt-1 text-xs text-secondary-text">{children}</p>
      </div>
    </div>
  );
}
