import { useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { Text } from "@react-three/drei";
import { AIRGENTS } from "../../lib/content";
import type { AirGentId, SpatialNode, SpatialRoute, Building } from "../../models";

const NAVY = "#021861";
const COBALT = "#255DCE";
const RED = "#DE1110";
const SOFT_WHITE = "#F8F9FC";

/**
 * CLINOVA JOURNEY ATLAS — the signature 3D object.
 *
 * Replaces the earlier generic hospital-cutaway model entirely. This is an
 * architectural, layered, isometric spatial composition: raised planes per
 * floor, architectural corridor lines, operational station markers, and one
 * continuous patient-journey route rendered as a travelling red marker.
 *
 * Data source: this component is an ADAPTER over the real Spatial Studio
 * data model (Building / SpatialNode / SpatialRoute). When fed the demo
 * seed data it renders a clearly-labelled demonstration configuration. When
 * fed a hospital's actual published spatial map, it renders that hospital's
 * real layout — nothing here is hardcoded to "fake hospital" geometry.
 */

interface JourneyAtlasProps {
  building: Building;
  nodes: SpatialNode[];
  routes: SpatialRoute[];
  activeAgent: AirGentId | null;
  onHoverStation: (nodeId: string | null) => void;
  onSelectStation: (nodeId: string) => void;
  selectedStationId: string | null;
  journeyProgress: number; // 0-1, position of the travelling marker along the full route
}

const PLANE_W = 3.4;
const PLANE_D = 2.4;
const FLOOR_GAP = 0.85;

function FloorPlane({ y, label, dimmed }: { y: number; label: string; dimmed: boolean }) {
  return (
    <group position={[0, y, 0]}>
      <mesh receiveShadow>
        <boxGeometry args={[PLANE_W, 0.08, PLANE_D]} />
        <meshStandardMaterial color={dimmed ? "#C7CEE0" : SOFT_WHITE} roughness={0.9} metalness={0.02} />
      </mesh>
      <lineSegments>
        <edgesGeometry args={[new THREE.BoxGeometry(PLANE_W, 0.08, PLANE_D)]} />
        <lineBasicMaterial color={NAVY} transparent opacity={0.35} />
      </lineSegments>
      <Text position={[-PLANE_W / 2 + 0.1, 0.12, -PLANE_D / 2 + 0.05]} fontSize={0.1} color={NAVY} anchorX="left" anchorY="bottom" material-depthTest={false}>
        {label}
      </Text>
    </group>
  );
}

function StationMarker({
  node,
  position,
  color,
  onHover,
  onSelect,
  isSelected,
}: {
  node: SpatialNode;
  position: [number, number, number];
  color: string;
  onHover: (id: string | null) => void;
  onSelect: (id: string) => void;
  isSelected: boolean;
}) {
  const [hovered, setHovered] = useState(false);
  const ref = useRef<THREE.Mesh>(null);

  useFrame(({ clock }) => {
    if (!ref.current) return;
    const pulse = 1 + Math.sin(clock.elapsedTime * 2 + position[0]) * 0.05;
    ref.current.scale.setScalar((hovered || isSelected ? 1.3 : 1) * pulse);
  });

  return (
    <group position={position}>
      <mesh
        ref={ref}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHovered(true);
          onHover(node.id);
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={(e) => {
          e.stopPropagation();
          setHovered(false);
          onHover(null);
          document.body.style.cursor = "auto";
        }}
        onClick={(e) => {
          e.stopPropagation();
          onSelect(node.id);
        }}
      >
        <coneGeometry args={[0.07, 0.16, 4]} />
        <meshStandardMaterial color={color} roughness={0.35} metalness={0.3} />
      </mesh>
      {(hovered || isSelected) && (
        <Text position={[0, 0.24, 0]} fontSize={0.09} color={NAVY} anchorX="center" anchorY="bottom" material-depthTest={false}>
          {node.label}
        </Text>
      )}
    </group>
  );
}

function JourneyRoute({
  points,
  progress,
}: {
  points: THREE.Vector3[];
  progress: number;
}) {
  const curve = useMemo(
    () => (points.length >= 2 ? new THREE.CatmullRomCurve3(points, false, "catmullrom", 0.15) : null),
    [points]
  );
  const markerRef = useRef<THREE.Mesh>(null);

  // plain THREE.Line + BufferGeometry — avoids the meshline/instanced-arrays
  // dependency that Drei's <Line> pulls in, which some software WebGL
  // renderers (and a handful of low-end mobile GPUs) do not support.
  const lineGeometry = useMemo(() => {
    if (!curve) return null;
    const pts = curve.getPoints(80);
    return new THREE.BufferGeometry().setFromPoints(pts);
  }, [curve]);

  useFrame(() => {
    if (!curve || !markerRef.current) return;
    const pos = curve.getPointAt(Math.min(0.999, Math.max(0, progress)));
    markerRef.current.position.copy(pos);
  });

  if (!curve || !lineGeometry) return null;

  return (
    <group>
      <primitive object={new THREE.Line(lineGeometry, new THREE.LineBasicMaterial({ color: COBALT, linewidth: 2 }))} />
      <mesh ref={markerRef}>
        <sphereGeometry args={[0.055, 16, 16]} />
        <meshStandardMaterial color={RED} emissive={RED} emissiveIntensity={1.2} />
      </mesh>
    </group>
  );
}

export function JourneyAtlasModel({
  building,
  nodes,
  routes,
  activeAgent,
  onHoverStation,
  onSelectStation,
  selectedStationId,
  journeyProgress,
}: JourneyAtlasProps) {
  const groupRef = useRef<THREE.Group>(null);

  useFrame((_, delta) => {
    if (groupRef.current) groupRef.current.rotation.y += delta * 0.05;
  });

  const floors = building.floors;
  const floorY = (level: number) => level * FLOOR_GAP;

  // project each node's normalised (x,y) floor-plan coordinate into 3D space on its floor plane
  const nodePositions = useMemo(() => {
    const map = new Map<string, [number, number, number]>();
    nodes.forEach((n) => {
      const floor = floors.find((f) => f.id === n.floorId);
      if (!floor) return;
      const px = (n.x - 0.5) * PLANE_W;
      const pz = (n.y - 0.5) * PLANE_D;
      map.set(n.id, [px, floorY(floor.level) + 0.14, pz]);
    });
    return map;
  }, [nodes, floors]);

  const routePoints = useMemo(() => {
    // build one continuous path by following routes in order for the demo journey
    const ordered: THREE.Vector3[] = [];
    const visited = new Set<string>();
    let current: string | undefined = routes[0]?.fromNodeId;
    const adjacency = new Map<string, string[]>();
    routes.forEach((r) => {
      adjacency.set(r.fromNodeId, [...(adjacency.get(r.fromNodeId) ?? []), r.toNodeId]);
      adjacency.set(r.toNodeId, [...(adjacency.get(r.toNodeId) ?? []), r.fromNodeId]);
    });
    while (current && !visited.has(current) && ordered.length < nodes.length) {
      visited.add(current);
      const pos = nodePositions.get(current);
      if (pos) ordered.push(new THREE.Vector3(...pos));
      const neighbours: string[] = adjacency.get(current) ?? [];
      const next: string | undefined = neighbours.find((n) => !visited.has(n));
      current = next;
    }
    return ordered;
  }, [routes, nodePositions, nodes.length]);

  const agentNodeIds = useMemo(() => {
    const map = new Map<AirGentId, string[]>();
    nodes.forEach((n) => {
      if (n.assignedAgentId) {
        const id = n.assignedAgentId as AirGentId;
        map.set(id, [...(map.get(id) ?? []), n.id]);
      }
    });
    return map;
  }, [nodes]);

  return (
    <group ref={groupRef}>
      {floors.map((floor) => (
        <FloorPlane
          key={floor.id}
          y={floorY(floor.level)}
          label={floor.name}
          dimmed={!!activeAgent && !(agentNodeIds.get(activeAgent) ?? []).some((nodeId) => nodes.find((n) => n.id === nodeId)?.floorId === floor.id)}
        />
      ))}

      {/* vertical connector columns between floors, architectural line language */}
      {floors.length > 1 &&
        [-PLANE_W / 2 + 0.2, PLANE_W / 2 - 0.2].map((x, i) => (
          <mesh key={i} position={[x, (floorY(floors[floors.length - 1].level) + floorY(floors[0].level)) / 2, -PLANE_D / 2 + 0.2]}>
            <boxGeometry args={[0.03, floorY(floors[floors.length - 1].level) - floorY(floors[0].level) + 0.3, 0.03]} />
            <meshStandardMaterial color={COBALT} transparent opacity={0.35} />
          </mesh>
        ))}

      <JourneyRoute points={routePoints} progress={journeyProgress} />

      {nodes.map((node) => {
        const pos = nodePositions.get(node.id);
        if (!pos) return null;
        const agentDef = AIRGENTS.find((a) => a.id === node.assignedAgentId);
        const color = agentDef ? agentDef.color : COBALT;
        return (
          <StationMarker
            key={node.id}
            node={node}
            position={pos}
            color={color}
            onHover={onHoverStation}
            onSelect={onSelectStation}
            isSelected={selectedStationId === node.id}
          />
        );
      })}
    </group>
  );
}
