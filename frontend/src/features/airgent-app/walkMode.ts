// =====================================================================
// Camera mode for phones WITHOUT ARCore ("compass" tracking).
//
// - Live back camera via getUserMedia (works on any Android phone).
// - Position by pedestrian dead reckoning: each detected step moves you
//   STEP_M metres in the direction the camera faces (compass heading).
// - Frame: x = metres east, z = metres south of the start point (ARRIVA),
//   so -z is north. With an absolute compass, operator and patient share
//   this frame without needing to face the same way.
// - The path ribbon and the eye-sphere AirGents are drawn over the camera
//   with a simple pinhole projection (phone held upright at ~1.4 m).
// =====================================================================
import { AGENT_COLOR, AGENTS, type AirGent, type FloorPoint } from "./agents";
import { colorAt } from "./arScene";

export const STEP_M = 0.7;
const EYE_H = 1.4; // phone height above the floor
const AGENT_H = 1.15; // sphere centre height
const AGENT_R = 0.38; // sphere radius, metres (big enough to read from across a corridor)
const HALF_FOV = (32 * Math.PI) / 180;

export interface WalkScene {
  path: FloorPoint[];
  placements: Array<{ agent: AirGent; pointIndex: number }>;
  agents: Array<{ agent: AirGent; position: FloorPoint }>;
  /** The agent currently talking to the patient (animated). */
  speaking?: AirGent | null;
}

export interface WalkStatus {
  steps: number;
  camera: boolean;
  compass: "absolute" | "relative" | "none";
  motion: boolean;
  heading: number | null;
  /** True when the on-screen compass sets the direction instead of the phone's sensor. */
  manualHeading: boolean;
  error: string | null;
}

export interface WalkRuntime {
  devicePoint(): FloorPoint;
  status: WalkStatus;
  /** Joystick: x = right, y = forward, each -1..1, relative to where the camera faces. */
  setJoystick(x: number, y: number): void;
  /** Manual step (button) for when step detection misses. */
  addStep(): void;
  /** On-screen compass: set the facing direction in degrees (0 = north), or null for the phone's sensor. */
  setHeading(deg: number | null): void;
  /** Make the current spot the origin (ARRIVA). */
  reset(): void;
  end(): void;
}

/** Heading (deg, clockwise from north) of the BACK camera, from W3C device orientation angles. */
function cameraHeading(alpha: number, beta: number, gamma: number): number {
  const d = Math.PI / 180;
  const x = beta * d, y = gamma * d, z = alpha * d;
  const cY = Math.cos(y), cZ = Math.cos(z);
  const sX = Math.sin(x), sY = Math.sin(y), sZ = Math.sin(z);
  const vx = -cZ * sY - sZ * sX * cY;
  const vy = -sZ * sY + cZ * sX * cY;
  // Phone held flat: the camera points at the floor, so use the direction the top of the phone points.
  if (Math.hypot(vx, vy) < 0.15) return (360 - alpha + 360) % 360;
  let h = Math.atan(vx / vy);
  if (vy < 0) h += Math.PI;
  else if (vx < 0) h += 2 * Math.PI;
  return (h * 180) / Math.PI;
}

