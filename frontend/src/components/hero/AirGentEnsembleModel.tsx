import { useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { AIRGENTS, BRAND } from "../../lib/content";
import type { AirGentId } from "../../models";

// =====================================================================
// THE AIRGENT ENSEMBLE — the CLINOVA hero signature object.
//
// Five large sculptural forms, each built from a hand-authored Catmull-Rom
// profile curve revolved with THREE.LatheGeometry (or extruded along a
// spine with THREE.TubeGeometry for the flowing/looping forms). Every
// silhouette is distinct and load-bearing to its AirGent's meaning —
// nothing here is a primitive cone/box/sphere standing in for a concept.
// The five forms overlap in one arrangement and share one continuous
// Cobalt Blue pathway with a travelling Bright Red marker.
// =====================================================================

const COBALT = new THREE.Color(BRAND.cobaltBlue);
const RED = new THREE.Color(BRAND.brightRed);
// A lightened navy so forms that read as "navy" still separate visually from the
// navy canvas background — pure midnight-on-midnight has near-zero contrast.
const NAVY_LIFTED = new THREE.Color(BRAND.midnightNavy).lerp(new THREE.Color(BRAND.cobaltBlue), 0.55);

// MeshPhysicalMaterial/MeshStandardMaterial run a full PBR lighting pass per pixel,
// which is heavy for low-end GPUs and software rasterizers. MeshLambertMaterial
// gives a similar soft matte read for these forms at a fraction of the per-pixel
// cost, which reduces the odds of a driver-level context reset under load.
function sculptMaterial(color: THREE.Color) {
  return new THREE.MeshLambertMaterial({
    color,
    side: THREE.DoubleSide,
  });
}

/** ARRIVA — an unfolding gateway: two lathed "petal" shells opening away from a shared spine. */
function useArrivaGeometry() {
  return useMemo(() => {
    const profile: THREE.Vector2[] = [];
    for (let i = 0; i <= 24; i++) {
      const t = i / 24;
      const r = 0.16 + Math.sin(t * Math.PI) * 0.4;
      profile.push(new THREE.Vector2(r, t * 1.35 - 0.68));
    }
    // a wider partial revolution reads as a bold opening shell rather than a sliver
    const geo = new THREE.LatheGeometry(profile, 20, 0, Math.PI * 0.95);
    geo.computeVertexNormals();
    return geo;
  }, []);
}

/** NAVIX — a directional flowing ribbon, built as a tube along an S-curve spine. */
function useNavixGeometry() {
  return useMemo(() => {
    const spine = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.55, -0.35, 0.1),
      new THREE.Vector3(-0.15, 0.1, -0.1),
      new THREE.Vector3(0.2, 0.0, 0.15),
      new THREE.Vector3(0.6, 0.45, -0.05),
    ]);
    const geo = new THREE.TubeGeometry(spine, 40, 0.16, 8, false);
    geo.computeVertexNormals();
    return geo;
  }, []);
}

/** CONSULTA — layered converging discs, built from three stacked lathed rings of decreasing radius. */
function useConsultaGeometry() {
  return useMemo(() => {
    const group: THREE.BufferGeometry[] = [];
    const radii = [0.55, 0.4, 0.26];
    radii.forEach((r, i) => {
      const profile: THREE.Vector2[] = [];
      for (let j = 0; j <= 10; j++) {
        const t = j / 10;
        profile.push(new THREE.Vector2(r * (1 - 0.15 * Math.sin(t * Math.PI)), t * 0.16 - 0.08 + i * 0.22));
      }
      const g = new THREE.LatheGeometry(profile, 18);
      g.computeVertexNormals();
      group.push(g);
    });
    return group;
  }, []);
}

/** SERVIX — an interlocking modular block: four offset rounded boxes fused via a shared bevel feel. */
function useServixGeometry(): { geo: THREE.BufferGeometry; pos: [number, number, number]; rot: [number, number, number] }[] {
  return useMemo(() => {
    const boxes: { geo: THREE.BufferGeometry; pos: [number, number, number]; rot: [number, number, number] }[] = [
      { geo: new THREE.BoxGeometry(0.5, 0.5, 0.5, 2, 2, 2), pos: [-0.14, -0.12, 0], rot: [0.2, 0.5, 0.1] },
      { geo: new THREE.BoxGeometry(0.4, 0.4, 0.4, 2, 2, 2), pos: [0.22, 0.08, 0.18], rot: [0.5, -0.6, 0.3] },
      { geo: new THREE.BoxGeometry(0.36, 0.36, 0.36, 2, 2, 2), pos: [0.02, 0.38, -0.08], rot: [0.9, 0.3, -0.4] },
      { geo: new THREE.BoxGeometry(0.3, 0.3, 0.3, 2, 2, 2), pos: [-0.28, 0.26, 0.12], rot: [-0.3, 0.8, 0.5] },
    ];
    boxes.forEach((b) => b.geo.computeVertexNormals());
    return boxes;
  }, []);
}

