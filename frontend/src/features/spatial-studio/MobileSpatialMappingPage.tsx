import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { AlertTriangle, Camera, Check, Clock, Smartphone } from "lucide-react";
import { SpatialApiError, sessionApi, spatialApi, type Floor, type SessionSummary } from "../../services/spatialApi";
import { browserEnv, detectCapabilities, type CapabilityReport } from "./arCapabilities";
import { PencilWorkspace } from "./PencilWorkspace";
import { QuickDeploy } from "./QuickDeploy";

type Ctx = { session: SessionSummary & { hospitalId: string; buildingId: string; mapId: string }; building: { id: string; name: string }; floor: Floor; hospitalId: string };

/**
 * Mobile mapping PWA, opened from the link generated in Spatial Studio: /spatial-map/:sessionToken.
 * The token is the only credential. It is limited to one hospital, building and floor, expires, and can be revoked.
 */
export function MobileSpatialMappingPage() {
  const { sessionToken = "" } = useParams();
  const api = useMemo(() => sessionApi(sessionToken), [sessionToken]);
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [error, setError] = useState<{ title: string; body: string } | null>(null);
  const [caps, setCaps] = useState<CapabilityReport | null>(null);
  const [started, setStarted] = useState(false);
  const [planUrl, setPlanUrl] = useState<string | null>(null);
  const [done, setDone] = useState<{ valid: boolean; errors: number; warnings: number } | null>(null);
  const [installEvt, setInstallEvt] = useState<(Event & { prompt: () => Promise<void> }) | null>(null);

  useEffect(() => {
    document.title = "CLINOVA Mapping";
    const onInstall = (e: Event) => { e.preventDefault(); setInstallEvt(e as Event & { prompt: () => Promise<void> }); };
    window.addEventListener("beforeinstallprompt", onInstall);
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/spatial-sw.js").catch(() => undefined);
    return () => window.removeEventListener("beforeinstallprompt", onInstall);
  }, []);

  useEffect(() => {
    let live = true;
    detectCapabilities(browserEnv()).then((c) => live && setCaps(c));
    api.context().then(
      async (c) => {
        if (!live) return;
        setCtx(c as Ctx);
        if (c.floor.plan?.assetId) spatialApi.assetUrl(c.floor.plan.assetId, { kind: "session", token: sessionToken }).then((u) => live && setPlanUrl(u)).catch(() => undefined);
      },
      (e: unknown) => {
        if (!live) return;
        if (e instanceof SpatialApiError) {
          if (e.code === "session_expired") setError({ title: "This link has expired", body: "Mapping links are short lived. Ask the administrator to generate a new one in Spatial Studio." });
          else if (e.code === "session_revoked") setError({ title: "This link was revoked", body: "An administrator turned this mapping link off. Ask for a new one." });
          else if (e.status === 401) setError({ title: "This link is not valid", body: "Check that the whole link was copied, or scan the QR code again." });
          else setError({ title: "Could not open the mapping session", body: e.message });
        } else setError({ title: "Could not open the mapping session", body: "Unexpected error." });
      },
    );
    return () => { live = false; };
  }, [api, sessionToken]);

  const begin = async () => {
    if (!caps) return;
    try {
      await api.connect({ webxr: caps.immersiveAr, camera: caps.camera, qrScan: caps.qrScan, secureContext: caps.secureContext, mode: caps.mode });
      setStarted(true);
    } catch (e) {
      setError({ title: "Could not start", body: e instanceof SpatialApiError ? e.message : "Unexpected error." });
    }
  };

  if (error) {
    return (
      <Shell>
        <div className="mx-auto mt-16 max-w-sm space-y-3 px-6 text-center">
          <Clock className="mx-auto text-bright-red" />
          <h1 className="font-heading text-lg font-bold text-midnight-navy">{error.title}</h1>
          <p className="text-sm text-secondary-text">{error.body}</p>
        </div>
      </Shell>
    );
  }
  if (!ctx || !caps) return <Shell><p className="mt-24 text-center text-sm text-secondary-text" role="status">Checking your mapping link…</p></Shell>;

  if (done || ctx.session.status === "SUBMITTED") {
    return (
      <Shell>
        <div className="mx-auto mt-16 max-w-sm space-y-3 px-6 text-center">
          <Check className="mx-auto text-cobalt-blue" size={32} />
          <h1 className="font-heading text-lg font-bold text-midnight-navy">Mapping submitted</h1>
          <p className="text-sm text-secondary-text">
            {!done ? "This mapping was already submitted." : done.valid ? "The automatic checks passed." : `The automatic checks found ${done.errors} problem(s) that need fixing before it can be published.`} Return to Spatial Studio to review, validate and publish.
          </p>
          <p className="text-xs text-secondary-text">This link is now closed.</p>
        </div>
      </Shell>
    );
  }

  if (!started) {
    return (
      <Shell>
        <div className="mx-auto max-w-md space-y-4 px-5 pb-10 pt-6">
          <div className="rounded-2xl bg-pure-white p-4 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-secondary-text">You are mapping</p>
            <p className="mt-1 font-heading text-lg font-bold text-midnight-navy">{ctx.building.name}</p>
            <p className="text-sm">{ctx.floor.name} · hospital <span className="font-mono text-xs">{ctx.hospitalId}</span></p>
            <p className="mt-2 text-xs text-secondary-text">Mode: {ctx.session.mode === "QUICK" ? "Quick Deployment (photos and QR markers)" : "AR Pencil (draw patient pathways)"}. This link expires {new Date(ctx.session.expiresAt).toLocaleString()}.</p>
            <p className="mt-1 text-xs text-secondary-text">Access: authorised mapping link issued by a CLINOVA administrator. It can only edit this floor.</p>
          </div>

          <div className="rounded-2xl bg-pure-white p-4 text-sm shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-secondary-text">This phone</p>
            <ul className="mt-2 space-y-1.5">
              <Cap ok={caps.secureContext} label="Secure connection (HTTPS)" />
              <Cap ok={caps.camera} label="Camera" />
              <Cap ok={caps.immersiveAr} label="WebXR augmented reality" />
              <Cap ok={caps.qrScan} label="QR scanning" warn="Type the QR code instead" />
              <Cap ok={caps.geolocation} label="Location (approximate)" />
            </ul>
            {ctx.session.mode === "AR_PENCIL" && (
              <p className={`mt-3 rounded-xl p-2.5 text-xs ${caps.mode === "WEBXR_AR" ? "bg-cobalt-blue/10 text-cobalt-blue" : "bg-bright-red/10 text-bright-red"}`}>
                {caps.mode === "WEBXR_AR" ? "AR mapping is available. You can also switch to the floor plan view at any time." : "AR is not available here, so you will draw on a floor plan. It works fully and can be published, but it is not augmented reality."}
              </p>
            )}
            {caps.notes.map((n) => <p key={n} className="mt-1 text-[11px] text-secondary-text">{n}</p>)}
          </div>

          <button type="button" onClick={begin} className="flex w-full items-center justify-center gap-2 rounded-full bg-midnight-navy py-4 text-sm font-semibold text-pure-white">
            <Camera size={16} /> {ctx.session.mode === "QUICK" ? "Start" : "Start mapping"}
          </button>
          <p className="text-center text-[11px] text-secondary-text">The camera is only requested when you start AR, scan a QR code or take a photo.</p>
          {installEvt && <button type="button" onClick={() => void installEvt.prompt()} className="flex w-full items-center justify-center gap-2 rounded-full border border-cool-grey py-3 text-sm"><Smartphone size={14} /> Install on this phone</button>}
        </div>
      </Shell>
    );
  }

  return ctx.session.mode === "QUICK" ? (
    <Shell>
      <QuickDeploy api={api} hospitalId={ctx.hospitalId} buildingId={ctx.building.id} buildingName={ctx.building.name} floor={ctx.floor} />
    </Shell>
  ) : (
    <PencilWorkspace api={api} hospitalId={ctx.hospitalId} buildingId={ctx.building.id} floor={ctx.floor} mapId={ctx.session.mapId} caps={caps} planUrl={planUrl} onSubmitted={setDone} />
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-soft-white">
      <header className="bg-midnight-navy px-4 py-3 text-pure-white">
        <p className="font-heading text-base font-bold">CLINOVA<span className="text-bright-red">.</span> Mapping</p>
      </header>
      {children}
    </div>
  );
}

function Cap({ ok, label, warn }: { ok: boolean; label: string; warn?: string }) {
  return (
    <li className="flex items-center gap-2">
      {ok ? <Check size={14} className="text-cobalt-blue" /> : <AlertTriangle size={14} className="text-bright-red" />}
      <span>{label}</span>
      {!ok && warn && <span className="text-xs text-secondary-text">· {warn}</span>}
    </li>
  );
}
