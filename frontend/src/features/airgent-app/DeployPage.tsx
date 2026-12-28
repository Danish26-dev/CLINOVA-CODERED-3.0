import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useParams, useSearchParams, Link } from "react-router-dom";
import { Camera, Check, MapPin, Pause, Play, Square, RotateCcw } from "lucide-react";
import * as THREE from "three";
import { AgentAvatar } from "./AgentAvatar";
import { AGENTS, AGENT_COLOR, AGENT_ROLE, type AirGent, type FloorPoint } from "./agents";
import { operatorApi, AppApiError, type DeploySession } from "./airgentApi";
import { animateAgent, arSupported, buildPath, createAgent, disposeGroup, startAr, waitForElement, type AgentObject, type ArRuntime } from "./arScene";
import { compressPhoto, isInstalledApp, openInChromeHref, setupPwa, speak } from "./pwa";

type Rec = "idle" | "recording" | "paused";
type Placement = { agent: AirGent; pointIndex: number };
const MIN_STEP_M = 0.12;

export function DeployPage() {
  const { token = "" } = useParams();
  const [params] = useSearchParams();
  const simulate = params.get("simulate") === "1";
  const api = useRef(operatorApi(token)).current;
  const [session, setSession] = useState<DeploySession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [destination, setDestination] = useState<string>("");
  const [photos, setPhotos] = useState<Partial<Record<AirGent, string>>>({});
  const [uploading, setUploading] = useState<AirGent | null>(null);
  const [gps, setGps] = useState<{ lat: number; lng: number; accuracyM: number } | null>(null);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [arOk, setArOk] = useState<boolean | null>(null);
  const [phase, setPhase] = useState<"setup" | "ar" | "review" | "done">("setup");
  const [rec, setRec] = useState<Rec>("idle");
  const [stats, setStats] = useState({ points: 0, lengthM: 0 });
  const [placements, setPlacements] = useState<Placement[]>([]);
  const [saving, setSaving] = useState(false);

  // Mutable state used inside the XR animation loop.
  const overlayRef = useRef<HTMLDivElement>(null);
  const rtRef = useRef<ArRuntime | null>(null);
  const recRef = useRef<Rec>("idle");
  const pointsRef = useRef<FloorPoint[]>([]);
  const placementsRef = useRef<Placement[]>([]);
  const agentObjs = useRef<AgentObject[]>([]);
  const pathGroup = useRef<THREE.Group | null>(null);
  const dirty = useRef(false);
  const lastRebuild = useRef(0);
  const lastInfo = useRef(0);
  const lengthRef = useRef(0);
  const stopRequested = useRef(false);
  const [arInfo, setArInfo] = useState<{ tracking: boolean; frames: number; trackedFrames: number; seconds: number; space: string; error: string | null } | null>(null);
  const installed = isInstalledApp();

  // The drawing is saved on the phone as you go, so leaving AR (Stop, back button,
  // or Android closing the camera) always lands on Review with Deploy, never loses the path.
  const draftKey = `clinova-deploy-draft:${token}`;
  const saveDraft = useCallback(() => {
    try {
      localStorage.setItem(draftKey, JSON.stringify({ points: pointsRef.current, placements: placementsRef.current, lengthM: lengthRef.current }));
    } catch {
      /* storage full or blocked */
    }
  }, [draftKey]);
  const clearDraft = () => localStorage.removeItem(draftKey);

  useEffect(() => {
    setupPwa();
    arSupported().then(setArOk);
    let live = true;
    api
      .session()
      .then((s) => {
        if (!live) return; // a stale load must not reset choices made since
        setSession(s);
        setDestination(s.deployment.destinationName ?? s.hospital.departments[0] ?? "");
        setGps(s.deployment.gps);
        const have: Partial<Record<AirGent, string>> = {};
        for (const a of s.deployment.agents) if (a.hasPhoto) have[a.agent] = "uploaded";
        setPhotos(have);
        try {
          const d = JSON.parse(localStorage.getItem(draftKey) ?? "null") as { points: FloorPoint[]; placements: Placement[]; lengthM: number } | null;
          if (d && s.deployment.status === "DRAFT" && d.points?.length && d.placements?.length) {
            pointsRef.current = d.points;
            placementsRef.current = d.placements;
            lengthRef.current = d.lengthM ?? 0;
            setPlacements(d.placements);
            setStats({ points: d.points.length, lengthM: d.lengthM ?? 0 });
            setPhase("review");
          }
        } catch {
          /* ignore a corrupt draft */
        }
      })
      .catch((e) => live && setError(e instanceof AppApiError ? e.message : "Could not open this deployment link."));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  const takePhoto = async (agent: AirGent, file: File | undefined) => {
    if (!file) return;
    setUploading(agent);
    setNotice(null);
    try {
      const blob = await compressPhoto(file);
      await api.photo(agent, blob);
      setPhotos((p) => ({ ...p, [agent]: URL.createObjectURL(blob) }));
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Photo upload failed.");
    } finally {
      setUploading(null);
    }
  };

  const recordGps = () => {
    if (!navigator.geolocation) return setNotice("This phone has no location service.");
    setGpsBusy(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        const g = { lat: p.coords.latitude, lng: p.coords.longitude, accuracyM: Math.round(p.coords.accuracy) };
        setGps(g);
        setGpsBusy(false);
        api.details({ gps: g }).catch(() => undefined);
      },
      () => {
        setGpsBusy(false);
        setNotice("Location permission was refused, so patients won't get the 'you're near the hospital' alert. You can still deploy.");
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  };

  // ---------------- recording ----------------
  const placeAgent = useCallback((agent: AirGent, pointIndex: number, at: FloorPoint) => {
    const rt = rtRef.current;
    const next = [...placementsRef.current.filter((p) => p.agent !== agent), { agent, pointIndex }];
    placementsRef.current = next;
    setPlacements(next);
    dirty.current = true;
    if (rt) {
      const obj = createAgent(agent, at, rt.floorY);
      rt.scene.add(obj.group);
      agentObjs.current.push(obj);
    }
    navigator.vibrate?.(60);
  }, []);

  const addPoint = (p: FloorPoint, force = false) => {
    const pts = pointsRef.current;
    const last = pts[pts.length - 1];
    if (last) {
      const d = Math.hypot(p[0] - last[0], p[2] - last[2]);
      if (d < MIN_STEP_M && !force) return;
      lengthRef.current += d;
    }
    pts.push(p);
    dirty.current = true;
  };

  const onFrame = useCallback((rt: ArRuntime, t: number, cam: THREE.Vector3) => {
    // Only record while ARCore is tracking; an untracked pose is not a real position.
    if (recRef.current === "recording" && rt.status.tracking) addPoint(rt.devicePoint());
    for (const a of agentObjs.current) animateAgent(a, t, cam);
    if (dirty.current && t - lastRebuild.current > 300) {
      lastRebuild.current = t;
      dirty.current = false;
      if (pathGroup.current) disposeGroup(pathGroup.current);
      pathGroup.current = buildPath(pointsRef.current, placementsRef.current, rt.floorY);
      rt.scene.add(pathGroup.current);
      setStats({ points: pointsRef.current.length, lengthM: lengthRef.current });
      saveDraft();
    }
    if (t - lastInfo.current > 400) {
      lastInfo.current = t;
      const s = rt.status;
      setArInfo({ tracking: s.tracking, frames: s.frames, trackedFrames: s.trackedFrames, seconds: (performance.now() - s.startedAt) / 1000, space: s.space, error: s.error });
    }
  }, [saveDraft]);

  const resetDrawing = () => {
    pointsRef.current = [];
    placementsRef.current = [];
    lengthRef.current = 0;
    agentObjs.current = [];
    pathGroup.current = null;
    stopRequested.current = false;
    clearDraft();
    setArInfo(null);
    setPlacements([]);
    setStats({ points: 0, lengthM: 0 });
    recRef.current = "idle";
    setRec("idle");
  };

  const openCamera = async () => {
    setNotice(null);
    resetDrawing();
    // Don't await: Chrome only allows the AR request shortly after the tap.
    void api.details({ destinationName: destination || null }).catch(() => undefined);
    setPhase("ar");
    if (simulate) return;
    try {
      const overlay = await waitForElement(overlayRef); // the overlay must be in the DOM before AR starts
      rtRef.current = await startAr({
        overlay,
        onFrame,
        onSelect: () => tapRef.current(),
        onEnd: () => {
          rtRef.current = null;
          // Stop (or Android's back button after drawing) always goes to Review, never back to setup.
          setStats({ points: pointsRef.current.length, lengthM: lengthRef.current });
          setPhase(stopRequested.current || pointsRef.current.length >= 1 ? "review" : "setup");
        },
      });
      if (!rtRef.current.hasOverlay) speak("This phone hides the buttons in camera mode, so use taps. Stand at ARRIVA's spot and tap the screen to start drawing.");
    } catch (e) {
      rtRef.current = null;
      setPhase("setup");
      setNotice(e instanceof Error ? e.message : "Could not start the camera in AR.");
    }
  };

  const start = () => {
    const rt = rtRef.current;
    const p: FloorPoint = rt ? rt.devicePoint() : [0, 0, 0];
    pointsRef.current = [p];
    recRef.current = "recording";
    setRec("recording");
    // ARRIVA stands where you start: that's the spot patients align from.
    placeAgent("ARRIVA", 0, p);
    if (simulate) simulateWalk();
  };
  const pause = () => {
    recRef.current = "paused";
    setRec("paused");
  };
  const resume = () => {
    recRef.current = "recording";
    setRec("recording");
  };
  const stop = () => {
    stopRequested.current = true;
    recRef.current = "idle";
    setRec("idle");
    setStats({ points: pointsRef.current.length, lengthM: lengthRef.current });
    saveDraft();
    // Show Review first, then close the camera, so the app never lands back on setup.
    setPhase("review");
    const rt = rtRef.current;
    if (rt) setTimeout(() => rt.end(), 50);
  };
  const nextAgent = AGENTS.find((a) => !placements.some((p) => p.agent === a)) ?? null;
  const placeNext = () => {
    if (!nextAgent) return;
    const pts = pointsRef.current;
    const at = rtRef.current ? rtRef.current.devicePoint() : pts[pts.length - 1];
    addPoint(at, true); // every agent gets its own point, even if the phone hasn't moved
    placeAgent(nextAgent, pointsRef.current.length - 1, pointsRef.current[pointsRef.current.length - 1]);
  };

  /** Tap-only control for phones whose Chrome won't show the HTML overlay in AR:
   *  tap 1 starts (ARRIVA), each next tap places the next agent, the last tap stops.
   *  Kept in a ref so the XR 'select' listener always sees the current state. */
  const tapRef = useRef<() => void>(() => undefined);
  tapRef.current = () => {
    if (recRef.current === "idle") {
      start();
      speak("Drawing. Walk, and tap to place NAVIX.");
    } else if (recRef.current === "paused") {
      resume();
    } else if (nextAgent) {
      const after = AGENTS[AGENTS.indexOf(nextAgent) + 1];
      placeNext();
      speak(after ? `${nextAgent} placed. Tap to place ${after}.` : `${nextAgent} placed. All five agents are placed. Tap again to finish.`);
    } else {
      speak("Path finished.");
      stop();
    }
  };

  /** Laptop-only simulation (?simulate=1): walks a gentle 12 m curve. */
  const simulateWalk = () => {
    let i = 0;
    const timer = setInterval(() => {
      if (recRef.current === "paused") return;
      if (recRef.current !== "recording" || i > 60) return clearInterval(timer);
      i++;
      addPoint([Math.round(Math.sin(i / 20) * 1.5 * 1000) / 1000, 0, -i * 0.2]);
      setStats({ points: pointsRef.current.length, lengthM: lengthRef.current });
    }, 40);
  };

  const deploy = async () => {
    if (placements.length < 5) return setNotice(`Place every agent first. Next: ${nextAgent}.`);
    setSaving(true);
    setNotice(null);
    try {
      await api.deploy({ path: pointsRef.current, agents: placements.map((p) => ({ agent: p.agent, pointIndex: p.pointIndex })), destinationName: destination || null, gps });
      clearDraft();
      setPhase("done");
    } catch (e) {
      setNotice(e instanceof AppApiError ? e.message : "Could not deploy. Try again.");
    } finally {
      setSaving(false);
    }
  };

  // ---------------- render ----------------
  if (error) return <Shell><p className="rounded-2xl bg-bright-red/10 p-5 text-sm text-bright-red">{error}</p><Link to="/app/" className="mt-4 block text-sm text-pure-white/70 underline">Back</Link></Shell>;
  if (!session) return <Shell><p className="text-sm text-pure-white/70">Opening deployment…</p></Shell>;

  if (phase === "ar") {
    return (
      <div ref={overlayRef} className="fixed inset-0 z-50 flex flex-col justify-between bg-transparent p-4 text-pure-white" style={{ background: simulate ? "#0B1020" : "transparent" }}>
        <div className="flex items-start justify-between gap-2">
          <div className="rounded-2xl bg-black/60 px-4 py-2">
            <p className="text-xs font-bold uppercase tracking-wide">{rec === "recording" ? "● Drawing" : rec === "paused" ? "Paused" : "Ready"}{simulate && " · SIMULATION"}</p>
            <p className="text-sm">{stats.lengthM.toFixed(1)} m · {placements.length}/5 agents</p>
            {arInfo && !arInfo.tracking && <p className="mt-1 text-xs font-semibold text-amber-300">Finding the floor… move the phone slowly side to side</p>}
            {arInfo && <p className="mt-1 text-[10px] text-pure-white/60">AR {arInfo.tracking ? "tracking" : "not tracking"} · {arInfo.trackedFrames}/{arInfo.frames} tracked · {arInfo.space}{installed ? " · app" : " · tab"}{arInfo.error ? ` · ${arInfo.error}` : ""}</p>}
          </div>
          <button onClick={stop} className="rounded-full bg-black/55 px-4 py-2 text-xs font-semibold">Exit</button>
        </div>
        {arInfo && arInfo.trackedFrames === 0 && arInfo.seconds > 6 ? (
          <div className="mx-auto max-w-sm rounded-2xl bg-black/80 p-4 text-sm">
            <p className="font-bold text-amber-300">The camera picture isn't reaching CLINOVA</p>
            <p className="mt-1 text-xs text-pure-white/80">Chrome started AR but ARCore sends no camera image, so nothing can be tracked. This is a phone setting, not your path.</p>
            <ol className="mt-2 list-decimal space-y-1 pl-4 text-xs">
              {installed && <li>You're in the installed app. AR works best in a normal Chrome tab: <a className="font-semibold underline" href={openInChromeHref()}>open in Chrome</a>.</li>}
              <li>Close other apps that use the camera (camera app, WhatsApp/Meet calls).</li>
              <li>Settings → Apps → Google Play Services for AR → Permissions → Camera: Allow; Storage/Battery: no restrictions.</li>
              <li>Chrome → ⋮ → Settings → Site settings → Camera and AR: allow this site.</li>
              <li>Test the phone here: <a className="font-semibold underline" href="/app/ar-test">CLINOVA AR test</a>.</li>
            </ol>
            <p className="mt-2 text-[11px] text-pure-white/60">Your progress is saved. Press Stop to go to Review.</p>
          </div>
        ) : (
          rec === "idle" && <p className="mx-auto max-w-xs rounded-2xl bg-black/55 p-3 text-center text-sm">Stand where you took ARRIVA's photo, facing the same way. Wait for "tracking", press Start, then walk the path slowly.</p>
        )}
        <div className="space-y-3">
          {rec !== "idle" && nextAgent && (
            <button onClick={placeNext} disabled={rec !== "recording"} className="flex w-full items-center gap-3 rounded-2xl bg-pure-white/95 p-3 text-left text-midnight-navy disabled:opacity-50">
              <AgentAvatar agent={nextAgent} size={44} />
              <span>
                <span className="block text-sm font-bold">Place {nextAgent} here</span>
                <span className="block text-xs text-secondary-text">{AGENT_ROLE[nextAgent]}</span>
              </span>
            </button>
          )}
          <div className="flex justify-center gap-3">
            {rec === "idle" && <BigButton onClick={start} color="#14B8A6" icon={<Play size={22} />} label="Start" />}
            {rec === "recording" && <BigButton onClick={pause} color="#F59E0B" icon={<Pause size={22} />} label="Pause" />}
            {rec === "paused" && <BigButton onClick={resume} color="#14B8A6" icon={<Play size={22} />} label="Resume" />}
            {rec !== "idle" && <BigButton onClick={stop} color="#DE1110" icon={<Square size={20} />} label="Stop" />}
          </div>
        </div>
      </div>
    );
  }

  if (phase === "done") {
    return (
      <Shell>
        <div className="flex gap-1">{AGENTS.map((a) => <AgentAvatar key={a} agent={a} size={48} />)}</div>
        <h1 className="mt-4 text-2xl font-semibold">AirGents deployed</h1>
        <p className="mt-2 text-sm text-pure-white/70">
          {stats.lengthM.toFixed(1)} m path to {destination || "the destination"} with all five agents. Patients checking in for {destination || "this hospital"} will see it.
        </p>
        <Link to="/app/" className="mt-6 block rounded-2xl bg-pure-white py-3 text-center text-sm font-semibold text-midnight-navy">Done</Link>
      </Shell>
    );
  }

  if (phase === "review") {
    return (
      <Shell>
        <h1 className="text-xl font-semibold">Review the path</h1>
        <p className="mt-1 text-sm text-pure-white/70">{stats.lengthM.toFixed(1)} m · {stats.points} points{simulate && " · SIMULATION"}</p>
        <ul className="mt-4 space-y-2">
          {AGENTS.map((a) => {
            const p = placements.find((x) => x.agent === a);
            return (
              <li key={a} className="flex items-center gap-3 rounded-2xl bg-pure-white/10 p-3">
                <AgentAvatar agent={a} size={40} dim={!p} />
                <span className="flex-1 text-sm font-semibold">{a}</span>
                <span className="text-xs text-pure-white/70">{p ? "placed" : "not placed"}</span>
              </li>
            );
          })}
        </ul>
        {!simulate && stats.lengthM < 0.5 && (
          <p className="mt-4 rounded-xl bg-amber-500/20 p-3 text-sm">The camera recorded almost no movement. Tap "Draw again", wait for the camera picture and the "tracking" status, then walk.</p>
        )}
        {notice && <p className="mt-4 rounded-xl bg-bright-red/15 p-3 text-sm text-pure-white">{notice}</p>}
        <button disabled={saving || placements.length < 5} onClick={deploy} className="mt-5 w-full rounded-2xl bg-pure-white py-3 text-sm font-semibold text-midnight-navy disabled:opacity-50">
          {saving ? "Deploying…" : placements.length < 5 ? `Place all five agents (${placements.length}/5)` : "Deploy AirGents"}
        </button>
        <button onClick={openCamera} className="mt-3 w-full rounded-2xl border border-pure-white/30 py-3 text-sm font-semibold"><RotateCcw size={15} className="mr-1 inline" /> Draw again</button>
      </Shell>
    );
  }

  const ready = !!photos.ARRIVA && !!destination;
  return (
    <Shell>
      <p className="text-xs uppercase tracking-wide text-pure-white/60">Deploy AirGents · {session.hospital.name}</p>
      <h1 className="mt-1 text-xl font-semibold">Set up this path</h1>

      <Section n={1} title="Where does this path lead?">
        <select value={destination} onChange={(e) => setDestination(e.target.value)} className="w-full rounded-xl bg-pure-white px-3 py-3 text-sm text-midnight-navy">
          {session.hospital.departments.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
        <p className="mt-1 text-xs text-pure-white/60">Patients booked for this department get this path.</p>
      </Section>

      <Section n={2} title="Photograph each agent's spot">
        <ul className="space-y-2">
          {AGENTS.map((a) => (
            <li key={a} className="flex items-center gap-3 rounded-2xl bg-pure-white/10 p-3">
              <AgentAvatar agent={a} size={44} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold" style={{ color: AGENT_COLOR[a] }}>{a}{a === "ARRIVA" && <span className="ml-1 text-[10px] text-pure-white/60">(required: start spot)</span>}</p>
                <p className="text-xs text-pure-white/60">{AGENT_ROLE[a]}</p>
              </div>
              {photos[a] && photos[a] !== "uploaded" && <img src={photos[a]} alt="" className="h-11 w-11 rounded-lg object-cover" />}
              <label className={`flex cursor-pointer items-center gap-1 rounded-full px-3 py-2 text-xs font-semibold ${photos[a] ? "bg-pure-white/15" : "bg-pure-white text-midnight-navy"}`}>
                {uploading === a ? "…" : photos[a] ? <Check size={14} /> : <Camera size={14} />} {photos[a] ? "Retake" : "Photo"}
                <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => takePhoto(a, e.target.files?.[0])} />
              </label>
            </li>
          ))}
        </ul>
      </Section>

      <Section n={3} title="Record the entrance location">
        <button onClick={recordGps} disabled={gpsBusy} className="flex w-full items-center justify-center gap-2 rounded-2xl bg-pure-white/15 py-3 text-sm font-semibold">
          <MapPin size={16} /> {gpsBusy ? "Getting location…" : gps ? `Recorded (±${gps.accuracyM} m) · record again` : "Record entrance GPS"}
        </button>
        <p className="mt-1 text-xs text-pure-white/60">Used for the "you're near the hospital" alert on patients' phones.</p>
      </Section>

      <Section n={4} title="Draw the path in the camera">
        {arOk === false && !simulate && <p className="mb-2 rounded-xl bg-bright-red/15 p-3 text-xs">AR isn't available here. Use Chrome on an Android phone with Google Play Services for AR.</p>}
        {installed && !simulate && (
          <p className="mb-2 rounded-xl bg-amber-500/20 p-3 text-xs">
            You're in the installed app. On some phones the AR camera stays black here. <a className="font-semibold underline" href={openInChromeHref()}>Open this page in Chrome</a> for the camera step.
          </p>
        )}
        <button disabled={!ready || (arOk === false && !simulate)} onClick={openCamera} className="flex w-full items-center justify-center gap-2 rounded-2xl bg-pure-white py-4 text-sm font-semibold text-midnight-navy disabled:opacity-40">
          <Camera size={18} /> Open camera
        </button>
        {!ready && <p className="mt-1 text-xs text-pure-white/60">Choose the destination and take ARRIVA's photo first.</p>}
      </Section>
      {notice && <p className="mt-4 rounded-xl bg-bright-red/15 p-3 text-sm">{notice}</p>}
    </Shell>
  );
}

function BigButton({ onClick, color, icon, label }: { onClick: () => void; color: string; icon: ReactNode; label: string }) {
  return (
    <button onClick={onClick} className="flex h-20 w-20 flex-col items-center justify-center rounded-full text-xs font-bold text-pure-white shadow-lg" style={{ background: color }}>
      {icon}
      <span className="mt-1">{label}</span>
    </button>
  );
}

function Section({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="mt-6">
      <p className="mb-2 text-sm font-semibold"><span className="mr-2 inline-flex h-6 w-6 items-center justify-center rounded-full bg-pure-white/15 text-xs">{n}</span>{title}</p>
      {children}
    </section>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-midnight-navy px-5 py-6 text-pure-white">
      <div className="mx-auto max-w-md">
        <p className="mb-5 font-heading text-base font-bold">CLINOVA<span className="text-bright-red">.</span></p>
        {children}
      </div>
    </div>
  );
}
