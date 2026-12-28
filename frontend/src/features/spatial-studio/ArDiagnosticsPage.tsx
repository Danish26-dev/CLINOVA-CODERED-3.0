import { useEffect, useRef, useState } from "react";
import { Check, Copy, X } from "lucide-react";
import { browserEnv, detectCapabilities, type CapabilityReport } from "./arCapabilities";
import { QrScanner } from "./QrTools";
import { startArSession, type ArController, type ArDiagnostics } from "./webxrSession";

/**
 * Step-by-step check of this phone for AR Pencil. Open /spatial-map/diagnostics on the device.
 * Nothing is uploaded: results stay on the phone until you copy or download the report.
 */
type Result = { state: "todo" | "pass" | "fail" | "info"; detail: string };
const todo: Result = { state: "todo", detail: "Not run" };
const KEY = "clinova-ar-diagnostics-marker";

export function ArDiagnosticsPage() {
  const root = useRef<HTMLDivElement>(null);
  const ctl = useRef<ArController | null>(null);
  const [caps, setCaps] = useState<CapabilityReport | null>(null);
  const [r, setR] = useState<Record<string, Result>>({ env: todo, camera: todo, session: todo, floor: todo, anchors: todo, accuracy: todo, qr: todo, recovery: todo });
  const set = (k: string, v: Result) => setR((x) => ({ ...x, [k]: v }));
  const [arOn, setArOn] = useState(false);
  const [diag, setDiag] = useState<ArDiagnostics | null>(null);
  const [points, setPoints] = useState<Array<{ x: number; y: number; z: number }>>([]);
  const [tape, setTape] = useState("1.00");
  const [scanning, setScanning] = useState(false);
  const startedAt = useRef(0);
  const pointsRef = useRef(points);
  pointsRef.current = points;

  useEffect(() => {
    detectCapabilities(browserEnv()).then((c) => {
      setCaps(c);
      set("env", { state: c.secureContext ? "pass" : "fail", detail: `${c.secureContext ? "HTTPS" : "NOT HTTPS"}; WebXR ${c.webxr ? "present" : "absent"}; immersive-ar ${c.immersiveAr ? "supported" : "not supported"}; QR scan ${c.qrScan ? "yes" : "no"}; GPS API ${c.geolocation ? "yes" : "no"}. ${navigator.userAgent}` });
    });
    const saved = localStorage.getItem(KEY);
    if (saved) set("recovery", { state: "pass", detail: `Recovered the marker written at ${new Date(Number(saved)).toLocaleString()} after the page was closed and reopened.` });
  }, []);

  const testCamera = async () => {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      const t = s.getVideoTracks()[0];
      set("camera", { state: "pass", detail: `Permission granted. ${t.label || "camera"} ${t.getSettings().width}x${t.getSettings().height}.` });
      s.getTracks().forEach((x) => x.stop());
    } catch (e) {
      set("camera", { state: "fail", detail: `${(e as Error).name}: ${(e as Error).message}. Allow camera access in the browser site settings and retry.` });
    }
  };

  const startAr = async () => {
    startedAt.current = performance.now();
    setPoints([]);
    try {
      ctl.current = await startArSession({
        overlay: root.current!,
        onStatus: () => undefined,
        onEnd: () => { setArOn(false); ctl.current = null; finishAr(); },
        onDiagnostics: setDiag,
        onPlace: (p) => setPoints((x) => [...x, { x: p.worldX, y: p.worldY, z: p.worldZ }]),
      });
      setArOn(true);
      set("session", { state: "pass", detail: `immersive-ar session started in ${Math.round(performance.now() - startedAt.current)} ms.` });
    } catch (e) {
      set("session", { state: "fail", detail: `${(e as Error).message}` });
    }
  };

  const finishAr = () => {
    const pts = pointsRef.current;
    set("anchors", pts.length >= 1 ? { state: "pass", detail: `${pts.length} point(s) placed on the detected floor.` } : { state: "fail", detail: "No point was placed. Tap while the blue ring is visible." });
  };

  useEffect(() => {
    if (!diag) return;
    set("floor", diag.floorHit || diag.trackingPose ? { state: diag.floorHit ? "pass" : "info", detail: `${diag.frames} frames. Pose tracking ${diag.trackingPose ? "yes" : "no"}. Floor hit-test ${diag.floorHit ? "visible now" : "not visible now"}.` } : todo);
  }, [diag]);

  const measure = () => {
    if (points.length < 2) return set("accuracy", { state: "fail", detail: "Place two points exactly the taped distance apart, then measure." });
    const a = points[points.length - 2], b = points[points.length - 1];
    const got = Math.hypot(a.x - b.x, a.z - b.z);
    const real = Number(tape);
    if (!(real > 0)) return;
    const err = Math.abs(got - real);
    set("accuracy", { state: "info", detail: `Measured ${got.toFixed(3)} m between your last two points; tape says ${real.toFixed(2)} m; difference ${(err * 100).toFixed(1)} cm (${((err / real) * 100).toFixed(1)}%). One sample on one device. It is not a guaranteed accuracy.` });
  };

  const report = () => JSON.stringify({ generatedAt: new Date().toISOString(), userAgent: navigator.userAgent, capabilities: caps, results: r, note: "Generated on the device. Results are observations from one session, not accuracy guarantees." }, null, 2);

  const badge = (s: Result["state"]) => (s === "pass" ? <Check size={16} className="text-cobalt-blue" /> : s === "fail" ? <X size={16} className="text-bright-red" /> : <span className="inline-block h-2.5 w-2.5 rounded-full bg-cool-grey" />);
  const row = (k: string, title: string) => (
    <li key={k} className="flex gap-3 rounded-xl bg-pure-white p-3 text-sm shadow-sm">
      <span className="mt-1">{badge(r[k].state)}</span>
      <span className="min-w-0"><strong>{title}</strong><br /><span className="break-words text-xs text-secondary-text">{r[k].detail}</span></span>
    </li>
  );

  return (
    <div ref={root} className={`min-h-dvh px-4 pb-24 pt-4 ${arOn ? "bg-transparent" : "bg-soft-white"}`}>
      <h1 className="font-heading text-lg font-bold text-midnight-navy">AR device check</h1>
      <p className="text-xs text-secondary-text">Run each step on the phone you will map with. Nothing leaves the phone.</p>

      {arOn ? (
        <div className="mt-4 space-y-2 rounded-2xl bg-pure-white/95 p-3 text-xs shadow">
          <p><strong>AR is running.</strong> Move slowly until the blue ring sits on the floor, then tap to place points. Frames {diag?.frames ?? 0}. Floor {diag?.floorHit ? "detected" : "not detected"}. Points placed: {points.length}.</p>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1">Tape distance (m)
              <input value={tape} onChange={(e) => setTape(e.target.value)} inputMode="decimal" className="w-16 rounded border border-cool-grey px-1 py-1" />
            </label>
            <button type="button" onClick={measure} className="rounded-full border border-cool-grey px-3 py-2 font-semibold">Measure last two points</button>
            <button type="button" onClick={() => ctl.current?.end()} className="rounded-full bg-bright-red px-3 py-2 font-semibold text-pure-white">Stop AR</button>
          </div>
          <p className="text-secondary-text">{r.accuracy.state !== "todo" ? r.accuracy.detail : "To measure drift: put two marks on the floor a known distance apart, tap both, enter the tape distance."}</p>
        </div>
      ) : (
        <>
          <ul className="mt-4 space-y-2">
            {row("env", "1. Environment")}
            {row("camera", "2. Camera permission")}
            {row("session", "3. AR session starts")}
            {row("floor", "4. Floor detection and tracking")}
            {row("anchors", "5. Point placement")}
            {row("accuracy", "6. Measured distance error (optional)")}
            {row("qr", "7. QR marker scan")}
            {row("recovery", "8. Recovery after closing and reopening")}
          </ul>
          <div className="mt-4 grid grid-cols-2 gap-2 text-sm">
            <button type="button" onClick={testCamera} className="rounded-full bg-pure-white py-3 font-semibold shadow-sm">Test camera</button>
            <button type="button" disabled={!caps?.immersiveAr} onClick={startAr} className="rounded-full bg-midnight-navy py-3 font-semibold text-pure-white disabled:opacity-40">Start AR test</button>
            <button type="button" onClick={() => setScanning(true)} className="rounded-full bg-pure-white py-3 font-semibold shadow-sm">Scan a QR code</button>
            <button type="button" onClick={() => { localStorage.setItem(KEY, String(Date.now())); set("recovery", { state: "info", detail: "Marker written. Close this tab completely, reopen this page, and this step will report whether it was recovered." }); }} className="rounded-full bg-pure-white py-3 font-semibold shadow-sm">Write recovery marker</button>
          </div>
          {!caps?.immersiveAr && caps && <p className="mt-2 text-xs text-bright-red">This device or browser does not offer immersive AR, so steps 3 to 6 cannot run here. Floor plan mode is used for mapping instead.</p>}
          {scanning && <div className="mt-3"><QrScanner supported={!!caps?.qrScan} onCode={(t) => { setScanning(false); set("qr", { state: "pass", detail: `Read a code of ${t.length} characters.` }); }} onCancel={() => setScanning(false)} /></div>}
          <div className="mt-4 flex gap-2">
            <button type="button" onClick={() => void navigator.clipboard.writeText(report())} className="flex flex-1 items-center justify-center gap-2 rounded-full border border-cool-grey py-3 text-sm"><Copy size={14} /> Copy report</button>
            <a download="clinova-ar-device-report.json" href={`data:application/json;charset=utf-8,${encodeURIComponent(report())}`} className="flex flex-1 items-center justify-center rounded-full border border-cool-grey py-3 text-sm">Download</a>
          </div>
        </>
      )}
    </div>
  );
}
