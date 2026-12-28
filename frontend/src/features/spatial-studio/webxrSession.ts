// WebXR immersive-ar session with hit-test, rendered with three.js.
// This only runs on devices where detectCapabilities() reported immersiveAr (Chrome on ARCore Android).
// It could not be exercised on a physical device in the build environment.
//
// Points are tied to this session's tracking space ("AR_SESSION" coordinates). They only become
// floor-relative via pencilModel.arToFloor() once a reference (QR anchor pose or chosen origin)
// exists. WebXR anchors, if granted, are session-scoped and are NOT persistent.
import * as THREE from "three";

export interface ArPlace { worldX: number; worldY: number; worldZ: number }
/** `floorY` is the height of the last floor hit in session coordinates, or null if no floor was detected yet. */
export interface ArViewer { x: number; z: number; yawRad: number; floorY: number | null }
export interface ArDiagnostics { trackingPose: boolean; floorHit: boolean; frames: number }
export interface ArMarker { x: number; y: number; z: number; color: number; selected?: boolean }

export interface ArController {
  end(): void;
  viewer(): ArViewer | null;
  setScene(markers: ArMarker[], lines: Array<[number, number]>): void;
}

interface Options {
  overlay: HTMLElement;
  onPlace: (p: ArPlace) => void;
  onEnd: () => void;
  onStatus: (s: string) => void;
  /** Called about twice a second. Used by the device diagnostics page. */
  onDiagnostics?: (d: ArDiagnostics) => void;
}

type XrNav = { xr?: { requestSession: (mode: string, init: unknown) => Promise<XRSession> } };

export async function startArSession(opts: Options): Promise<ArController> {
  const nav = navigator as unknown as XrNav;
  if (!nav.xr) throw new Error("WebXR is not available in this browser.");

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.xr.enabled = true;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 1.2));

  const reticle = new THREE.Mesh(new THREE.RingGeometry(0.07, 0.1, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x255dce }));
  reticle.matrixAutoUpdate = false;
  reticle.visible = false;
  scene.add(reticle);

  const group = new THREE.Group();
  scene.add(group);

  const session = await nav.xr.requestSession("immersive-ar", {
    requiredFeatures: ["hit-test"],
    optionalFeatures: ["dom-overlay", "local-floor"],
    domOverlay: { root: opts.overlay },
  });
  renderer.xr.setReferenceSpaceType("local");
  await renderer.xr.setSession(session);

  const viewerSpace = await session.requestReferenceSpace("viewer");
  const hitSource = (await session.requestHitTestSource?.({ space: viewerSpace })) ?? null;
  if (!hitSource) {
    session.end();
    throw new Error("This device cannot hit-test the floor.");
  }

  let lastViewer: ArViewer | null = null;
  let lastFloorY: number | null = null;
  let frames = 0;
  let lastDiag = 0;
  let sawPose = false;
  let sawFloor = false;
  const euler = new THREE.Euler(0, 0, 0, "YXZ");
  const quat = new THREE.Quaternion();

  // Taps on overlay buttons must not drop a point.
  const stop = (e: Event) => e.preventDefault();
  opts.overlay.addEventListener("beforexrselect", stop);

  session.addEventListener("select", () => {
    if (!reticle.visible) {
      opts.onStatus("No floor detected yet. Move the phone slowly until the ring appears.");
      return;
    }
    const p = new THREE.Vector3().setFromMatrixPosition(reticle.matrix);
    opts.onPlace({ worldX: p.x, worldY: p.y, worldZ: p.z });
  });

  let ended = false;
  const finish = () => {
    if (ended) return;
    ended = true;
    opts.overlay.removeEventListener("beforexrselect", stop);
    renderer.setAnimationLoop(null);
    renderer.dispose();
    opts.onEnd();
  };
  session.addEventListener("end", finish);

  renderer.setAnimationLoop((_t, frame) => {
    if (!frame) return;
    const refSpace = renderer.xr.getReferenceSpace();
    if (!refSpace) return;
    const results = frame.getHitTestResults(hitSource);
    if (results.length) {
      const pose = results[0].getPose(refSpace);
      if (pose) {
        reticle.visible = true;
        reticle.matrix.fromArray(pose.transform.matrix);
        lastFloorY = pose.transform.position.y;
        sawFloor = true;
      }
    } else reticle.visible = false;
    const vp = frame.getViewerPose(refSpace);
    if (vp) {
      const o = vp.transform.orientation;
      quat.set(o.x, o.y, o.z, o.w);
      euler.setFromQuaternion(quat, "YXZ");
      lastViewer = { x: vp.transform.position.x, z: vp.transform.position.z, yawRad: euler.y, floorY: lastFloorY };
      sawPose = true;
    }
    frames++;
    const now = performance.now();
    if (opts.onDiagnostics && now - lastDiag > 500) {
      lastDiag = now;
      opts.onDiagnostics({ trackingPose: sawPose && !!vp, floorHit: sawFloor && reticle.visible, frames });
    }
    renderer.render(scene, camera);
  });

  return {
    end: () => session.end().catch(() => finish()),
    viewer: () => lastViewer,
    setScene: (markers, lines) => {
      for (const c of [...group.children]) {
        group.remove(c);
        const m = c as THREE.Mesh | THREE.Line;
        m.geometry?.dispose();
        (m.material as THREE.Material | undefined)?.dispose();
      }
      for (const m of markers) {
        const s = new THREE.Mesh(new THREE.SphereGeometry(m.selected ? 0.07 : 0.05, 16, 16), new THREE.MeshBasicMaterial({ color: m.color }));
        s.position.set(m.x, m.y + 0.05, m.z);
        group.add(s);
      }
      for (const [a, b] of lines) {
        const A = markers[a], B = markers[b];
        if (!A || !B) continue;
        const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(A.x, A.y + 0.05, A.z), new THREE.Vector3(B.x, B.y + 0.05, B.z)]);
        group.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0x021861 })));
      }
    },
  };
}
