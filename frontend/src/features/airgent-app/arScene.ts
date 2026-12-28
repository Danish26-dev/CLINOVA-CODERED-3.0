// =====================================================================
// WebXR (immersive-ar) scene for the AirGent PWA, using three.js.
// Android Chrome with ARCore. The floor frame is 'local-floor': its origin
// is where the phone was when AR started, and -z is the direction it faced.
// Operator and patient both start at the ARRIVA spot facing the same way,
// so the recorded path and agents line up for the patient.
// =====================================================================
import * as THREE from "three";
import { AGENT_COLOR, AGENT_RADIUS_M, AGENTS, type AirGent, type FloorPoint } from "./agents";

export async function arSupported(): Promise<boolean> {
  try {
    return !!navigator.xr && (await navigator.xr.isSessionSupported("immersive-ar"));
  } catch {
    return false;
  }
}

export interface ArRuntime {
  scene: THREE.Scene;
  /** Phone position projected onto the floor, in the floor frame. */
  devicePoint(): FloorPoint;
  floorY: number;
  /** False when the phone's Chrome refused the HTML overlay: use screen taps instead. */
  hasOverlay: boolean;
  /** Live diagnostics, shown in the camera view. */
  status: ArStatus;
  end(): void;
}

export interface ArStatus {
  frames: number;
  /** Frames where ARCore had a pose. 0 after many frames = ARCore gets no camera picture. */
  trackedFrames: number;
  startedAt: number;
  /** True when ARCore knows where the phone is (camera image and pose available). */
  tracking: boolean;
  space: "local-floor" | "local";
  overlay: boolean;
  error: string | null;
}

/** Ask for the richest session first, then fall back: some phones refuse
 *  dom-overlay or local-floor, and Chrome rejects the whole request if a
 *  feature it can't give is listed. */
async function requestArSession(overlay: HTMLElement | null): Promise<XRSession> {
  const withOverlay = overlay instanceof Element && overlay.isConnected;
  const attempts: XRSessionInit[] = [
    ...(withOverlay
      ? [
          { requiredFeatures: ["dom-overlay"], optionalFeatures: ["local-floor"], domOverlay: { root: overlay } },
          { optionalFeatures: ["dom-overlay", "local-floor"], domOverlay: { root: overlay } },
        ]
      : []),
    { optionalFeatures: ["local-floor"] },
    {},
  ];
  let last: unknown = null;
  for (const init of attempts) {
    try {
      return await navigator.xr!.requestSession("immersive-ar", init);
    } catch (e) {
      last = e;
      // Only a configuration problem is worth retrying; anything else (permission, busy) is final.
      if (!(e instanceof DOMException) || e.name !== "NotSupportedError") break;
    }
  }
  const msg = last instanceof Error ? last.message : String(last);
  throw new Error(`Could not start AR on this phone (${msg}). Update Chrome and "Google Play Services for AR" from the Play Store, then try again.`);
}

/** Resolves once React has mounted the element behind `ref` (up to ~1 s). */
export async function waitForElement(ref: { current: HTMLElement | null }): Promise<HTMLElement | null> {
  for (let i = 0; i < 60 && !ref.current?.isConnected; i++) await new Promise((r) => requestAnimationFrame(r));
  return ref.current?.isConnected ? ref.current : null;
}

export async function startAr(opts: {
  overlay: HTMLElement | null;
  onFrame: (rt: ArRuntime, timeMs: number, camera: THREE.Vector3) => void;
  /** Screen tap in AR (fires whether or not the overlay is shown). */
  onSelect?: () => void;
  onEnd: () => void;
}): Promise<ArRuntime> {
  if (!navigator.xr) throw new Error("This browser has no WebXR. Use Chrome on an Android phone with Google Play Services for AR.");
  const session = await requestArSession(opts.overlay);
  const enabled = (session as XRSession & { enabledFeatures?: string[] }).enabledFeatures;
  const hasFloor = enabled ? enabled.includes("local-floor") : true;
  const hasOverlay = enabled ? enabled.includes("dom-overlay") : !!(session as XRSession & { domOverlayState?: unknown }).domOverlayState;

  // Some phones list local-floor as enabled but can't create it; check before three.js needs it.
  let floorOk = hasFloor;
  if (floorOk) floorOk = await session.requestReferenceSpace("local-floor").then(() => true, () => false);

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  // Fully transparent clear: the camera image is composited behind this layer.
  renderer.setClearColor(0x000000, 0);
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType(floorOk ? "local-floor" : "local");
  // Keep the canvas in the DOM and laid out (display:none can stop frames being presented).
  Object.assign(renderer.domElement.style, { position: "fixed", inset: "0", width: "100%", height: "100%", zIndex: "0", pointerEvents: "none" });
  document.body.appendChild(renderer.domElement);
  try {
    await renderer.xr.setSession(session);
  } catch (e) {
    void session.end().catch(() => undefined);
    renderer.domElement.remove();
    throw new Error(`AR started but the 3D layer failed (${e instanceof Error ? e.message : String(e)}).`);
  }

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.2);
  sun.position.set(1, 3, 2);
  scene.add(sun);
  const camera = new THREE.PerspectiveCamera();
  // Without local-floor the origin is at head height: assume a phone held at ~1.4 m.
  const floorY = floorOk ? 0 : -1.4;
  const camPos = new THREE.Vector3();
  const status: ArStatus = { frames: 0, trackedFrames: 0, startedAt: performance.now(), tracking: false, space: floorOk ? "local-floor" : "local", overlay: hasOverlay, error: null };

  const rt: ArRuntime = {
    scene,
    floorY,
    hasOverlay,
    status,
    devicePoint: () => {
      renderer.xr.getCamera().getWorldPosition(camPos);
      return [round(camPos.x), floorY, round(camPos.z)];
    },
    end: () => void session.end().catch(() => undefined),
  };
  renderer.setAnimationLoop((t, frame) => {
    status.frames++;
    const space = renderer.xr.getReferenceSpace();
    status.tracking = !!(frame && space && frame.getViewerPose(space));
    if (status.tracking) status.trackedFrames++;
    renderer.xr.getCamera().getWorldPosition(camPos);
    // App code must never stop a frame from being drawn: a frame that isn't
    // submitted shows as a black camera on Android.
    try {
      opts.onFrame(rt, t, camPos);
    } catch (e) {
      status.error = e instanceof Error ? e.message : String(e);
    }
    renderer.render(scene, camera);
  });
  // With the overlay, its buttons are the controls; without it, a tap anywhere is.
  if (!hasOverlay && opts.onSelect) session.addEventListener("select", () => opts.onSelect!());
  session.addEventListener("end", () => {
    renderer.setAnimationLoop(null);
    renderer.dispose();
    renderer.domElement.remove();
    opts.onEnd();
  });
  return rt;
}

