import { Suspense, useEffect, useRef, useState } from "react";
import { Canvas, useThree, useFrame } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { RotateCcw } from "lucide-react";
import { JourneyAtlasModel } from "./JourneyAtlasModel";
import { WebGLErrorBoundary } from "../shared/WebGLErrorBoundary";
import { useSpatialStore } from "../../store/useSpatialStore";
import { AIRGENTS } from "../../lib/content";
import { useReducedMotion } from "../../hooks/useReducedMotion";
import { useIsMobile } from "../../hooks/useMediaQuery";
import type { AirGentId, Building, SpatialNode, SpatialRoute } from "../../models";

function supportsWebGL(): boolean {
  try {
    const canvas = document.createElement("canvas");
    return !!(window.WebGLRenderingContext && (canvas.getContext("webgl") || canvas.getContext("experimental-webgl")));
  } catch {
    return false;
  }
}

function PointerParallax({ enabled }: { enabled: boolean }) {
  const { camera } = useThree();
  const target = useRef(new THREE.Vector2(0, 0));
  const base = useRef(camera.position.clone());

  useEffect(() => {
    if (!enabled) return;
    const handler = (e: PointerEvent) => {
      target.current.set((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1);
    };
    window.addEventListener("pointermove", handler);
    return () => window.removeEventListener("pointermove", handler);
  }, [enabled]);

  useFrame(() => {
    if (!enabled) return;
    camera.position.x = THREE.MathUtils.lerp(camera.position.x, base.current.x + target.current.x * 0.35, 0.04);
    camera.position.y = THREE.MathUtils.lerp(camera.position.y, base.current.y - target.current.y * 0.2, 0.04);
    camera.lookAt(0, 0.3, 0);
  });

  return null;
}

function LoadingFallback() {
  return (
    <div className="absolute inset-0 flex items-center justify-center">
      <div className="flex flex-col items-center gap-3">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-cobalt-blue border-t-transparent" />
        <span className="text-xs tracking-wide text-secondary-text">Loading Journey Atlas…</span>
      </div>
    </div>
  );
}

function StaticFallback() {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 rounded-3xl bg-cool-grey p-8 text-center">
      <div className="grid grid-cols-5 gap-3">
        {AIRGENTS.map((a) => (
          <div key={a.id} className="flex flex-col items-center gap-1">
            <span className="h-3 w-3 rounded-full" style={{ backgroundColor: a.color }} aria-hidden />
            <span className="text-[10px] font-semibold tracking-wide text-midnight-navy">{a.name}</span>
          </div>
        ))}
      </div>
      <p className="max-w-xs text-sm text-secondary-text">
        The CLINOVA Journey Atlas requires WebGL, which isn't available in this browser.
      </p>
    </div>
  );
}

function InteractiveAtlas({
  building,
  nodes,
  routes,
  isMobile,
  reducedMotion,
  compact,
}: {
  building: Building;
  nodes: SpatialNode[];
  routes: SpatialRoute[];
  isMobile: boolean;
  reducedMotion: boolean;
  compact: boolean;
}) {
  const [hoveredStation, setHoveredStation] = useState<string | null>(null);
  const [selectedStation, setSelectedStation] = useState<string | null>(null);
  const [activeAgent, setActiveAgent] = useState<AirGentId | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [progress, setProgress] = useState(0);

  const activeStationId = hoveredStation ?? selectedStation;
  const activeNode = nodes.find((n) => n.id === activeStationId);

  useEffect(() => {
    if (reducedMotion) return;
    const interval = setInterval(() => setProgress((p) => (p + 0.004) % 1), 30);
    return () => clearInterval(interval);
  }, [reducedMotion]);

  const cameraDistance = isMobile || compact ? 6 : 5.2;

  return (
    <>
      <Canvas key={resetKey} shadows camera={{ position: [3.2, 2.4, cameraDistance], fov: 40 }} dpr={[1, 1.8]}>
        <color attach="background" args={["#F8F9FC"]} />
        <ambientLight intensity={0.7} />
        <directionalLight position={[4, 6, 3]} intensity={1} castShadow />
        <directionalLight position={[-4, 2, -3]} intensity={0.3} />

        <JourneyAtlasModel
          building={building}
          nodes={nodes}
          routes={routes}
          activeAgent={activeAgent}
          onHoverStation={setHoveredStation}
          onSelectStation={setSelectedStation}
          selectedStationId={selectedStation}
          journeyProgress={progress}
        />

        {!isMobile && (
          <OrbitControls enablePan={false} enableZoom={false} minPolarAngle={Math.PI / 3.2} maxPolarAngle={Math.PI / 2.1} />
        )}
        {!isMobile && !reducedMotion && <PointerParallax enabled />}
      </Canvas>

      <button
        onClick={() => {
          setSelectedStation(null);
          setActiveAgent(null);
          setResetKey((k) => k + 1);
        }}
        className="absolute bottom-4 right-4 flex items-center gap-1.5 rounded-full bg-midnight-navy/90 px-3 py-2 text-[11px] font-medium text-soft-white backdrop-blur transition-colors hover:bg-cobalt-blue"
      >
        <RotateCcw size={13} />
        Reset view
      </button>

      <div className="absolute left-4 top-4 flex gap-1.5">
        {AIRGENTS.map((a) => {
          const id = a.id as AirGentId;
          const on = activeAgent === id;
          return (
            <button
              key={a.id}
              onClick={() => setActiveAgent(on ? null : id)}
              className="h-7 w-7 rounded-full border-2 transition-transform"
              style={{ backgroundColor: a.color, borderColor: on ? "#DE1110" : "transparent", transform: on ? "scale(1.15)" : "scale(1)" }}
              aria-label={`Highlight ${a.name}`}
              title={a.name}
            />
          );
        })}
      </div>

      {activeNode && (
        <div className="pointer-events-none absolute bottom-4 left-4 max-w-[220px] rounded-2xl bg-pure-white/95 p-4 shadow-lg backdrop-blur">
          <p className="text-xs font-bold uppercase tracking-widest text-cobalt-blue">{activeNode.label}</p>
          <p className="mt-1 text-xs text-secondary-text">{activeNode.type.replace(/-/g, " ")}</p>
          {activeNode.assignedAgentId && (
            <p className="mt-1 text-[11px] font-semibold text-midnight-navy">
              Agent: {AIRGENTS.find((a) => a.id === activeNode.assignedAgentId)?.name}
            </p>
          )}
        </div>
      )}

      <p className="absolute right-4 top-4 rounded-full bg-pure-white/90 px-2.5 py-1 text-[10px] font-medium text-secondary-text">
        Demonstration spatial configuration
      </p>
    </>
  );
}

export function JourneyAtlasScene({ compact = false }: { compact?: boolean }) {
  const { buildings, nodes, routes } = useSpatialStore();
  const reducedMotion = useReducedMotion();
  const isMobile = useIsMobile();
  const webglOk = useRef(supportsWebGL());

  const building = buildings[0];

  if (!webglOk.current || !building) {
    return (
      <div className="relative aspect-square w-full max-w-xl">
        <StaticFallback />
      </div>
    );
  }

  return (
    <div className="relative aspect-square w-full max-w-xl select-none">
      <WebGLErrorBoundary fallback={<StaticFallback />}>
        <Suspense fallback={<LoadingFallback />}>
          <InteractiveAtlas
            building={building}
            nodes={nodes}
            routes={routes}
            isMobile={isMobile}
            reducedMotion={reducedMotion}
            compact={compact}
          />
        </Suspense>
      </WebGLErrorBoundary>
    </div>
  );
}
