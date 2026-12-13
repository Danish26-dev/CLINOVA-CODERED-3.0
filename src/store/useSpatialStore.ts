import { create } from "zustand";
import { loadJSON, saveJSON } from "../services/persistence";
import type { Building, SpatialNode, SpatialRoute, SpatialReadiness, SpatialZoneType } from "../models";
import { DEMO_BUILDING, DEMO_SPATIAL_NODES, DEMO_SPATIAL_ROUTES } from "../data/demo/seed";

const BUILDINGS_KEY = "spatial-buildings";
const NODES_KEY = "spatial-nodes";
const ROUTES_KEY = "spatial-routes";
const PUBLISHED_KEY = "spatial-published-version";

interface SpatialState {
  buildings: Building[];
  nodes: SpatialNode[];
  routes: SpatialRoute[];
  publishedVersion: number;
  activeFloorId: string | null;

  setActiveFloor: (floorId: string) => void;
  addBuilding: (name: string) => Building;
  renameBuilding: (buildingId: string, name: string) => void;
  addFloor: (buildingId: string, name: string, level: number) => void;
  renameFloor: (floorId: string, name: string) => void;
  setFloorPlanImage: (floorId: string, dataUrl: string) => void;

  addNode: (floorId: string, x: number, y: number, label: string, type: SpatialZoneType) => SpatialNode;
  moveNode: (nodeId: string, x: number, y: number) => void;
  renameNode: (nodeId: string, label: string) => void;
  retypeNode: (nodeId: string, type: SpatialZoneType) => void;
  assignAgent: (nodeId: string, agentId: string | undefined) => void;
  deleteNode: (nodeId: string) => void;

  addRoute: (floorId: string, fromNodeId: string, toNodeId: string, crossFloor?: boolean) => void;
  deleteRoute: (routeId: string) => void;

  computeReadiness: () => SpatialReadiness;
  publishMap: () => void;
}

function id() {
  return `sp-${Math.random().toString(36).slice(2, 10)}`;
}