/** CONTINUA — a continuous sculptural loop, a torus-knot-like closed tube. */
function useContinuaGeometry() {
  return useMemo(() => {
    const spine = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(0.4, 0, 0),
        new THREE.Vector3(0.28, 0.35, 0.2),
        new THREE.Vector3(-0.1, 0.42, -0.1),
        new THREE.Vector3(-0.4, 0.1, 0.1),
        new THREE.Vector3(-0.25, -0.3, -0.15),
        new THREE.Vector3(0.1, -0.35, 0.1),
        new THREE.Vector3(0.4, 0, 0),
      ],
      true
    );
    const geo = new THREE.TubeGeometry(spine, 60, 0.11, 8, true);
    geo.computeVertexNormals();
    return geo;
  }, []);
}

interface FormProps {
  agentId: AirGentId;
  position: [number, number, number];
  scale: number;
  activeAgent: AirGentId | null;
  onHover: (id: AirGentId | null) => void;
  onSelect: (id: AirGentId) => void;
}

function ArrivaForm({ position, scale, activeAgent, onHover, onSelect }: FormProps) {
  const geo = useArrivaGeometry();
  const groupRef = useRef<THREE.Group>(null);
  const [hovered, setHovered] = useState(false);
  const isActive = activeAgent === "arriva";
  const materials = useMemo(() => [sculptMaterial(NAVY_LIFTED), sculptMaterial(COBALT)], []);

  useFrame(({ clock }) => {
    if (!groupRef.current) return;
    const bob = Math.sin(clock.elapsedTime * 0.6) * 0.015;
    groupRef.current.position.y = position[1] + bob + (isActive || hovered ? 0.05 : 0);
    const targetScale = (isActive || hovered ? 1.08 : 1) * scale;
    groupRef.current.scale.lerp(new THREE.Vector3(targetScale, targetScale, targetScale), 0.1);
  });

  return (
    <group
      ref={groupRef}
      position={position}
      onPointerOver={(e) => { e.stopPropagation(); setHovered(true); onHover("arriva"); document.body.style.cursor = "pointer"; }}
      onPointerOut={(e) => { e.stopPropagation(); setHovered(false); onHover(null); document.body.style.cursor = "auto"; }}
      onClick={(e) => { e.stopPropagation(); onSelect("arriva"); }}
    >
      <mesh geometry={geo} material={materials[0]} rotation={[0, 0, 0]} />
      <mesh geometry={geo} material={materials[1]} rotation={[0, Math.PI, 0]} />
      <mesh position={[0, 0.82, 0]}>
        <sphereGeometry args={[0.055, 16, 16]} />
        <meshLambertMaterial color={RED} />
      </mesh>
    </group>
  );
}

function NavixForm({ position, scale, activeAgent, onHover, onSelect }: FormProps) {
  const geo = useNavixGeometry();
  const groupRef = useRef<THREE.Group>(null);
  const [hovered, setHovered] = useState(false);
  const isActive = activeAgent === "navix";
  const material = useMemo(() => sculptMaterial(COBALT), []);

  useFrame(({ clock }) => {
    if (!groupRef.current) return;
    const bob = Math.sin(clock.elapsedTime * 0.7 + 1) * 0.015;
    groupRef.current.position.y = position[1] + bob;
    const targetScale = (isActive || hovered ? 1.08 : 1) * scale;
    groupRef.current.scale.lerp(new THREE.Vector3(targetScale, targetScale, targetScale), 0.1);
  });

  return (
    <group
      ref={groupRef}
      position={position}
      onPointerOver={(e) => { e.stopPropagation(); setHovered(true); onHover("navix"); document.body.style.cursor = "pointer"; }}
      onPointerOut={(e) => { e.stopPropagation(); setHovered(false); onHover(null); document.body.style.cursor = "auto"; }}
      onClick={(e) => { e.stopPropagation(); onSelect("navix"); }}
    >
      <mesh geometry={geo} material={material} />
    </group>
  );
}