export async function startWalk(opts: {
  video: HTMLVideoElement;
  canvas: HTMLCanvasElement;
  scene: () => WalkScene;
  onFrame: (rt: WalkRuntime, pos: { x: number; z: number }) => void;
  onEnd: () => void;
}): Promise<WalkRuntime> {
  const status: WalkStatus = { steps: 0, camera: false, compass: "none", motion: false, heading: null, manualHeading: false, error: null };
  let manual: number | null = null;
  const pos = { x: 0, z: 0 };
  let hx = 0, hy = 0; // smoothed heading as a unit vector
  let ended = false;
  const joy = { x: 0, y: 0 };
  let lastT = 0;

  // ---- camera ----
  let stream: MediaStream | null = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    opts.video.srcObject = stream;
    opts.video.muted = true;
    opts.video.setAttribute("playsinline", "true");
    await opts.video.play().catch(() => undefined);
    status.camera = true;
  } catch (e) {
    status.error = `Camera: ${e instanceof Error ? e.message : String(e)}`;
  }

  // ---- compass ----
  const onOrient = (absolute: boolean) => (e: DeviceOrientationEvent) => {
    if (e.alpha == null || e.beta == null || e.gamma == null) return;
    if (!absolute && status.compass === "absolute") return;
    status.compass = absolute || e.absolute ? "absolute" : "relative";
    const deg = cameraHeading(e.alpha, e.beta, e.gamma);
    if (!Number.isFinite(deg)) return; // never let a bad reading poison the position
    const h = (deg * Math.PI) / 180;
    const k = status.heading == null ? 1 : 0.15;
    hx = hx * (1 - k) + Math.sin(h) * k;
    hy = hy * (1 - k) + Math.cos(h) * k;
    if (!Number.isFinite(hx) || !Number.isFinite(hy) || Math.hypot(hx, hy) < 1e-6) {
      hx = Math.sin(h);
      hy = Math.cos(h);
    }
    if (manual == null) status.heading = ((Math.atan2(hx, hy) * 180) / Math.PI + 360) % 360;
  };
  const absHandler = onOrient(true);
  const relHandler = onOrient(false);
  window.addEventListener("deviceorientationabsolute" as "deviceorientation", absHandler as EventListener);
  window.addEventListener("deviceorientation", relHandler);

  // ---- steps ----
  const step = () => {
    const h = ((status.heading ?? 0) * Math.PI) / 180; // no compass yet: treat as north
    if (!Number.isFinite(h)) return;
    pos.x += STEP_M * Math.sin(h);
    pos.z -= STEP_M * Math.cos(h);
    status.steps++;
  };
  let ema = 9.81, armed = true, lastStep = 0;
  const onMotion = (e: DeviceMotionEvent) => {
    const a = e.accelerationIncludingGravity;
    if (!a || a.x == null || a.y == null || a.z == null) return;
    status.motion = true;
    ema = ema * 0.8 + Math.hypot(a.x, a.y, a.z) * 0.2;
    const now = performance.now();
    if (armed && ema > 11.0 && now - lastStep > 320) {
      armed = false;
      lastStep = now;
      step();
    } else if (!armed && ema < 9.9) armed = true;
  };
  window.addEventListener("devicemotion", onMotion);

  const rt: WalkRuntime = {
    status,
    devicePoint: () => [round(pos.x), 0, round(pos.z)],
    addStep: step,
    setHeading: (deg) => {
      if (deg == null || !Number.isFinite(deg)) {
        manual = null;
        status.manualHeading = false;
        if (hx || hy) status.heading = ((Math.atan2(hx, hy) * 180) / Math.PI + 360) % 360;
        return;
      }
      manual = ((deg % 360) + 360) % 360;
      status.manualHeading = true;
      status.heading = manual;
    },
    setJoystick: (x, y) => {
      joy.x = Number.isFinite(x) ? x : 0;
      joy.y = Number.isFinite(y) ? y : 0;
    },
    reset: () => {
      pos.x = 0;
      pos.z = 0;
      status.steps = 0;
    },
    end: () => {
      if (ended) return;
      ended = true;
      cancelAnimationFrame(raf);
      window.removeEventListener("deviceorientationabsolute" as "deviceorientation", absHandler as EventListener);
      window.removeEventListener("deviceorientation", relHandler);
      window.removeEventListener("devicemotion", onMotion);
      stream?.getTracks().forEach((t) => t.stop());
      opts.video.srcObject = null;
      opts.onEnd();
    },
  };

  // ---- draw loop ----
  let raf = 0;
  const loop = (t: number) => {
    if (ended) return;
    // Joystick moves you at up to 1.2 m/s in the camera's frame.
    const dt = lastT ? Math.min(0.1, (t - lastT) / 1000) : 0;
    lastT = t;
    if ((joy.x || joy.y) && dt > 0) {
      const h = ((status.heading ?? 0) * Math.PI) / 180;
      const v = 1.2 * dt;
      pos.x += v * (joy.y * Math.sin(h) + joy.x * Math.cos(h));
      pos.z += v * (-joy.y * Math.cos(h) + joy.x * Math.sin(h));
    }
    try {
      opts.onFrame(rt, pos);
      draw(opts.canvas, opts.scene(), pos, status.heading, t);
    } catch (e) {
      status.error = e instanceof Error ? e.message : String(e);
    }
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
  return rt;
}

