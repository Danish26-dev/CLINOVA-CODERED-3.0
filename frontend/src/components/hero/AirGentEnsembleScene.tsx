import { Suspense, useEffect, useRef, useState } from "react";
import { Canvas, useThree, useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { AirGentEnsembleModel } from "./AirGentEnsembleModel";
import { WebGLErrorBoundary } from "../shared/WebGLErrorBoundary";
import { AIRGENTS } from "../../lib/content";
import { useReducedMotion } from "../../hooks/useReducedMotion";
import { useIsMobile } from "../../hooks/useMediaQuery";
import type { AirGentId } from "../../models";

function supportsWebGL(): boolean {
  try {
    const canvas = document.createElement("canvas");
    const ctx = (canvas.getContext("webgl") || canvas.getContext("experimental-webgl")) as WebGLRenderingContext | null;
    const ok = !!(window.WebGLRenderingContext && ctx);
    // explicitly free the probe context instead of leaving it to GC — WebGL
    // contexts count against the browser's hard per-process context limit
    // immediately on creation, well before garbage collection would reclaim them.
    ctx?.getExtension("WEBGL_lose_context")?.loseContext();
    return ok;
  } catch {
    return false;
  }
}

/** Screen-space projection of each AirGent's 3D position, used to place HTML label
 *  overlays. Labels are NEVER rendered inside the canvas, so they can never mirror
 *  or misorient regardless of camera/scene rotation. */
function LabelProjector({
  positions,
  onProject,
}: {
  positions: Record<AirGentId, [number, number, number]>;
  onProject: (screenPositions: Record<AirGentId, { x: number; y: number }>) => void;
}) {
  const { camera, size } = useThree();
  const vec = useRef(new THREE.Vector3());
  const lastSent = useRef(0);

  useFrame(({ clock }) => {
    // Labels only need to track the slow group rotation, not every render frame.
    // Throttling to ~12fps keeps the label overlay in sync visually while cutting
    // the React state-update rate (and associated reconciliation work) by 5x.
    if (clock.elapsedTime - lastSent.current < 0.08) return;
    lastSent.current = clock.elapsedTime;

    const result = {} as Record<AirGentId, { x: number; y: number }>;
    (Object.keys(positions) as AirGentId[]).forEach((id) => {
      vec.current.set(...positions[id]);
      vec.current.project(camera);
      result[id] = {
        x: (vec.current.x * 0.5 + 0.5) * size.width,
        y: (-vec.current.y * 0.5 + 0.5) * size.height,
      };
    });
    onProject(result);
  });

  return null;
}

function LoadingFallback() {
  return (
    <div className="absolute inset-0 flex items-center justify-center">
      <div className="flex flex-col items-center gap-3">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-cobalt-blue border-t-transparent" />
        <span className="text-xs tracking-wide text-cool-grey">Loading AirGent Ensemble…</span>
      </div>
    </div>
  );
}

function StaticFallback() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
      <div className="flex flex-wrap items-center justify-center gap-3">
        {AIRGENTS.map((a) => (
          <div key={a.id} className="flex flex-col items-center gap-1.5">
            <span className="h-4 w-4 rounded-full" style={{ backgroundColor: a.color }} aria-hidden />
            <span className="text-[10px] font-semibold tracking-wide text-soft-white">{a.name}</span>
          </div>
        ))}
      </div>
      <p className="max-w-xs text-sm text-cool-grey">
        Five coordinated AirGents connect the patient journey. This browser doesn't support the
        interactive 3D view.
      </p>
    </div>
  );
}

const ENSEMBLE_POSITIONS: Record<AirGentId, [number, number, number]> = {
  arriva: [-1.05, 0.12, -0.35],
  navix: [-0.4, -0.3, 0.55],
  consulta: [0.15, 0.45, -0.1],
  servix: [0.75, -0.08, 0.15],
  continua: [1.2, 0.38, -0.15],
};

interface InteractiveEnsembleProps {
  activeAgent: AirGentId | null;
  setActiveAgent: (id: AirGentId | null) => void;
  setScreenPositions: (p: Record<AirGentId, { x: number; y: number }>) => void;
  reducedMotion: boolean;
}

