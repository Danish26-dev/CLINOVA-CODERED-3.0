import { useCallback, useEffect, useState } from "react";
import { Copy, Link2, Route, Smartphone } from "lucide-react";
import { getRealtimeSocket } from "../../services/realtimeClient";
import { QrImage } from "../spatial-studio/QrTools";
import { AgentAvatar } from "../airgent-app/AgentAvatar";
import { AGENTS } from "../airgent-app/agents";

const API = import.meta.env.VITE_BACKEND_URL || "";
const staffHeaders = (): Record<string, string> => {
  const t = sessionStorage.getItem("clinova_staff_token");
  return t ? { "x-clinova-staff-token": t } : {};
};

interface DeploymentRow {
  deploymentId: string;
  status: "DRAFT" | "ACTIVE" | "ARCHIVED";
  destinationName: string | null;
  pathLengthM: number;
  pointCount: number;
  deployedAt?: string | null;
  gps: { accuracyM: number } | null;
  agents: Array<{ agent: string; hasPhoto: boolean }>;
  demo?: boolean;
  trackingMode?: "ar" | "compass";
}

/** CLINOVA Command: create the operator link and see what's deployed. */
export function DeployAirgentsPage() {
  const [hospitalId, setHospitalId] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [rows, setRows] = useState<DeploymentRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [departments, setDepartments] = useState<string[]>([]);
  const [demoDept, setDemoDept] = useState("");
  const [demoTurn, setDemoTurn] = useState<"right" | "left">("right");
  const [demoBusy, setDemoBusy] = useState(false);
  const [demoDone, setDemoDone] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`${API}/api/airgent-deployments`, { headers: staffHeaders() });
      if (!r.ok) throw new Error(`Could not load deployments (${r.status})`);
      const j = (await r.json()) as { deployments: DeploymentRow[]; departments?: string[] };
      setRows(j.deployments);
      setDepartments(j.departments ?? []);
      setDemoDept((d) => d || (j.departments ?? [])[0] || "");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load deployments");
    }
  }, []);

  useEffect(() => {
    fetch(`${API}/api/config/public`).then((r) => r.json()).then((c: { hospitalId: string }) => setHospitalId(c.hospitalId)).catch(() => undefined);
    load();
    const socket = getRealtimeSocket();
    socket.on("clinova:airgents:deployed", load);
    return () => {
      socket.off("clinova:airgents:deployed", load);
    };
  }, [load]);

  const createLink = async () => {
    setError(null);
    try {
      const r = await fetch(`${API}/api/airgent-deployments`, { method: "POST", headers: staffHeaders() });
      if (!r.ok) throw new Error(`Could not create a link (${r.status})`);
      const j = (await r.json()) as { path: string };
      setLink(`${window.location.origin}${j.path}`);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create a link");
    }
  };

  const createDemo = async () => {
    setError(null);
    setDemoDone(null);
    setDemoBusy(true);
    try {
      const r = await fetch(`${API}/api/airgent-deployments/demo-path`, { method: "POST", headers: { ...staffHeaders(), "content-type": "application/json" }, body: JSON.stringify({ destinationName: demoDept, turn: demoTurn }) });
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { message?: string }).message ?? `Could not create the demo path (${r.status})`);
      setDemoDone(`Demo path to ${demoDept} is live (turns ${demoTurn} at NAVIX).`);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create the demo path");
    } finally {
      setDemoBusy(false);
    }
  };

  const patientUrl = hospitalId ? `${window.location.origin}/app/visit/${hospitalId}` : null;
  const live = rows.filter((r) => r.status === "ACTIVE");

  return (
    <div>
      <h1 className="text-2xl font-semibold text-midnight-navy">Deploy AirGents</h1>
      <p className="mt-1 text-sm text-secondary-text">Place the five AirGents on site with a phone: photo of each spot, then draw the path in the camera.</p>
      <div className="mt-4 flex gap-1">{AGENTS.map((a) => <AgentAvatar key={a} agent={a} size={40} />)}</div>
      {error && <p className="mt-4 rounded-xl bg-bright-red/5 p-3 text-sm text-bright-red">{error}</p>}

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-cool-grey bg-pure-white p-5">
          <p className="flex items-center gap-2 text-sm font-semibold text-body-text"><Link2 size={16} className="text-cobalt-blue" /> 1. Deployment link for your phone</p>
          <p className="mt-1 text-xs text-secondary-text">Open the CLINOVA app on an Android phone (Chrome), paste this link, and follow the steps. Valid 24 hours.</p>
          <button onClick={createLink} className="mt-3 rounded-xl bg-cobalt-blue px-4 py-2 text-sm font-semibold text-pure-white">Create deployment link</button>
          {link && <LinkBox url={link} />}
        </div>
        <div className="rounded-2xl border border-cool-grey bg-pure-white p-5">
          <p className="flex items-center gap-2 text-sm font-semibold text-body-text"><Smartphone size={16} className="text-cobalt-blue" /> 2. Patient app</p>
          <p className="mt-1 text-xs text-secondary-text">Patients open this on their phone. ARRIVA alerts them near the entrance and checks them in with the last 4 digits of their number.</p>
          {patientUrl && <LinkBox url={patientUrl} />}
        </div>
      </div>

      <div className="mt-4 rounded-2xl border border-cool-grey bg-pure-white p-5">
        <p className="flex items-center gap-2 text-sm font-semibold text-body-text"><Route size={16} className="text-cobalt-blue" /> 3. Demo path (for presentations)</p>
        <p className="mt-1 text-xs text-secondary-text">Creates a ready-made 32 m path in compass mode: 8 m straight to NAVIX, then a turn, with an agent every 8 m. The patient can walk it with the joystick anywhere. It replaces that department's current path.</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <select value={demoDept} onChange={(e) => setDemoDept(e.target.value)} className="rounded-xl border border-cool-grey px-3 py-2 text-sm">
            {departments.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
          <select value={demoTurn} onChange={(e) => setDemoTurn(e.target.value as "right" | "left")} className="rounded-xl border border-cool-grey px-3 py-2 text-sm">
            <option value="right">turns right</option>
            <option value="left">turns left</option>
          </select>
          <button disabled={!demoDept || demoBusy} onClick={createDemo} className="rounded-xl bg-cobalt-blue px-4 py-2 text-sm font-semibold text-pure-white disabled:opacity-50">{demoBusy ? "Creating…" : "Create demo path"}</button>
        </div>
        {demoDone && <p className="mt-2 text-xs font-semibold text-emerald-700">{demoDone}</p>}
      </div>

      <div className="mt-6 rounded-2xl border border-cool-grey bg-pure-white p-5">
        <p className="text-sm font-semibold text-body-text">Deployed paths</p>
        {live.length === 0 ? (
          <p className="mt-2 text-xs text-secondary-text">Nothing deployed yet.</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {live.map((d) => (
              <li key={d.deploymentId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-soft-white px-4 py-3 text-sm">
                <span className="font-semibold text-body-text">To {d.destinationName ?? "—"}{d.demo && <span className="ml-2 rounded-full bg-cobalt-blue/10 px-2 py-0.5 text-[10px] font-bold text-cobalt-blue">DEMO</span>}{d.trackingMode === "compass" && <span className="ml-1 rounded-full bg-soft-white px-2 py-0.5 text-[10px] text-secondary-text">compass</span>}</span>
                <span className="text-xs text-secondary-text">
                  {d.pathLengthM.toFixed(1)} m · {d.agents.filter((a) => a.hasPhoto).length}/5 photos · {d.gps ? `entrance GPS ±${d.gps.accuracyM} m` : "no entrance GPS"} · {d.deployedAt ? new Date(d.deployedAt).toLocaleString() : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function LinkBox({ url }: { url: string }) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-4 rounded-xl bg-soft-white p-3">
      <QrImage value={url} size={130} />
      <div className="min-w-0 flex-1 text-xs">
        <p className="break-all text-secondary-text">{url}</p>
        <button onClick={() => navigator.clipboard?.writeText(url)} className="mt-2 inline-flex items-center gap-1 rounded-lg border border-cool-grey px-2 py-1 text-[11px] font-semibold text-body-text">
          <Copy size={11} /> Copy
        </button>
      </div>
    </div>
  );
}