const round = (n: number) => Math.round(n * 1000) / 1000;

// ---------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------
function draw(canvas: HTMLCanvasElement, scene: WalkScene, pos: { x: number; z: number }, headingDeg: number | null, t: number) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  if (headingDeg != null) {
    const hd = (headingDeg * Math.PI) / 180;
    const f = w / 2 / Math.tan(HALF_FOV);
    const cx = w / 2, cy = h * 0.42;
    // Camera-space: fwd along the heading, right perpendicular to it.
    const toCam = (p: FloorPoint) => {
      const dx = p[0] - pos.x, dz = p[2] - pos.z;
      return { fwd: dx * Math.sin(hd) - dz * Math.cos(hd), right: dx * Math.cos(hd) + dz * Math.sin(hd) };
    };
    const project = (c: { fwd: number; right: number }, height: number) => ({ x: cx + (f * c.right) / c.fwd, y: cy + (f * (EYE_H - height)) / c.fwd });

    // Path ribbon on the floor.
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (let i = 1; i < scene.path.length; i++) {
      const a = toCam(scene.path[i - 1]), b = toCam(scene.path[i]);
      if (a.fwd < 0.4 || b.fwd < 0.4 || a.fwd > 40) continue;
      const pa = project(a, 0), pb = project(b, 0);
      ctx.strokeStyle = colorAt(i - 1, scene.placements);
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = Math.max(2, (f * 0.3) / ((a.fwd + b.fwd) / 2));
      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pb.x, pb.y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Agents, far to near.
    const visible = scene.agents
      .map((a) => ({ ...a, c: toCam(a.position) }))
      .sort((p, q) => q.c.fwd - p.c.fwd);
    for (const a of visible) {
      if (a.c.fwd < 0.5) continue;
      const talking = scene.speaking === a.agent;
      const bob = talking ? Math.abs(Math.sin(t / 140)) * 0.06 : Math.sin(t / 600 + AGENTS.indexOf(a.agent)) * 0.04;
      const p = project(a.c, AGENT_H + bob);
      const r = (f * AGENT_R) / a.c.fwd;
      if (p.x < -r || p.x > w + r) continue;
      const floor = project(a.c, 0);
      ctx.fillStyle = "rgba(0,0,0,0.25)";
      ctx.beginPath();
      ctx.ellipse(floor.x, floor.y, r * 0.9, r * 0.25, 0, 0, Math.PI * 2);
      ctx.fill();
      if (talking) drawSoundRings(ctx, a.agent, p.x, p.y, r, t);
      drawEyeSphere(ctx, a.agent, p.x, p.y, r * (talking ? 1 + Math.sin(t / 110) * 0.04 : 1), t, talking);
      ctx.fillStyle = "#fff";
      ctx.font = `700 ${Math.max(12, Math.min(20, r * 0.45))}px Inter, sans-serif`;
      ctx.textAlign = "center";
      ctx.fillText(`${a.agent} · ${Math.hypot(a.c.fwd, a.c.right).toFixed(1)} m`, p.x, p.y - r - 8);
    }
  }
  drawMiniMap(ctx, scene, pos, headingDeg, w, h);
}