const round = (n: number) => Math.round(n * 1000) / 1000;

// ---------------------------------------------------------------------
// AirGent avatar: sphere with one eye, a floor shadow and its 200-inch ring
// ---------------------------------------------------------------------
export interface AgentObject {
  agent: AirGent;
  /** Everything for this agent (sphere, ring, shadow): add/remove this. */
  group: THREE.Group;
  sphere: THREE.Group;
  eye: THREE.Group;
  ring: THREE.Mesh;
  baseY: number;
  phase: number;
  nextBlink: number;
}

export function createAgent(agent: AirGent, at: FloorPoint, floorY: number, showRing = true): AgentObject {
  const color = new THREE.Color(AGENT_COLOR[agent]);
  const group = new THREE.Group();
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.17, 40, 28), new THREE.MeshStandardMaterial({ color, roughness: 0.3, metalness: 0.15, emissive: color, emissiveIntensity: 0.35 }));
  const eye = new THREE.Group();
  const white = new THREE.Mesh(new THREE.SphereGeometry(0.075, 28, 18), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.2 }));
  white.scale.set(1, 0.92, 0.45);
  white.position.z = 0.135;
  const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.036, 20, 14), new THREE.MeshBasicMaterial({ color: 0x0b1020 }));
  pupil.position.z = 0.168;
  const glint = new THREE.Mesh(new THREE.SphereGeometry(0.011, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  glint.position.set(0.014, 0.016, 0.2);
  eye.add(white, pupil, glint);
  eye.position.y = 0.015;
  group.add(body, eye);
  group.position.set(at[0], floorY + 1.25, at[2]);

  const ring = new THREE.Mesh(
    new THREE.RingGeometry(AGENT_RADIUS_M - 0.06, AGENT_RADIUS_M, 128),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: showRing ? 0.45 : 0, side: THREE.DoubleSide, depthWrite: false })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(at[0], floorY + 0.01, at[2]);
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.16, 32), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.set(at[0], floorY + 0.012, at[2]);
  const holder = new THREE.Group();
  holder.add(group, ring, shadow);
  return { agent, group: holder, sphere: group, eye, ring, baseY: group.position.y, phase: Math.random() * Math.PI * 2, nextBlink: 0 };
}

/** Floats, blinks and turns the agent to look at the phone. */
export function animateAgent(a: AgentObject, t: number, camera: THREE.Vector3): void {
  a.sphere.position.y = a.baseY + Math.sin(t / 650 + a.phase) * 0.04;
  a.sphere.lookAt(camera.x, a.sphere.position.y, camera.z);
  if (t > a.nextBlink) {
    a.eye.scale.y = 0.08;
    if (t > a.nextBlink + 130) {
      a.eye.scale.y = 1;
      a.nextBlink = t + 2200 + Math.random() * 2800;
    }
  }
}

// ---------------------------------------------------------------------
// Path: a tube on the floor, coloured by the agent responsible for each part
// ---------------------------------------------------------------------
export function colorAt(index: number, placements: Array<{ agent: AirGent; pointIndex: number }>): string {
  let c = "#94A3B8"; // before ARRIVA
  for (const a of AGENTS) {
    const p = placements.find((x) => x.agent === a);
    if (p && p.pointIndex <= index) c = AGENT_COLOR[a];
  }
  return c;
}

export function buildPath(points: FloorPoint[], placements: Array<{ agent: AirGent; pointIndex: number }>, floorY: number): THREE.Group {
  const g = new THREE.Group();
  if (points.length < 2) return g;
  let start = 0;
  for (let i = 1; i <= points.length; i++) {
    const done = i === points.length || colorAt(i, placements) !== colorAt(start, placements);
    if (!done) continue;
    const run = points.slice(start, Math.min(points.length, i + 1));
    if (run.length >= 2) {
      const curve = new THREE.CatmullRomCurve3(run.map((p) => new THREE.Vector3(p[0], floorY + 0.03, p[2])));
      const mesh = new THREE.Mesh(
        new THREE.TubeGeometry(curve, Math.max(4, run.length * 3), 0.028, 10, false),
        new THREE.MeshStandardMaterial({ color: colorAt(start, placements), emissive: colorAt(start, placements), emissiveIntensity: 0.6, roughness: 0.4 })
      );
      g.add(mesh);
    }
    start = i;
  }
  return g;
}

export function disposeGroup(g: THREE.Object3D): void {
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose?.();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
    else mat?.dispose?.();
  });
  g.parent?.remove(g);
}

export const floorDistance = (a: FloorPoint, b: { x: number; z: number }) => Math.hypot(a[0] - b.x, a[2] - b.z);
