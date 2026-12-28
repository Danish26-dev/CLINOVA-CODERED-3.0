import { useState } from "react";
import { Link } from "react-router-dom";
import { Shell } from "./DeployPage";
import { isInstalledApp, openInChromeHref } from "./pwa";

type Result = { mode: string; frames: number; tracked: number; seconds: number; error: string | null };

/** /app/ar-test — the smallest possible WebXR AR session (no three.js, no
 *  overlay). Tells apart "this phone's ARCore gives no camera picture" from
 *  "the CLINOVA AR view is broken". Hold for ~10 s, then press back. */
export function ArTestPage() {
  const [results, setResults] = useState<Result[]>([]);
  const [busy, setBusy] = useState(false);

  const run = async (withFloor: boolean) => {
    const mode = withFloor ? "plain AR + local-floor" : "plain AR";
    setBusy(true);
    const r: Result = { mode, frames: 0, tracked: 0, seconds: 0, error: null };
    try {
      if (!navigator.xr) throw new Error("no navigator.xr (not Chrome on Android?)");
      const session = await navigator.xr.requestSession("immersive-ar", withFloor ? { optionalFeatures: ["local-floor"] } : {});
      const canvas = document.createElement("canvas");
      const gl = canvas.getContext("webgl2", { xrCompatible: true, alpha: true }) as WebGL2RenderingContext | null;
      if (!gl) throw new Error("no WebGL2");
      await session.updateRenderState({ baseLayer: new XRWebGLLayer(session, gl) });
      const space = await session.requestReferenceSpace(withFloor ? "local-floor" : "local").catch(() => session.requestReferenceSpace("local"));
      const t0 = performance.now();
      const onFrame: XRFrameRequestCallback = (_t, frame) => {
        r.frames++;
        if (frame.getViewerPose(space)) r.tracked++;
        const layer = session.renderState.baseLayer!;
        gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
        // A faint green tint once tracked, so you can see the layer is drawing.
        gl.clearColor(0, r.tracked ? 0.25 : 0, 0, r.tracked ? 0.2 : 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        if (performance.now() - t0 > 12000) void session.end();
        else session.requestAnimationFrame(onFrame);
      };
      session.requestAnimationFrame(onFrame);
      await new Promise<void>((res) => session.addEventListener("end", () => res()));
      r.seconds = Math.round((performance.now() - t0) / 100) / 10;
    } catch (e) {
      r.error = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    }
    setResults((x) => [r, ...x]);
    setBusy(false);
  };

  return (
    <Shell>
      <h1 className="text-xl font-semibold">AR test</h1>
      <p className="mt-1 text-sm text-pure-white/70">Starts AR for 12 seconds. Point the camera at the floor and move slowly. You should see the camera picture with a faint green tint once tracking works.</p>
      {isInstalledApp() && (
        <p className="mt-3 rounded-xl bg-amber-500/20 p-3 text-xs">
          You're in the installed app. Also run this test in a <a className="font-semibold underline" href={openInChromeHref()}>normal Chrome tab</a> to compare.
        </p>
      )}
      <button disabled={busy} onClick={() => run(false)} className="mt-5 w-full rounded-2xl bg-pure-white py-3 text-sm font-semibold text-midnight-navy disabled:opacity-50">Test plain AR</button>
      <button disabled={busy} onClick={() => run(true)} className="mt-2 w-full rounded-2xl bg-pure-white/20 py-3 text-sm font-semibold disabled:opacity-50">Test AR with floor</button>
      <ul className="mt-5 space-y-2">
        {results.map((r, i) => (
          <li key={i} className="rounded-2xl bg-pure-white/10 p-3 text-sm">
            <p className="font-semibold">{r.mode}: {r.error ? "failed" : r.tracked > 0 ? "WORKS" : "NO CAMERA / NO TRACKING"}</p>
            <p className="text-xs text-pure-white/70">{r.error ?? `${r.tracked}/${r.frames} frames tracked in ${r.seconds}s`}</p>
          </li>
        ))}
      </ul>
      <Link to="/app/" className="mt-6 block text-center text-sm text-pure-white/70 underline">Back</Link>
    </Shell>
  );
}