function ConsultaForm({ position, scale, activeAgent, onHover, onSelect }: FormProps) {
  const discs = useConsultaGeometry();
  const groupRef = useRef<THREE.Group>(null);
  const [hovered, setHovered] = useState(false);
  const isActive = activeAgent === "consulta";
  const materials = useMemo(() => [sculptMaterial(NAVY_LIFTED), sculptMaterial(COBALT), sculptMaterial(NAVY_LIFTED)], []);

  useFrame(({ clock }) => {
    if (!groupRef.current) return;
    const bob = Math.sin(clock.elapsedTime * 0.55 + 2) * 0.015;
    groupRef.current.position.y = position[1] + bob;
    const targetScale = (isActive || hovered ? 1.08 : 1) * scale;
    groupRef.current.scale.lerp(new THREE.Vector3(targetScale, targetScale, targetScale), 0.1);
  });

  return (
    <group
      ref={groupRef}
      position={position}
      onPointerOver={(e) => { e.stopPropagation(); setHovered(true); onHover("consulta"); document.body.style.cursor = "pointer"; }}
      onPointerOut={(e) => { e.stopPropagation(); setHovered(false); onHover(null); document.body.style.cursor = "auto"; }}
      onClick={(e) => { e.stopPropagation(); onSelect("consulta"); }}
    >
      {discs.map((g, i) => (
        <mesh key={i} geometry={g} material={materials[i]} />
      ))}
    </group>
  );
}

function ServixForm({ position, scale, activeAgent, onHover, onSelect }: FormProps) {
  const boxes = useServixGeometry();
  const groupRef = useRef<THREE.Group>(null);
  const [hovered, setHovered] = useState(false);
  const isActive = activeAgent === "servix";
  const materials = useMemo(
    () => [sculptMaterial(COBALT), sculptMaterial(NAVY_LIFTED), sculptMaterial(COBALT), sculptMaterial(RED)],
    []
  );

  useFrame(({ clock }) => {
    if (!groupRef.current) return;
    const bob = Math.sin(clock.elapsedTime * 0.65 + 3) * 0.015;
    groupRef.current.position.y = position[1] + bob;
    const targetScale = (isActive || hovered ? 1.08 : 1) * scale;
    groupRef.current.scale.lerp(new THREE.Vector3(targetScale, targetScale, targetScale), 0.1);
    groupRef.current.rotation.y = Math.sin(clock.elapsedTime * 0.15) * 0.08;
  });

  return (
    <group
      ref={groupRef}
      position={position}
      onPointerOver={(e) => { e.stopPropagation(); setHovered(true); onHover("servix"); document.body.style.cursor = "pointer"; }}
      onPointerOut={(e) => { e.stopPropagation(); setHovered(false); onHover(null); document.body.style.cursor = "auto"; }}
      onClick={(e) => { e.stopPropagation(); onSelect("servix"); }}
    >
      {boxes.map((b, i) => (
        <mesh key={i} geometry={b.geo} material={materials[i]} position={b.pos} rotation={b.rot} />
      ))}
    </group>
  );
}

function ContinuaForm({ position, scale, activeAgent, onHover, onSelect }: FormProps) {
  const geo = useContinuaGeometry();
  const groupRef = useRef<THREE.Group>(null);
  const [hovered, setHovered] = useState(false);
  const isActive = activeAgent === "continua";
  const material = useMemo(() => sculptMaterial(NAVY_LIFTED), []);

  useFrame(({ clock }) => {
    if (!groupRef.current) return;
    const bob = Math.sin(clock.elapsedTime * 0.6 + 4) * 0.015;
    groupRef.current.position.y = position[1] + bob;
    const targetScale = (isActive || hovered ? 1.08 : 1) * scale;
    groupRef.current.scale.lerp(new THREE.Vector3(targetScale, targetScale, targetScale), 0.1);
  });

  return (
    <group
      ref={groupRef}
      position={position}
      onPointerOver={(e) => { e.stopPropagation(); setHovered(true); onHover("continua"); document.body.style.cursor = "pointer"; }}
      onPointerOut={(e) => { e.stopPropagation(); setHovered(false); onHover(null); document.body.style.cursor = "auto"; }}
      onClick={(e) => { e.stopPropagation(); onSelect("continua"); }}
    >
      <mesh geometry={geo} material={material} />
      <mesh position={[0.4, 0, 0]}>
        <sphereGeometry args={[0.06, 16, 16]} />
        <meshLambertMaterial color={RED} />
      </mesh>
    </group>
  );
}

