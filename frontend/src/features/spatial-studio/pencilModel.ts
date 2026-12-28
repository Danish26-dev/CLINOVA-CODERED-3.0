// Pure authoring model for the AR Pencil: points, paths, undo/redo, coordinate conversion.
// No React, no browser APIs, so it can be unit tested.
import type { GraphPatch, NodeType } from "../../services/spatialApi";

export interface PNode { id: string; floorId: string; type: NodeType; label: string; x: number; y: number; restricted: boolean; anchorId?: string; verified: boolean }
export interface PEdge { id: string; from: string; to: string; accessible: boolean; restricted: boolean }
export interface PDest { id: string; nodeId: string; name: string; airgents: string[] }

export interface Doc { nodes: PNode[]; edges: PEdge[]; destinations: PDest[] }
export interface PencilState {
  doc: Doc;
  past: Doc[];
  future: Doc[];
  /** Last placed node while drawing a path. Null starts a new path. */
  cursor: string | null;
  selected: string | null;
}

export const emptyDoc = (): Doc => ({ nodes: [], edges: [], destinations: [] });
export const initialState = (doc: Doc = emptyDoc()): PencilState => ({ doc, past: [], future: [], cursor: null, selected: null });

let counter = 0;
export const uid = (p: string) => `${p}${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const commit = (s: PencilState, doc: Doc, extra: Partial<PencilState> = {}): PencilState => ({ ...s, ...extra, doc, past: [...s.past.slice(-99), s.doc], future: [] });

export type Action =
  | { t: "addPoint"; id?: string; floorId: string; x: number; y: number; type: NodeType; label?: string; connect: boolean; accessible: boolean; restricted: boolean; anchorId?: string }
  | { t: "endPath" }
  | { t: "select"; id: string | null }
  | { t: "move"; id: string; x: number; y: number }
  | { t: "label"; id: string; label: string }
  | { t: "setType"; id: string; type: NodeType }
  | { t: "toggleRestricted"; id: string }
  | { t: "setAnchor"; id: string; anchorId: string }
  | { t: "connect"; from: string; to: string; accessible: boolean; restricted: boolean }
  | { t: "addDestination"; nodeId: string; name: string; airgents: string[] }
  | { t: "delete"; id: string }
  | { t: "undo" }
  | { t: "redo" }
  | { t: "load"; doc: Doc };

export function reduce(s: PencilState, a: Action): PencilState {
  switch (a.t) {
    case "addPoint": {
      const id = a.id ?? uid("wp");
      const node: PNode = { id, floorId: a.floorId, type: a.type, label: a.label ?? "", x: a.x, y: a.y, restricted: a.restricted || a.type === "RESTRICTED", anchorId: a.anchorId, verified: false };
      const edges = [...s.doc.edges];
      if (a.connect && s.cursor && s.cursor !== id) edges.push({ id: uid("e"), from: s.cursor, to: id, accessible: a.accessible && a.type !== "STAIRS", restricted: a.restricted || node.restricted });
      return commit(s, { ...s.doc, nodes: [...s.doc.nodes, node], edges }, { cursor: a.connect ? id : null, selected: id });
    }
    case "endPath":
      return { ...s, cursor: null };
    case "select":
      return { ...s, selected: a.id, cursor: a.id ?? s.cursor };
    case "move":
      return commit(s, { ...s.doc, nodes: s.doc.nodes.map((n) => (n.id === a.id ? { ...n, x: a.x, y: a.y } : n)) });
    case "label":
      return commit(s, { ...s.doc, nodes: s.doc.nodes.map((n) => (n.id === a.id ? { ...n, label: a.label } : n)) });
    case "setType":
      return commit(s, { ...s.doc, nodes: s.doc.nodes.map((n) => (n.id === a.id ? { ...n, type: a.type, restricted: a.type === "RESTRICTED" ? true : n.restricted } : n)) });
    case "toggleRestricted":
      return commit(s, { ...s.doc, nodes: s.doc.nodes.map((n) => (n.id === a.id ? { ...n, restricted: !n.restricted } : n)) });
    case "setAnchor":
      return commit(s, { ...s.doc, nodes: s.doc.nodes.map((n) => (n.id === a.id ? { ...n, anchorId: a.anchorId } : n)) });
    case "connect": {
      if (a.from === a.to || s.doc.edges.some((e) => (e.from === a.from && e.to === a.to) || (e.from === a.to && e.to === a.from))) return s;
      return commit(s, { ...s.doc, edges: [...s.doc.edges, { id: uid("e"), from: a.from, to: a.to, accessible: a.accessible, restricted: a.restricted }] });
    }
    case "addDestination": {
      const others = s.doc.destinations.filter((d) => d.nodeId !== a.nodeId);
      return commit(s, { ...s.doc, destinations: [...others, { id: uid("d"), nodeId: a.nodeId, name: a.name, airgents: a.airgents }] });
    }
    case "delete": {
      const doc: Doc = {
        nodes: s.doc.nodes.filter((n) => n.id !== a.id),
        edges: s.doc.edges.filter((e) => e.from !== a.id && e.to !== a.id),
        destinations: s.doc.destinations.filter((d) => d.nodeId !== a.id),
      };
      if (doc.nodes.length === s.doc.nodes.length) {
        // Not a node: maybe an edge id.
        if (!s.doc.edges.some((e) => e.id === a.id)) return s;
        return commit(s, { ...s.doc, edges: s.doc.edges.filter((e) => e.id !== a.id) }, { selected: null });
      }
      return commit(s, doc, { selected: null, cursor: s.cursor === a.id ? null : s.cursor });
    }
    case "undo": {
      const prev = s.past[s.past.length - 1];
      if (!prev) return s;
      return { ...s, doc: prev, past: s.past.slice(0, -1), future: [s.doc, ...s.future], cursor: null, selected: null };
    }
    case "redo": {
      const next = s.future[0];
      if (!next) return s;
      return { ...s, doc: next, past: [...s.past, s.doc], future: s.future.slice(1), cursor: null, selected: null };
    }
    case "load":
      return initialState(a.doc);
  }
}

/** Converts the authoring document into the service's GraphPatch. Positions are floor-relative metres. */
export function toPatch(doc: Doc): GraphPatch {
  return {
    nodes: doc.nodes.map((n) => ({ id: n.id, floorId: n.floorId, type: n.type, label: n.label, position: { x: round(n.x), y: round(n.y) }, positionKnown: true, coordinateFrame: "FLOOR", anchorId: n.anchorId, restricted: n.restricted, verified: n.verified })),
    edges: doc.edges.map((e) => ({ id: e.id, fromNodeId: e.from, toNodeId: e.to, bidirectional: true, traversal: "WALK" as const, accessible: e.accessible, restricted: e.restricted })),
    destinations: doc.destinations.map((d) => ({ id: d.id, nodeId: d.nodeId, name: d.name, aliases: [], airgents: d.airgents })),
  };
}

export function fromPatch(p: GraphPatch): Doc {
  return {
    nodes: p.nodes.map((n) => ({ id: n.id, floorId: n.floorId, type: (n.type ?? "WAYPOINT") as NodeType, label: n.label ?? "", x: n.position.x, y: n.position.y, restricted: !!n.restricted, anchorId: n.anchorId, verified: !!n.verified })),
    edges: p.edges.map((e) => ({ id: e.id, from: e.fromNodeId, to: e.toNodeId, accessible: e.accessible ?? true, restricted: !!e.restricted })),
    destinations: p.destinations.map((d) => ({ id: d.id, nodeId: d.nodeId, name: d.name, airgents: d.airgents ?? [] })),
  };
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** Simple local preview check. The service's validation is authoritative. */
export function localIssues(doc: Doc): string[] {
  const out: string[] = [];
  if (doc.nodes.length === 0) return ["Nothing mapped yet."];
  const adj = new Map<string, string[]>();
  for (const e of doc.edges) {
    (adj.get(e.from) ?? adj.set(e.from, []).get(e.from)!).push(e.to);
    (adj.get(e.to) ?? adj.set(e.to, []).get(e.to)!).push(e.from);
  }
  const start = doc.nodes.find((n) => n.type === "ENTRANCE" || n.type === "RECEPTION") ?? doc.nodes[0];
  const seen = new Set([start.id]);
  const q = [start.id];
  while (q.length) for (const nx of adj.get(q.pop()!) ?? []) if (!seen.has(nx)) (seen.add(nx), q.push(nx));
  for (const d of doc.destinations) if (!seen.has(d.nodeId)) out.push(`"${d.name}" is not connected to the rest of the path.`);
  const orphan = doc.nodes.filter((n) => !seen.has(n.id) && !doc.destinations.some((d) => d.nodeId === n.id)).length;
  if (orphan) out.push(`${orphan} point(s) are not connected to the main path.`);
  if (doc.destinations.length === 0) out.push("Add at least one destination.");
  return out;
}

// ---------------- coordinate conversion ----------------
export interface ArReference {
  /** Floor-relative pose of the reference (QR anchor pose, or the chosen origin). */
  floorX: number;
  floorY: number;
  headingDeg: number;
  /** Viewer position and yaw in AR session coordinates at the moment the reference was set. */
  worldX: number;
  worldZ: number;
  /** Height of the floor in session coordinates when the reference was set (null if no floor hit yet). */
  worldY?: number | null;
  yawRad: number;
  /** How the reference was obtained. Only QR_ANCHOR ties the route to a physical place. */
  source: "QR_ANCHOR" | "MANUAL_ORIGIN";
}

/**
 * AR session coordinates (three.js: x right, y up, -z forward) to floor-relative metres.
 * The administrator stands at the reference and faces the reference heading when it is set.
 */
export function arToFloor(ref: ArReference, wx: number, wz: number): { x: number; y: number } {
  const dx = wx - ref.worldX;
  const dz = wz - ref.worldZ;
  const s = Math.sin(ref.yawRad);
  const c = Math.cos(ref.yawRad);
  const forward = -dx * s - dz * c;
  const right = dx * c - dz * s;
  const th = (ref.headingDeg * Math.PI) / 180;
  return {
    x: ref.floorX + right * Math.cos(th) + forward * Math.sin(th),
    y: ref.floorY - right * Math.sin(th) + forward * Math.cos(th),
  };
}

/** Inverse of arToFloor: where a floor-relative point sits in the current AR session, so saved paths can be redrawn after a re-scan. */
export function floorToAr(ref: ArReference, fx: number, fy: number): { x: number; z: number } {
  const th = (ref.headingDeg * Math.PI) / 180;
  const dx = fx - ref.floorX;
  const dy = fy - ref.floorY;
  const right = dx * Math.cos(th) - dy * Math.sin(th);
  const forward = dx * Math.sin(th) + dy * Math.cos(th);
  const s = Math.sin(ref.yawRad);
  const c = Math.cos(ref.yawRad);
  // Inverse of: forward = -dx*s - dz*c ; right = dx*c - dz*s
  return { x: ref.worldX + right * c - forward * s, z: ref.worldZ - right * s - forward * c };
}