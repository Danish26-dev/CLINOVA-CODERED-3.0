import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { ArrowRight, Bell, Camera, MapPin } from "lucide-react";
import * as THREE from "three";
import { AgentAvatar } from "./AgentAvatar";
import { AgentDialog } from "./AgentDialog";
import { AGENTS, AGENT_COLOR, AGENT_RADIUS_M, AGENT_ROLE, type AirGent, type Deployment } from "./agents";
import { visitApi, AppApiError, type Booking, type CheckedIn, type VisitSummary } from "./airgentApi";
import { animateAgent, arSupported, buildPath, createAgent, floorDistance, startAr, waitForElement, type AgentObject, type ArRuntime } from "./arScene";
import { agentScript, checkInScript, turnAfter, type Choice, type Turn, type VisitContext } from "./conversations";
import { enableNotifications, gpsDistanceM, notificationsState, notify, setupPwa, speak } from "./pwa";
import { Shell } from "./DeployPage";
import { startWalk, type WalkRuntime, type WalkStatus } from "./walkMode";
import { Joystick } from "./Joystick";
import { CompassDial } from "./CompassDial";

const NOTIFY: Record<AirGent, string> = {
  ARRIVA: "Welcome! I'm right here at the entrance.",
  NAVIX: "I'm NAVIX. I'll show you which way to go.",
  CONSULTA: "I'm CONSULTA. You've reached your department.",
  SERVIX: "I'm SERVIX. Tests and medicines, I'll guide you.",
  CONTINUA: "I'm CONTINUA. Billing and follow-up.",
};

type Step = "loading" | "welcome" | "digits" | "pick" | "checked-in" | "ar";
type Visit = { token: string; booking: CheckedIn["booking"] | null; deployment: Deployment | null; firstName: string | null };