export const useSpatialStore = create<SpatialState>((set, get) => ({
  buildings: loadJSON(BUILDINGS_KEY, [DEMO_BUILDING]),
  nodes: loadJSON(NODES_KEY, DEMO_SPATIAL_NODES),
  routes: loadJSON(ROUTES_KEY, DEMO_SPATIAL_ROUTES),
  publishedVersion: loadJSON(PUBLISHED_KEY, 1),
  activeFloorId: DEMO_BUILDING.floors[0]?.id ?? null,

  setActiveFloor: (floorId) => set({ activeFloorId: floorId }),

  addBuilding: (name) => {
    const building: Building = { id: id(), hospitalId: "CLN-HOSP-0001", name, floors: [] };
    const buildings = [...get().buildings, building];
    saveJSON(BUILDINGS_KEY, buildings);
    set({ buildings });
    return building;
  },

  renameBuilding: (buildingId, name) => {
    const buildings = get().buildings.map((b) => (b.id === buildingId ? { ...b, name } : b));
    saveJSON(BUILDINGS_KEY, buildings);
    set({ buildings });
  },

  addFloor: (buildingId, name, level) => {
    const floorId = id();
    const buildings = get().buildings.map((b) =>
      b.id === buildingId ? { ...b, floors: [...b.floors, { id: floorId, buildingId, name, level }] } : b
    );
    saveJSON(BUILDINGS_KEY, buildings);
    set({ buildings, activeFloorId: floorId });
  },

  renameFloor: (floorId, name) => {
    const buildings = get().buildings.map((b) => ({
      ...b,
      floors: b.floors.map((f) => (f.id === floorId ? { ...f, name } : f)),
    }));
    saveJSON(BUILDINGS_KEY, buildings);
    set({ buildings });
  },

  setFloorPlanImage: (floorId, dataUrl) => {
    const buildings = get().buildings.map((b) => ({
      ...b,
      floors: b.floors.map((f) => (f.id === floorId ? { ...f, floorPlanImage: dataUrl } : f)),
    }));
    saveJSON(BUILDINGS_KEY, buildings);
    set({ buildings });
  },

  addNode: (floorId, x, y, label, type) => {
    const node: SpatialNode = { id: id(), floorId, x, y, label, type };
    const nodes = [...get().nodes, node];
    saveJSON(NODES_KEY, nodes);
    set({ nodes });
    return node;
  },

  moveNode: (nodeId, x, y) => {
    const nodes = get().nodes.map((n) => (n.id === nodeId ? { ...n, x, y } : n));
    saveJSON(NODES_KEY, nodes);
    set({ nodes });
  },

  renameNode: (nodeId, label) => {
    const nodes = get().nodes.map((n) => (n.id === nodeId ? { ...n, label } : n));
    saveJSON(NODES_KEY, nodes);
    set({ nodes });
  },

  retypeNode: (nodeId, type) => {
    const nodes = get().nodes.map((n) => (n.id === nodeId ? { ...n, type } : n));
    saveJSON(NODES_KEY, nodes);
    set({ nodes });
  },

  assignAgent: (nodeId, agentId) => {
    const nodes = get().nodes.map((n) => (n.id === nodeId ? { ...n, assignedAgentId: agentId } : n));
    saveJSON(NODES_KEY, nodes);
    set({ nodes });
  },

  deleteNode: (nodeId) => {
    const nodes = get().nodes.filter((n) => n.id !== nodeId);
    const routes = get().routes.filter((r) => r.fromNodeId !== nodeId && r.toNodeId !== nodeId);
    saveJSON(NODES_KEY, nodes);
    saveJSON(ROUTES_KEY, routes);
    set({ nodes, routes });
  },

  addRoute: (floorId, fromNodeId, toNodeId, crossFloor) => {
    if (fromNodeId === toNodeId) return;
    const exists = get().routes.some(
      (r) => (r.fromNodeId === fromNodeId && r.toNodeId === toNodeId) || (r.fromNodeId === toNodeId && r.toNodeId === fromNodeId)
    );
    if (exists) return;
    const route: SpatialRoute = { id: id(), floorId, fromNodeId, toNodeId, crossFloor };
    const routes = [...get().routes, route];
    saveJSON(ROUTES_KEY, routes);
    set({ routes });
  },

  deleteRoute: (routeId) => {
    const routes = get().routes.filter((r) => r.id !== routeId);
    saveJSON(ROUTES_KEY, routes);
    set({ routes });
  },

  computeReadiness: () => {
    const { nodes, routes } = get();
    const requiredTypes: SpatialZoneType[] = ["entrance", "reception"];
    const checks: SpatialReadiness["checks"] = [];

    requiredTypes.forEach((type) => {
      checks.push({ label: `Has a ${type.replace("-", " ")} node`, passed: nodes.some((n) => n.type === type) });
    });

    const connectedNodeIds = new Set<string>();
    routes.forEach((r) => {
      connectedNodeIds.add(r.fromNodeId);
      connectedNodeIds.add(r.toNodeId);
    });
    const unreachable = nodes.filter((n) => !connectedNodeIds.has(n.id) && nodes.length > 1);
    checks.push({ label: "No unreachable destinations", passed: unreachable.length === 0 });

    checks.push({ label: "At least one route exists", passed: routes.length > 0 });

    const assignedCount = nodes.filter((n) => n.assignedAgentId).length;
    checks.push({ label: "At least one AirGent assignment", passed: assignedCount > 0 });

    const labeledNodes = nodes.every((n) => n.label.trim().length > 0);
    checks.push({ label: "All destinations have labels", passed: labeledNodes });

    const passedCount = checks.filter((c) => c.passed).length;
    const score = checks.length ? Math.round((passedCount / checks.length) * 100) : 0;

    return { score, checks };
  },

  publishMap: () => {
    const next = get().publishedVersion + 1;
    saveJSON(PUBLISHED_KEY, next);
    set({ publishedVersion: next });
  },
}));