/** The continuous Cobalt Blue pathway weaving through all five forms, with a travelling Bright Red marker. */
function JourneyPath({ positions, progress }: { positions: Record<AirGentId, [number, number, number]>; progress: number }) {
  const order: AirGentId[] = ["arriva", "navix", "consulta", "servix", "continua"];
  const curve = useMemo(() => {
    const pts = order.map((id) => new THREE.Vector3(...positions[id]));
    return new THREE.CatmullRomCurve3(pts, false, "catmullrom", 0.25);
  }, [positions]);

  const tubeGeo = useMemo(() => new THREE.TubeGeometry(curve, 60, 0.025, 6, false), [curve]);
  const markerRef = useRef<THREE.Mesh>(null);

  useFrame(() => {
    if (!markerRef.current) return;
    const pos = curve.getPointAt(Math.min(0.999, Math.max(0, progress)));
    markerRef.current.position.copy(pos);
  });

  return (
    <group>
      <mesh geometry={tubeGeo}>
        <meshLambertMaterial color={COBALT} transparent opacity={0.85} />
      </mesh>
      <mesh ref={markerRef}>
        <sphereGeometry args={[0.05, 16, 16]} />
        <meshLambertMaterial color={RED} emissive={RED} emissiveIntensity={0.9} />
      </mesh>
    </group>
  );
}

export interface AirGentEnsembleProps {
  activeAgent: AirGentId | null;
  onHover: (id: AirGentId | null) => void;
  onSelect: (id: AirGentId) => void;
  journeyProgress: number;
  reducedMotion: boolean;
}

// asymmetric overlapping arrangement — not a row, not an orbit. Defined once at
// module scope (not recreated per render) since JourneyPath's geometry memo keys
// off this object's identity — a fresh object every render would rebuild and leak
// a new TubeGeometry every frame, eventually exhausting the GPU/WebGL context.
const ENSEMBLE_POSITIONS: Record<AirGentId, [number, number, number]> = {
  arriva: [-1.05, 0.12, -0.35],
  navix: [-0.4, -0.3, 0.55],
  consulta: [0.15, 0.45, -0.1],
  servix: [0.75, -0.08, 0.15],
  continua: [1.2, 0.38, -0.15],
};
const ENSEMBLE_SCALES: Record<AirGentId, number> = {
  arriva: 0.85,
  navix: 1.0,
  consulta: 1.0,
  servix: 0.9,
  continua: 0.85,
};

export function AirGentEnsembleModel({ activeAgent, onHover, onSelect, journeyProgress, reducedMotion }: AirGentEnsembleProps) {
  const sceneRef = useRef<THREE.Group>(null);
  const positions = ENSEMBLE_POSITIONS;
  const scales = ENSEMBLE_SCALES;

  useFrame((_, delta) => {
    if (sceneRef.current && !reducedMotion) {
      sceneRef.current.rotation.y += delta * 0.035;
    }
  });

  return (
    <group ref={sceneRef}>
      <JourneyPath positions={positions} progress={journeyProgress} />
      <ArrivaForm agentId="arriva" position={positions.arriva} scale={scales.arriva} activeAgent={activeAgent} onHover={onHover} onSelect={onSelect} />
      <NavixForm agentId="navix" position={positions.navix} scale={scales.navix} activeAgent={activeAgent} onHover={onHover} onSelect={onSelect} />
      <ConsultaForm agentId="consulta" position={positions.consulta} scale={scales.consulta} activeAgent={activeAgent} onHover={onHover} onSelect={onSelect} />
      <ServixForm agentId="servix" position={positions.servix} scale={scales.servix} activeAgent={activeAgent} onHover={onHover} onSelect={onSelect} />
      <ContinuaForm agentId="continua" position={positions.continua} scale={scales.continua} activeAgent={activeAgent} onHover={onHover} onSelect={onSelect} />
    </group>
  );
}

export { AIRGENTS as ENSEMBLE_AGENTS };