export function VisitPage() {
  const { hospitalId = "" } = useParams();
  const [params] = useSearchParams();
  const simulate = params.get("simulate") === "1";
  const storeKey = `clinova-visit-${hospitalId}`;
  const bookingsKey = `${storeKey}-bookings`;
  const autostartKey = `${storeKey}-autostart`;
  // Read once per mount (effects may run twice in development).
  const [autostart] = useState(() => localStorage.getItem(autostartKey) === "1");
  const fromPortal = typeof localStorage !== "undefined" && localStorage.getItem(`${storeKey}-from-portal`) === "1";
  const [summary, setSummary] = useState<VisitSummary | null>(null);
  const [step, setStep] = useState<Step>("loading");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [perm, setPerm] = useState(notificationsState());
  const [distance, setDistance] = useState<number | null>(null);
  const [gpsState, setGpsState] = useState<"watching" | "denied" | "none">("none");
  const [arrivaHello, setArrivaHello] = useState(false);
  const [last4, setLast4] = useState("");
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [busy, setBusy] = useState(false);
  const [visit, setVisit] = useState<Visit | null>(null);
  const [met, setMet] = useState<AirGent[]>([]);
  const [queue, setQueue] = useState<AirGent[]>([]);
  const [nextInfo, setNextInfo] = useState<{ agent: AirGent; m: number } | null>(null);

  const overlayRef = useRef<HTMLDivElement>(null);
  const rtRef = useRef<ArRuntime | null>(null);
  const triggered = useRef<Set<AirGent>>(new Set());
  const agentObjs = useRef<AgentObject[]>([]);
  const lastUi = useRef(0);
  const lastWalkUi = useRef(0);
  const walkRef = useRef<WalkRuntime | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const speakingRef = useRef<AirGent | null>(null);
  const pickedRef = useRef<string | null>(null);
  const [compass, setCompass] = useState(false);
  const [walkInfo, setWalkInfo] = useState<WalkStatus | null>(null);
  useEffect(() => () => walkRef.current?.end(), []);

  // The agent talking now (front of the queue) is the one animated in the camera.
  const talking = queue[0] ?? null;
  speakingRef.current = talking;

  // ---------------- load + resume ----------------
  useEffect(() => {
    setupPwa();
    visitApi
      .summary(hospitalId)
      .then(async (s) => {
        setSummary(s);
        let saved: { last4: string; bookings: Booking[] } | null = null;
        try {
          saved = JSON.parse(localStorage.getItem(bookingsKey) ?? "null") as { last4: string; bookings: Booking[] } | null;
          if (saved) {
            setLast4(saved.last4);
            setBookings(saved.bookings);
          }
        } catch {
          /* ignore */
        }
        // Opened from the patient app (logged in with phone + PIN): go straight to ARRIVA's question.
        localStorage.removeItem(autostartKey);
        const token = localStorage.getItem(storeKey);
        if (token) {
          try {
            const r = await visitApi.resume(token);
            setVisit({ token, booking: r.booking, deployment: r.deployment, firstName: null });
            setStep("checked-in");
            return;
          } catch {
            localStorage.removeItem(storeKey);
          }
        }
        if (autostart && saved?.bookings?.length) {
          pickedRef.current = null;
          setStep("pick");
          return;
        }
        setStep("welcome");
      })
      .catch((e) => setError(e instanceof AppApiError ? e.message : "Could not reach the hospital."));
  }, [hospitalId, storeKey, bookingsKey, autostartKey, autostart]);

  // ---------------- ARRIVA geofence (GPS, hospital scale) ----------------
  useEffect(() => {
    if (step !== "welcome" || !summary) return;
    if (!summary.geofence || !navigator.geolocation) {
      setGpsState("none");
      return;
    }
    setGpsState("watching");
    const id = navigator.geolocation.watchPosition(
      (p) => {
        const d = gpsDistanceM({ lat: p.coords.latitude, lng: p.coords.longitude }, summary.geofence!);
        setDistance(Math.round(d));
        if (d <= summary.geofence!.radiusM && !arrivaHello) {
          setArrivaHello(true);
          notify("ARRIVA", `Welcome to ${summary.name}. Tap to check in with me.`, "arriva-geofence");
          speak(`Welcome to ${summary.name}. I'm ARRIVA. Let's check you in.`);
        }
      },
      () => setGpsState("denied"),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 }
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [step, summary, arrivaHello]);

  const askNotifications = async () => setPerm(await enableNotifications());

  // ---------------- check-in: digits → ARRIVA asks which booking + verifies ----------------
  const lookup = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const r = await visitApi.lookup(hospitalId, last4);
      if (r.bookings.length === 0) setNotice("I couldn't find a booking for those digits. Check the number you booked with, or ask at reception.");
      else {
        setBookings(r.bookings);
        localStorage.setItem(bookingsKey, JSON.stringify({ last4, bookings: r.bookings }));
        pickedRef.current = null;
        setStep("pick");
      }
    } catch (e) {
      setNotice(e instanceof AppApiError ? e.message : "Check-in failed. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const confirmBooking = async (appointmentId: string, announce: boolean) => {
    setBusy(true);
    setNotice(null);
    try {
      const r = await visitApi.confirm(hospitalId, last4, appointmentId);
      localStorage.setItem(storeKey, r.visitToken);
      setVisit({ token: r.visitToken, booking: r.booking, deployment: r.deployment, firstName: r.firstName });
      setStep("checked-in");
      if (announce) speak(`You're checked in for ${r.booking.department}.${r.deployment ? ` I've lit your path to ${r.deployment.destinationName ?? r.booking.department}.` : ""}`);
      return true;
    } catch (e) {
      setNotice(e instanceof AppApiError ? e.message : "Check-in failed. Try again.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const onCheckInDone = async ({ failed }: { failed: boolean }) => {
    if (failed || !pickedRef.current) {
      setStep("welcome");
      setNotice("ARRIVA couldn't verify the booking. Please try again or check in at the reception desk.");
      return;
    }
    await confirmBooking(pickedRef.current, true);
  };

  // ---------------- agents along the path ----------------
  const meet = useCallback(
    (agent: AirGent, distanceM: number) => {
      if (triggered.current.has(agent) || !visit) return;
      triggered.current.add(agent);
      setMet((m) => [...m, agent]);
      setQueue((q) => [...q, agent]);
      notify(agent, NOTIFY[agent], `agent-${agent}`);
      visitApi.reached(visit.token, agent, Math.min(distanceM, AGENT_RADIUS_M)).catch(() => undefined);
    },
    [visit]
  );

  const checkAgents = useCallback(
    (pos: { x: number; z: number }) => {
      const dep = visit?.deployment;
      if (!dep) return;
      let next: { agent: AirGent; m: number } | null = null;
      for (const a of dep.agents) {
        if (!a.position) continue;
        const d = floorDistance(a.position, pos);
        if (d <= AGENT_RADIUS_M) meet(a.agent, d);
        else if (!triggered.current.has(a.agent) && (!next || AGENTS.indexOf(a.agent) < AGENTS.indexOf(next.agent))) next = { agent: a.agent, m: d - AGENT_RADIUS_M };
      }
      const now = performance.now();
      if (now - lastUi.current > 400) {
        lastUi.current = now;
        setNextInfo(next);
      }
    },
    [visit, meet]
  );

  const onFrame = useCallback(
    (rt: ArRuntime, t: number, cam: THREE.Vector3) => {
      for (const a of agentObjs.current) animateAgent(a, t, cam);
      // Untracked frames report the origin, which would fake proximity.
      if (rt.status.tracking) checkAgents({ x: cam.x, z: cam.z });
    },
    [checkAgents]
  );

  const openCamera = async () => {
    const dep = visit?.deployment;
    if (!dep) return;
    triggered.current = new Set();
    setMet([]);
    setQueue([]);
    setNotice(null);
    // Compass paths need compass mode; AR paths use ARCore when the phone has it.
    const useCompass = !simulate && (dep.trackingMode === "compass" || !(await arSupported()));
    setCompass(useCompass);
    setStep("ar");
    if (simulate) return simulateWalk(dep);
    if (useCompass) {
      try {
        await waitForElement(overlayRef);
        const placements = dep.agents.filter((a) => a.pointIndex != null).map((a) => ({ agent: a.agent, pointIndex: a.pointIndex! }));
        const agents = dep.agents.filter((a) => a.position).map((a) => ({ agent: a.agent, position: a.position! }));
        walkRef.current = await startWalk({
          video: videoRef.current!,
          canvas: canvasRef.current!,
          scene: () => ({ path: dep.path, placements, agents, speaking: speakingRef.current }),
          onFrame: (rt, pos) => {
            if (Number.isFinite(pos.x) && Number.isFinite(pos.z)) checkAgents({ x: pos.x, z: pos.z });
            const t = performance.now();
            if (t - lastWalkUi.current > 400) {
              lastWalkUi.current = t;
              setWalkInfo({ ...rt.status });
            }
          },
          onEnd: () => {
            walkRef.current = null;
          },
        });
        if (dep.trackingMode !== "compass") setNotice("This path was drawn in AR mode; on this phone the positions are approximate.");
      } catch (e) {
        setStep("checked-in");
        setNotice(e instanceof Error ? e.message : "Could not open the camera.");
      }
      return;
    }
    try {
      const overlay = await waitForElement(overlayRef);
      const rt = await startAr({
        overlay,
        onFrame,
        onEnd: () => {
          rtRef.current = null;
          setStep("checked-in");
        },
      });
      rtRef.current = rt;
      const placements = dep.agents.filter((a) => a.pointIndex != null).map((a) => ({ agent: a.agent, pointIndex: a.pointIndex! }));
      rt.scene.add(buildPath(dep.path, placements, rt.floorY));
      agentObjs.current = dep.agents.filter((a) => a.position).map((a) => createAgent(a.agent, a.position!, rt.floorY));
      agentObjs.current.forEach((o) => rt.scene.add(o.group));
    } catch (e) {
      setStep("checked-in");
      setNotice(e instanceof Error ? e.message : "Could not open the camera.");
    }
  };

  /** Laptop-only simulation (?simulate=1): walks the recorded path. */
  const simulateWalk = (dep: Deployment) => {
    let i = 0;
    const timer = setInterval(() => {
      if (i >= dep.path.length) return clearInterval(timer);
      const p = dep.path[i];
      checkAgents({ x: p[0], z: p[2] });
      i += 1;
    }, 60);
  };

  const exitCamera = () => {
    setQueue([]);
    if (rtRef.current) return rtRef.current.end();
    walkRef.current?.end();
    setStep("checked-in");
  };

  // ---------------- conversation hooks ----------------
  const otherBookings = bookings.filter((b) => b.reference !== visit?.booking?.reference);
  // CONTINUA offers the next one (soonest first).
  const otherBooking = otherBookings[0] ?? null;

  const ctxFor = (): VisitContext => {
    const dep = visit?.deployment ?? null;
    const navix = dep?.agents.find((a) => a.agent === "NAVIX")?.pointIndex ?? null;
    return {
      firstName: visit?.firstName ?? null,
      department: visit?.booking?.department ?? dep?.destinationName ?? "your department",
      date: visit?.booking?.date ?? "",
      time: visit?.booking?.time ?? "",
      pathTo: dep?.destinationName ?? null,
      turn: dep ? turnAfter(dep.path, navix) : null,
      otherBooking: otherBooking ? { appointmentId: otherBooking.appointmentId, department: otherBooking.department, date: otherBooking.date, time: otherBooking.time } : null,
    };
  };

  const logAnswer = (agent: AirGent) => (t: Turn, c: Choice) => {
    if (visit) visitApi.interaction(visit.token, agent, t.say, c.label).catch(() => undefined);
  };

  const switchTo = async (appointmentId: string) => {
    walkRef.current?.end();
    rtRef.current?.end();
    setQueue([]);
    await confirmBooking(appointmentId, false);
  };

  const onAgentAction = (c: Choice) => {
    if (c.action === "switch-booking" && c.value) {
      const id = c.value;
      // Let CONTINUA finish its line first.
      setTimeout(() => void switchTo(id), 3500);
    }
  };

  const leaveVisit = () => {
    localStorage.removeItem(storeKey);
    localStorage.removeItem(bookingsKey);
    setVisit(null);
    setBookings([]);
    setLast4("");
    setStep("welcome");
  };

  // ---------------- render ----------------
  if (error) return <Shell><p className="rounded-2xl bg-bright-red/15 p-5 text-sm">{error}</p></Shell>;
  if (step === "loading" || !summary) return <Shell><p className="text-sm text-pure-white/70">Connecting…</p></Shell>;

  const dep = visit?.deployment ?? null;
  const pathLabel = dep ? `Path to ${dep.destinationName ?? visit?.booking?.department ?? "your department"}` : null;

  if (step === "ar") {
    return (
      <div ref={overlayRef} className="fixed inset-0 z-50 flex flex-col justify-between p-4 text-pure-white" style={{ background: simulate ? "#0B1020" : compass ? "#000" : "transparent" }}>
        {compass && (
          <>
            <video ref={videoRef} playsInline muted autoPlay className="absolute inset-0 h-full w-full object-cover" />
            <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full" />
          </>
        )}
        <div className="relative z-10 flex items-start justify-between gap-2">
          <div>
            <div className="flex gap-1 rounded-2xl bg-black/60 p-2">
              {AGENTS.map((a) => <AgentAvatar key={a} agent={a} size={40} dim={!met.includes(a)} speaking={talking === a} />)}
            </div>
            {pathLabel && <p className="mt-2 w-fit rounded-full bg-black/60 px-3 py-1 text-xs font-semibold"><ArrowRight size={12} className="mr-1 inline" />{pathLabel}</p>}
          </div>
          <button onClick={exitCamera} className="rounded-full bg-black/55 px-4 py-2 text-xs font-semibold">Exit</button>
        </div>
        {compass && (
          <div className="fixed right-4 z-10" style={{ top: talking ? "22%" : "40%" }}>
            <Joystick onChange={(x, y) => walkRef.current?.setJoystick(x, y)} />
            <p className="mt-1 text-center text-[10px] text-pure-white/70">Move</p>
          </div>
        )}
        {compass && (
          <div className="fixed left-3 z-10" style={{ top: "290px" }}>
            <CompassDial sensorHeading={walkInfo?.manualHeading ? null : walkInfo?.heading ?? null} onChange={(d) => walkRef.current?.setHeading(d)} initial={startBearing(visit?.deployment ?? null)} size={talking ? 76 : 100} />
          </div>
        )}
        <div className="relative z-10 space-y-2">
          {!talking && compass && walkInfo && (
            <p className="mx-auto w-fit rounded-full bg-black/55 px-3 py-1 text-[10px] text-pure-white/70">
              {walkInfo.heading == null ? "Waiting for the compass… wave the phone in a figure 8" : `Hold the phone upright · ${walkInfo.steps} steps`}
              {walkInfo.camera ? "" : " · camera off"}
            </p>
          )}
          {!talking && compass && (
            <button onClick={() => walkRef.current?.addStep()} className="mx-auto block rounded-full bg-black/55 px-4 py-2 text-xs font-semibold">+1 step</button>
          )}
          {!talking && nextInfo && (
            <p className="mx-auto w-fit rounded-full bg-black/55 px-4 py-2 text-sm">
              <span style={{ color: AGENT_COLOR[nextInfo.agent] }}>{nextInfo.agent}</span> in about {Math.max(0, nextInfo.m).toFixed(0)} m · follow the line
            </p>
          )}
          {talking && (
            <AgentDialog
              key={`${talking}-${visit?.token}`}
              agent={talking}
              turns={agentScript(talking, ctxFor())}
              auto={simulate}
              onAnswer={logAnswer(talking)}
              onAction={onAgentAction}
              onDone={() => setQueue((q) => q.slice(1))}
            />
          )}
          {simulate && <p className="text-center text-[11px] text-pure-white/60">SIMULATION: walking the recorded path</p>}
        </div>
      </div>
    );
  }

  const notifBanner =
    perm === "default" ? (
      <button onClick={askNotifications} className="mt-4 flex w-full items-center gap-2 rounded-2xl bg-pure-white/10 p-3 text-left text-sm">
        <Bell size={16} /> Turn on notifications so your AirGents can reach you
      </button>
    ) : null;

  if (step === "welcome" || step === "digits") {
    return (
      <Shell>
        <p className="text-xs uppercase tracking-wide text-pure-white/60">{summary.name}</p>
        <div className="mt-4 flex items-center gap-4">
          <AgentAvatar agent="ARRIVA" size={96} />
          <div>
            <p className="text-lg font-semibold">{arrivaHello ? "You're here!" : "Hi, I'm ARRIVA"}</p>
            <p className="text-sm text-pure-white/70">{arrivaHello ? "Let's check you in." : "I'll check you in when you arrive."}</p>
          </div>
        </div>
        {notifBanner}
        {gpsState === "watching" && distance != null && !arrivaHello && (
          <p className="mt-4 flex items-center gap-2 text-sm text-pure-white/70"><MapPin size={15} /> About {distance} m from the hospital entrance</p>
        )}
        {gpsState === "denied" && <p className="mt-4 text-xs text-pure-white/60">Location is off, so I can't tell when you arrive. You can still check in below.</p>}
        <Card>
          <p className="text-sm font-semibold">Check in</p>
          <p className="mt-1 text-xs text-secondary-text">Enter the last 4 digits of the phone number you booked with.</p>
          <input
            value={last4}
            onChange={(e) => setLast4(e.target.value.replace(/\D/g, "").slice(0, 4))}
            inputMode="numeric"
            autoComplete="off"
            placeholder="• • • •"
            className="mt-3 w-full rounded-xl border border-cool-grey px-4 py-3 text-center text-2xl tracking-[0.6em] text-midnight-navy"
          />
          <button disabled={last4.length !== 4 || busy} onClick={lookup} className="mt-3 w-full rounded-xl py-3 text-sm font-semibold text-pure-white disabled:opacity-40" style={{ background: AGENT_COLOR.ARRIVA }}>
            {busy ? "Checking…" : "Find my booking"}
          </button>
          {notice && <p className="mt-3 text-sm text-bright-red">{notice}</p>}
        </Card>
      </Shell>
    );
  }

  if (step === "pick") {
    return (
      <Shell>
        <p className="mb-3 text-xs uppercase tracking-wide text-pure-white/60">Check-in with ARRIVA</p>
        <AgentDialog
          key={bookings.map((b) => b.appointmentId).join(",")}
          agent="ARRIVA"
          variant="card"
          turns={checkInScript(bookings)}
          onAction={(c) => {
            if (c.action === "pick-booking" && c.value) pickedRef.current = c.value;
          }}
          onDone={onCheckInDone}
        />
        {busy && <p className="mt-3 text-sm text-pure-white/70">Checking you in…</p>}
        {notice && <p className="mt-3 text-sm text-bright-red">{notice}</p>}
        <button onClick={() => setStep("welcome")} className="mt-4 w-full text-sm text-pure-white/70 underline">Back</button>
      </Shell>
    );
  }

  // checked-in
  return (
    <Shell>
      <div className="flex items-center gap-3">
        <AgentAvatar agent="ARRIVA" size={72} />
        <div>
          <p className="text-base font-semibold">You're checked in{visit?.firstName ? `, ${visit.firstName}` : ""}</p>
          {visit?.booking && <p className="text-sm text-pure-white/70">{visit.booking.department} · {visit.booking.date} {visit.booking.time} · ref {visit.booking.reference}</p>}
        </div>
      </div>
      {notifBanner}
      {!dep ? (
        <Card><p className="text-sm">The AirGents aren't set up for {visit?.booking?.department ?? "this department"} yet. Please go to the reception desk.</p></Card>
      ) : (
        <>
          <div className="mt-5 flex items-center gap-2 rounded-2xl p-3 text-sm font-semibold" style={{ background: `${AGENT_COLOR.NAVIX}33` }}>
            <ArrowRight size={16} /> {pathLabel}
            {dep.destinationName && visit?.booking && dep.destinationName !== visit.booking.department && <span className="ml-1 text-xs font-normal text-pure-white/70">(nearest set-up path)</span>}
          </div>
          <Card>
            <p className="text-sm font-semibold">Start at ARRIVA</p>
            <p className="mt-1 text-xs text-secondary-text">
              {dep.trackingMode === "compass"
                ? "Stand where this photo was taken, hold the phone upright and open the camera. Walk (or use the joystick); your AirGents talk to you along the line."
                : "Stand where this photo was taken and face the same way, then open the camera. Your AirGents will appear along the line."}
            </p>
            {dep.agents.find((a) => a.agent === "ARRIVA")?.hasPhoto && (
              <img src={visitApi.photoUrl(hospitalId, dep.deploymentId, "ARRIVA")} alt="ARRIVA's spot" className="mt-3 aspect-[4/3] w-full rounded-xl object-cover" />
            )}
            <button onClick={openCamera} className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl py-3 text-sm font-semibold text-pure-white" style={{ background: AGENT_COLOR.NAVIX }}>
              <Camera size={17} /> Open camera
            </button>
          </Card>
          <ul className="mt-4 space-y-2">
            {AGENTS.map((a) => (
              <li key={a} className="flex items-center gap-3 rounded-2xl bg-pure-white/10 p-3">
                <AgentAvatar agent={a} size={52} dim={!met.includes(a)} />
                <div className="flex-1">
                  <p className="text-sm font-semibold" style={{ color: AGENT_COLOR[a] }}>{a}</p>
                  <p className="text-xs text-pure-white/60">{AGENT_ROLE[a]}</p>
                </div>
                <span className="text-xs text-pure-white/60">{met.includes(a) ? "met" : ""}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {otherBookings.length > 0 && last4 && (
        <div className="mt-4 rounded-2xl bg-pure-white/10 p-3">
          <p className="text-xs text-pure-white/60">{otherBookings.length === 1 ? "Your other booking on this number" : `Your other ${otherBookings.length} bookings on this number`}</p>
          {otherBookings.map((b) => (
            <button key={b.appointmentId} disabled={busy} onClick={() => switchTo(b.appointmentId)} className="mt-2 flex w-full items-center justify-between rounded-xl bg-pure-white/15 px-3 py-3 text-left text-sm font-semibold disabled:opacity-50">
              <span>{b.department} · {b.date} {b.time}</span>
              <span className="text-xs">Show this path <ArrowRight size={12} className="inline" /></span>
            </button>
          ))}
          <button
            onClick={() => {
              pickedRef.current = null;
              setStep("pick");
            }}
            className="mt-2 w-full text-xs text-pure-white/70 underline"
          >
            Ask ARRIVA again which booking I'm here for
          </button>
        </div>
      )}
      {notice && <p className="mt-4 rounded-xl bg-bright-red/15 p-3 text-sm">{notice}</p>}
      <button onClick={leaveVisit} className="mt-6 w-full text-xs text-pure-white/50 underline">Not you? Check in again</button>
      {fromPortal && <a href="/patient/home" className="mt-3 block text-center text-xs text-pure-white/70 underline">Back to my CLINOVA</a>}
    </Shell>
  );
}

/** Direction (deg from north) of the path's first leg, so the line starts straight ahead. */
function startBearing(dep: Deployment | null): number | null {
  const p = dep?.path;
  if (!p || p.length < 2) return null;
  const a = p[0];
  const b = p.find((q) => Math.hypot(q[0] - a[0], q[2] - a[2]) >= 2) ?? p[p.length - 1];
  const deg = (Math.atan2(b[0] - a[0], -(b[2] - a[2])) * 180) / Math.PI;
  return Math.round((deg + 360) % 360);
}

function Card({ children }: { children: ReactNode }) {
  return <div className="mt-5 rounded-2xl bg-pure-white p-4 text-midnight-navy">{children}</div>;
}