function drawSoundRings(ctx: CanvasRenderingContext2D, agent: AirGent, x: number, y: number, r: number, t: number) {
  ctx.strokeStyle = AGENT_COLOR[agent];
  ctx.lineWidth = Math.max(2, r * 0.08);
  for (let k = 0; k < 3; k++) {
    const phase = ((t / 1300 + k / 3) % 1 + 1) % 1;
    ctx.globalAlpha = 0.7 * (1 - phase);
    ctx.beginPath();
    ctx.arc(x, y, r * (1.05 + phase * 0.6), 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

export function drawEyeSphere(ctx: CanvasRenderingContext2D, agent: AirGent, x: number, y: number, r: number, t: number, talking = false) {
  const color = AGENT_COLOR[agent];
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  g.addColorStop(0, "#ffffff");
  g.addColorStop(0.25, color);
  g.addColorStop(1, shade(color, -0.45));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  const blink = (t + AGENTS.indexOf(agent) * 700) % 4200 < 140;
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.ellipse(x, y - r * 0.05, r * 0.36, blink ? r * 0.04 : r * 0.36, 0, 0, Math.PI * 2);
  ctx.fill();
  if (!blink) {
    ctx.fillStyle = "#0B1020";
    ctx.beginPath();
    ctx.arc(x, y - r * 0.05, r * 0.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(x + r * 0.06, y - r * 0.12, r * 0.05, 0, Math.PI * 2);
    ctx.fill();
  }
  if (talking) {
    ctx.fillStyle = "rgba(11,16,32,0.8)";
    ctx.beginPath();
    ctx.ellipse(x, y + r * 0.48, r * 0.2, r * (0.05 + Math.abs(Math.sin(t / 90)) * 0.1), 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v + (amt < 0 ? v * amt : (255 - v) * amt))));
  return `rgb(${c(n >> 16)},${c((n >> 8) & 255)},${c(n & 255)})`;
}

/** North-up map of the whole path, bottom-left. */
function drawMiniMap(ctx: CanvasRenderingContext2D, scene: WalkScene, pos: { x: number; z: number }, headingDeg: number | null, w: number, h: number) {
  // Top-left under the status box: never covered by the buttons at the bottom.
  const size = Math.min(150, w * 0.4);
  const x0 = 12, y0 = 128;
  void h;
  ctx.fillStyle = "rgba(0,0,0,0.55)";
  roundRect(ctx, x0, y0, size, size, 14);
  ctx.fill();
  const pts = [...scene.path.map((p) => ({ x: p[0], z: p[2] })), pos].filter((p) => Number.isFinite(p.x) && Number.isFinite(p.z));
  const minX = Math.min(...pts.map((p) => p.x)), maxX = Math.max(...pts.map((p) => p.x));
  const minZ = Math.min(...pts.map((p) => p.z)), maxZ = Math.max(...pts.map((p) => p.z));
  const span = Math.max(4, maxX - minX, maxZ - minZ);
  const s = (size - 24) / span;
  const mx = (x: number) => x0 + 12 + (x - minX) * s + ((span - (maxX - minX)) * s) / 2;
  const mz = (z: number) => y0 + 12 + (z - minZ) * s + ((span - (maxZ - minZ)) * s) / 2;
  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  for (let i = 1; i < scene.path.length; i++) {
    ctx.strokeStyle = colorAt(i - 1, scene.placements);
    ctx.beginPath();
    ctx.moveTo(mx(scene.path[i - 1][0]), mz(scene.path[i - 1][2]));
    ctx.lineTo(mx(scene.path[i][0]), mz(scene.path[i][2]));
    ctx.stroke();
  }
  for (const a of scene.agents) {
    ctx.fillStyle = AGENT_COLOR[a.agent];
    ctx.beginPath();
    ctx.arc(mx(a.position[0]), mz(a.position[2]), 5, 0, Math.PI * 2);
    ctx.fill();
  }
  const px = mx(pos.x), pz = mz(pos.z);
  if (headingDeg != null) {
    const hd = (headingDeg * Math.PI) / 180;
    ctx.fillStyle = "rgba(255,255,255,0.35)";
    ctx.beginPath();
    ctx.moveTo(px, pz);
    ctx.arc(px, pz, 22, hd - Math.PI / 2 - 0.5, hd - Math.PI / 2 + 0.5);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.arc(px, pz, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.7)";
  ctx.font = "600 10px Inter, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("N", x0 + size / 2, y0 + 10);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
