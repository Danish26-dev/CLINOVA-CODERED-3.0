import type { Anchor, Destination, Floor, GraphEdge, GraphNode, ValidationIssue, ValidationReport } from "../../models/schemas.js";

export interface GraphSnapshot {
  hospitalId: string;
  buildingId: string;
  floors: Floor[];
  nodes: GraphNode[];
  edges: GraphEdge[];
  destinations: Destination[];
  anchors: Anchor[];
}

const START_TYPES = new Set(["ENTRANCE", "RECEPTION"]);
const VERTICAL_NODE: Record<string, string[]> = { ELEVATOR: ["ELEVATOR"], STAIRS: ["STAIRS"], RAMP: ["RAMP"] };

/** Deterministic structural validation. No heuristics, no model calls. */
export function validateGraph(g: GraphSnapshot): ValidationReport {
  const issues: ValidationIssue[] = [];
  const err = (code: string, message: string, extra: Partial<ValidationIssue> = {}) => issues.push({ severity: "ERROR", code, message, ...extra });
  const warn = (code: string, message: string, extra: Partial<ValidationIssue> = {}) => issues.push({ severity: "WARNING", code, message, ...extra });

  const floors = new Map(g.floors.map((f) => [f.id, f]));
  const nodes = new Map(g.nodes.map((n) => [n.id, n]));
  const anchors = new Map(g.anchors.map((a) => [a.id, a]));

  if (g.nodes.length === 0) err("EMPTY_MAP", "The map has no waypoints.");

  for (const n of g.nodes) {
    if (n.hospitalId !== g.hospitalId || n.buildingId !== g.buildingId) err("WRONG_OWNER", `Waypoint ${n.label || n.id} belongs to a different hospital or building.`, { nodeId: n.id });
    const f = floors.get(n.floorId);
    if (!f) err("INVALID_FLOOR", `Waypoint ${n.label || n.id} references unknown floor ${n.floorId}.`, { nodeId: n.id });
    else if (f.buildingId !== g.buildingId) err("INVALID_BUILDING", `Waypoint ${n.label || n.id} references a floor in another building.`, { nodeId: n.id });
    if (n.coordinateFrame !== "FLOOR") err("INCONSISTENT_COORDINATES", `Waypoint ${n.label || n.id} uses the ${n.coordinateFrame} coordinate frame. Convert it to floor-relative metres by registering an anchor before submitting.`, { nodeId: n.id });
    if (n.anchorId) {
      const a = anchors.get(n.anchorId);
      if (!a) err("INVALID_ANCHOR", `Waypoint ${n.label || n.id} references missing anchor ${n.anchorId}.`, { nodeId: n.id });
      else {
        if (a.status !== "ACTIVE") err("INVALID_ANCHOR", `Anchor ${a.label} is ${a.status}.`, { nodeId: n.id });
        if (a.floorId !== n.floorId) err("INVALID_ANCHOR", `Anchor ${a.label} is on a different floor than waypoint ${n.label || n.id}.`, { nodeId: n.id });
        if (!a.persistent) warn("NON_PERSISTENT_ANCHOR", `Anchor ${a.label} (${a.type}) does not persist between sessions. Add a QR anchor so the route can be re-established.`, { nodeId: n.id });
      }
    }
  }

  const seenPairs = new Set<string>();
  for (const e of g.edges) {
    const a = nodes.get(e.fromNodeId);
    const b = nodes.get(e.toNodeId);
    if (!a || !b) {
      err("INVALID_EDGE", `Edge ${e.id} references a missing waypoint.`, { edgeId: e.id });
      continue;
    }
    if (a.id === b.id) err("INVALID_EDGE", `Edge ${e.id} connects a waypoint to itself.`, { edgeId: e.id });
    const key = [a.id, b.id].sort().join("|") + e.traversal;
    if (seenPairs.has(key)) warn("DUPLICATE_EDGE", `Duplicate edge between ${a.label || a.id} and ${b.label || b.id}.`, { edgeId: e.id });
    seenPairs.add(key);
    const crossFloor = a.floorId !== b.floorId;
    if (crossFloor && e.traversal === "WALK") err("INVALID_FLOOR_TRANSITION", `A walking edge cannot connect different floors (${a.label || a.id} to ${b.label || b.id}). Use an elevator, stairs or ramp.`, { edgeId: e.id });
    if (!crossFloor && e.traversal !== "WALK") err("INVALID_FLOOR_TRANSITION", `A ${e.traversal.toLowerCase()} transition must connect two different floors.`, { edgeId: e.id });
    if (e.traversal !== "WALK") {
      const ok = VERTICAL_NODE[e.traversal];
      if (!ok.includes(a.type) || !ok.includes(b.type)) err("MISSING_TRANSITION_NODE", `A ${e.traversal.toLowerCase()} transition must connect ${e.traversal.toLowerCase()} waypoints on both floors.`, { edgeId: e.id });
      if (e.traversal === "STAIRS" && e.accessible) err("INVALID_ACCESSIBILITY", "Stairs cannot be marked wheelchair accessible.", { edgeId: e.id });
      const fa = floors.get(a.floorId);
      const fb = floors.get(b.floorId);
      if (fa && fb && fa.level === fb.level) err("INVALID_FLOOR_TRANSITION", "A floor transition connects two floors with the same level.", { edgeId: e.id });
    }
  }

  // Reachability from the start nodes (entrances and receptions).
  const starts = g.nodes.filter((n) => START_TYPES.has(n.type));
  if (starts.length === 0) err("NO_START_NODE", "The map needs at least one ENTRANCE or RECEPTION waypoint as a route starting point.");

  const adj = (avoidRestricted: boolean) => {
    const m = new Map<string, string[]>();
    for (const e of g.edges) {
      const a = nodes.get(e.fromNodeId);
      const b = nodes.get(e.toNodeId);
      if (!a || !b) continue;
      if (avoidRestricted && (e.restricted || a.restricted || b.restricted)) continue;
      (m.get(a.id) ?? m.set(a.id, []).get(a.id)!).push(b.id);
      if (e.bidirectional) (m.get(b.id) ?? m.set(b.id, []).get(b.id)!).push(a.id);
    }
    return m;
  };
  const reach = (adjacency: Map<string, string[]>) => {
    const seen = new Set<string>(starts.map((s) => s.id));
    const q = [...seen];
    while (q.length) {
      const cur = q.pop()!;
      for (const nx of adjacency.get(cur) ?? []) if (!seen.has(nx)) (seen.add(nx), q.push(nx));
    }
    return seen;
  };
  const anyReach = reach(adj(false));
  const freeReach = reach(adj(true));

  if (g.destinations.length === 0) err("NO_DESTINATIONS", "The map has no destinations.");
  const names = new Map<string, string>();
  for (const d of g.destinations) {
    const n = nodes.get(d.nodeId);
    if (!n) {
      err("INVALID_DESTINATION", `Destination ${d.name} references a missing waypoint.`, { destinationId: d.id });
      continue;
    }
    const lower = d.name.toLowerCase();
    if (names.has(lower)) warn("DUPLICATE_DESTINATION_NAME", `Two destinations are named "${d.name}".`, { destinationId: d.id });
    names.set(lower, d.id);
    if (starts.length > 0) {
      if (!anyReach.has(n.id)) err("DISCONNECTED_DESTINATION", `Destination ${d.name} cannot be reached from any entrance or reception.`, { destinationId: d.id, nodeId: n.id });
      else if (!freeReach.has(n.id) && !n.restricted) err("RESTRICTED_TRAVERSAL", `Destination ${d.name} can only be reached through a restricted area.`, { destinationId: d.id, nodeId: n.id });
    }
    if (n.type === "EXIT" && !n.verified) err("EGRESS_NOT_VERIFIED", `Exit ${d.name} must be verified by an authorised person before it can be published.`, { destinationId: d.id, nodeId: n.id });
    if (n.restricted) warn("RESTRICTED_DESTINATION", `Destination ${d.name} is in a restricted zone and will not be offered to patients.`, { destinationId: d.id });
  }
  for (const n of g.nodes) {
    if (n.type === "EXIT" && !n.verified && !g.destinations.some((d) => d.nodeId === n.id)) warn("EGRESS_NOT_VERIFIED", `Exit ${n.label || n.id} is not verified.`, { nodeId: n.id });
    if (starts.length > 0 && !anyReach.has(n.id)) warn("UNREACHABLE_WAYPOINT", `Waypoint ${n.label || n.id} cannot be reached from a start node.`, { nodeId: n.id });
  }

  const errors = issues.filter((i) => i.severity === "ERROR").length;
  return {
    valid: errors === 0,
    checkedAt: new Date().toISOString(),
    errors,
    warnings: issues.length - errors,
    issues,
    stats: { nodes: g.nodes.length, edges: g.edges.length, destinations: g.destinations.length, floors: g.floors.length, anchors: g.anchors.length },
  };
}