function InteractiveEnsemble({ activeAgent, setActiveAgent, setScreenPositions, reducedMotion }: InteractiveEnsembleProps) {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (reducedMotion) return;
    const interval = setInterval(() => setProgress((p) => (p + 0.0035) % 1), 30);
    return () => clearInterval(interval);
  }, [reducedMotion]);

  return (
    <Canvas
      camera={{ position: [0, 0.3, 3.4], fov: 38 }}
      dpr={[1, 1.25]}
      gl={{ powerPreference: "low-power", antialias: false, failIfMajorPerformanceCaveat: false }}
      onCreated={({ gl }) => {
        // A transient WebGL context loss (common when a system is low on GPU/driver
        // resources, e.g. many other GPU-accelerated tabs open) would otherwise
        // surface as a thrown error during the next draw call and trip the error
        // boundary permanently, even though the browser typically restores the
        // context moments later. Suppress the browser's default "lose it forever"
        // behaviour so three.js's own lost/restored handling can recover in place.
        const canvas = gl.domElement;
        const onLost = (e: Event) => e.preventDefault();
        canvas.addEventListener("webglcontextlost", onLost, false);
      }}
    >
      <color attach="background" args={["#041c6e"]} />
      <fog attach="fog" args={["#021861", 4.5, 7]} />
      <ambientLight intensity={0.95} />
      <directionalLight position={[3, 4, 3]} intensity={1.4} />
      <directionalLight position={[-3, 1.5, 2.5]} intensity={0.7} color="#F8F9FC" />

      <AirGentEnsembleModel
        activeAgent={activeAgent}
        onHover={setActiveAgent}
        onSelect={setActiveAgent}
        journeyProgress={progress}
        reducedMotion={reducedMotion}
      />
      <LabelProjector positions={ENSEMBLE_POSITIONS} onProject={setScreenPositions} />
    </Canvas>
  );
}

export function AirGentEnsembleScene() {
  const [activeAgent, setActiveAgent] = useState<AirGentId | null>(null);
  const [screenPositions, setScreenPositions] = useState<Record<AirGentId, { x: number; y: number }> | null>(null);
  const reducedMotion = useReducedMotion();
  const isMobile = useIsMobile();
  // Lazy initializer: the function only runs once, on mount. Passing
  // `supportsWebGL()` directly to useRef (or useState) evaluates the call on
  // every single render, and each call allocates a throwaway WebGL context via
  // a temporary canvas that nothing ever disposes. With this component
  // re-rendering continuously (screen-space label positions update every
  // frame), that leaked a new context dozens of times per second, blowing
  // past the browser's context budget and forcing it to evict the real
  // rendering context — the visible "appearing and disappearing" flicker.
  const [webglOk] = useState(() => supportsWebGL());
  const containerRef = useRef<HTMLDivElement>(null);

  const activeAgentData = AIRGENTS.find((a) => a.id === activeAgent);

  if (!webglOk) {
    return (
      <div className="relative h-full w-full rounded-3xl bg-midnight-navy/40">
        <StaticFallback />
      </div>
    );
  }

  return (
    <div ref={containerRef} className="relative h-full w-full select-none rounded-3xl bg-midnight-navy">
      <WebGLErrorBoundary fallback={<StaticFallback />}>
        <Suspense fallback={<LoadingFallback />}>
          <InteractiveEnsemble
            activeAgent={activeAgent}
            setActiveAgent={setActiveAgent}
            setScreenPositions={setScreenPositions}
            reducedMotion={reducedMotion || isMobile}
          />
        </Suspense>

        {/* HTML label overlays — screen-space positioned, never rendered in-canvas,
            so they can never mirror or misorient. */}
        {!isMobile &&
          screenPositions &&
          AIRGENTS.map((agent) => {
            const id = agent.id as AirGentId;
            const pos = screenPositions[id];
            if (!pos) return null;
            const isActive = activeAgent === id;
            return (
              <button
                key={id}
                onClick={() => setActiveAgent(isActive ? null : id)}
                className="absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-bold tracking-wide transition-all"
                style={{
                  left: pos.x,
                  top: pos.y + 46,
                  color: isActive ? "#F8F9FC" : "rgba(248,249,252,0.55)",
                  backgroundColor: isActive ? "rgba(37,93,206,0.35)" : "transparent",
                }}
              >
                {agent.name}
              </button>
            );
          })}
      </WebGLErrorBoundary>

      {activeAgentData && (
        <div className="pointer-events-none absolute bottom-3 left-3 max-w-[240px] rounded-2xl bg-pure-white/95 p-4 shadow-lg backdrop-blur">
          <p className="text-xs font-bold uppercase tracking-widest" style={{ color: activeAgentData.color }}>
            {activeAgentData.name}
          </p>
          <p className="mt-1 text-xs font-semibold text-midnight-navy">{activeAgentData.role}</p>
          <p className="mt-1 text-[11px] leading-relaxed text-secondary-text">{activeAgentData.description}</p>
        </div>
      )}
    </div>
  );
}
