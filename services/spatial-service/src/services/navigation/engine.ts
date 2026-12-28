import type { Destination, Floor, GraphEdge, GraphNode, RouteRequest } from "../../models/schemas.js";
import { bearing, round, turnDelta } from "../../utils/geometry.js";

export interface RouteGraph {
  floors: Floor[];
  nodes: GraphNode[];
  edges: GraphEdge[];
  destinations: Destination[];
}

/** Routing weights for transitions whose real distance was not measured. Weights only rank paths; they are never reported as distance. */
const VERTICAL_WEIGHT = { ELEVATOR: 15, STAIRS: 10, RAMP: 12 } as const;

interface Arc { edge: GraphEdge; from: string; to: string }

export interface PathResult { nodeIds: string[]; arcs: Arc[]; cost: number }

function buildAdjacency(g: RouteGraph, req: Pick<RouteRequest, "accessibility" | "blockedNodeIds" | "blockedEdgeIds">, extraBannedEdge?: string) {
  const nodes = new Map(g.nodes.map((n) => [n.id, n]));
  const blockedN = new Set(req.blockedNodeIds);
  const blockedE = new Set(req.blockedEdgeIds);
  const adj = new Map<string, Arc[]>();
  const usable = (e: GraphEdge) => {
    if (blockedE.has(e.id) || e.id === extraBannedEdge) return false;
    if (e.restricted) return false;
    if (req.accessibility.avoidStairs && e.traversal === "STAIRS") return false;
    if (req.accessibility.wheelchairAccessible && (!e.accessible || e.traversal === "STAIRS")) return false;
    return true;
  };
  const add = (from: string, to: string, edge: GraphEdge) => {
    const a = nodes.get(from);
    const b = nodes.get(to);
    if (!a || !b || a.restricted || b.restricted || blockedN.has(from) || blockedN.has(to)) return;
    (adj.get(from) ?? adj.set(from, []).get(from)!).push({ edge, from, to });
  };
  for (const e of g.edges) {
    if (!usable(e)) continue;
    add(e.fromNodeId, e.toNodeId, e);
    if (e.bidirectional) add(e.toNodeId, e.fromNodeId, e);
  }
  return adj;
}

/** Binary min-heap ordered by cost, then node id, so ties are deterministic. */
class MinHeap {
  private a: Array<[number, string]> = [];
  get size() { return this.a.length; }
  private less(i: number, j: number) { const x = this.a[i], y = this.a[j]; return x[0] < y[0] || (x[0] === y[0] && x[1] < y[1]); }
  push(cost: number, id: string) {
    this.a.push([cost, id]);
    let i = this.a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(i, p)) break;
      [this.a[i], this.a[p]] = [this.a[p], this.a[i]];
      i = p;
    }
  }
  pop(): [number, string] {
    const top = this.a[0];
    const last = this.a.pop()!;
    if (this.a.length) {
      this.a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < this.a.length && this.less(l, m)) m = l;
        if (r < this.a.length && this.less(r, m)) m = r;
        if (m === i) break;
        [this.a[i], this.a[m]] = [this.a[m], this.a[i]];
        i = m;
      }
    }
    return top;
  }
}

const weight = (e: GraphEdge) => (e.distanceM ?? (e.traversal === "WALK" ? 1 : VERTICAL_WEIGHT[e.traversal]));

/** Dijkstra over the published graph. Deterministic: ties break on node id. */
export function shortestPath(
  g: RouteGraph,
  src: string,
  dst: string,
  req: Pick<RouteRequest, "accessibility" | "blockedNodeIds" | "blockedEdgeIds">,
  bannedEdge?: string,
): PathResult | null {
  const adj = buildAdjacency(g, req, bannedEdge);
  const dist = new Map<string, number>([[src, 0]]);
  const prev = new Map<string, Arc>();
  const done = new Set<string>();
  const heap = new MinHeap();
  heap.push(0, src);
  while (heap.size) {
    const [d, u] = heap.pop();
    if (done.has(u)) continue;
    done.add(u);
    if (u === dst) break;
    // Neighbours in id order so equal-cost choices never depend on the order edges were stored.
    const arcs = [...(adj.get(u) ?? [])].sort((a, b) => a.to.localeCompare(b.to) || a.edge.id.localeCompare(b.edge.id));
    for (const arc of arcs) {
      const nd = d + weight(arc.edge);
      if (nd < (dist.get(arc.to) ?? Infinity)) {
        dist.set(arc.to, nd);
        prev.set(arc.to, arc);
        heap.push(nd, arc.to);
      }
    }
  }
  if (!dist.has(dst)) return null;
  const arcs: Arc[] = [];
  const nodeIds = [dst];
  for (let cur = dst; cur !== src; ) {
    const a = prev.get(cur)!;
    arcs.unshift(a);
    nodeIds.unshift(a.from);
    cur = a.from;
  }
  return { nodeIds, arcs, cost: dist.get(dst)! };
}

/** Distinct alternatives by banning each edge of the best path in turn. Simple and deterministic; not a k-shortest-paths guarantee. */
export function alternativePaths(g: RouteGraph, src: string, dst: string, req: Pick<RouteRequest, "accessibility" | "blockedNodeIds" | "blockedEdgeIds">, best: PathResult, count: number): PathResult[] {
  const seen = new Set([best.arcs.map((a) => a.edge.id).join(",")]);
  const out: PathResult[] = [];
  for (const arc of best.arcs) {
    const p = shortestPath(g, src, dst, req, arc.edge.id);
    if (!p) continue;
    const key = p.arcs.map((a) => a.edge.id).join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out.sort((a, b) => a.cost - b.cost).slice(0, count);
}

const label = (n: GraphNode) => n.label || n.type.toLowerCase().replace(/_/g, " ");

export interface Direction {
  step: number;
  kind: "START" | "WALK" | "TURN" | "FLOOR_TRANSITION" | "ARRIVE";
  text: string;
  nodeId: string;
  floorId: string;
  distanceM: number | null;
}

export function describePath(g: RouteGraph, p: PathResult, walkingSpeedMps: number) {
  const nodes = new Map(g.nodes.map((n) => [n.id, n]));
  const floors = new Map(g.floors.map((f) => [f.id, f]));
  const first = nodes.get(p.nodeIds[0])!;
  const last = nodes.get(p.nodeIds[p.nodeIds.length - 1])!;
  const directions: Direction[] = [];
  const push = (kind: Direction["kind"], text: string, node: GraphNode, distanceM: number | null = null) =>
    directions.push({ step: directions.length + 1, kind, text, nodeId: node.id, floorId: node.floorId, distanceM });

  push("START", `Start at ${label(first)}${floors.get(first.floorId) ? ` (${floors.get(first.floorId)!.name})` : ""}.`, first);

  let heading: number | null = null;
  let runDistance = 0;
  let runKnown = true;
  let runStart: GraphNode = first;
  const flushRun = (end: GraphNode) => {
    if (runDistance > 0 || !runKnown) {
      push("WALK", runKnown ? `Walk about ${Math.round(runDistance)} m towards ${label(end)}.` : `Continue towards ${label(end)}.`, end, runKnown ? round(runDistance, 1) : null);
    }
    runDistance = 0;
    runKnown = true;
    runStart = end;
  };

  const transitions: Array<{ fromFloorId: string; toFloorId: string; traversal: string; viaNodeId: string; edgeId: string }> = [];
  for (let i = 0; i < p.arcs.length; i++) {
    const arc = p.arcs[i];
    const a = nodes.get(arc.from)!;
    const b = nodes.get(arc.to)!;
    if (arc.edge.traversal !== "WALK") {
      flushRun(a);
      const fl = floors.get(b.floorId);
      const word = arc.edge.traversal === "ELEVATOR" ? "Take the elevator" : arc.edge.traversal === "STAIRS" ? "Take the stairs" : "Take the ramp";
      push("FLOOR_TRANSITION", `${word} to ${fl?.name ?? "the next floor"}.`, b, arc.edge.distanceM);
      transitions.push({ fromFloorId: a.floorId, toFloorId: b.floorId, traversal: arc.edge.traversal, viaNodeId: a.id, edgeId: arc.edge.id });
      heading = null;
      runStart = b;
      continue;
    }
    const h = bearing(a.position, b.position);
    if (heading !== null) {
      const d = turnDelta(heading, h);
      if (Math.abs(d) >= 30) {
        flushRun(a);
        const side = d > 0 ? "right" : "left";
        const how = Math.abs(d) >= 135 ? "Turn around" : Math.abs(d) >= 60 ? `Turn ${side}` : `Bear ${side}`;
        push("TURN", `${how} at ${label(a)}.`, a);
      }
    }
    heading = h;
    if (arc.edge.distanceM === null) runKnown = false;
    else runDistance += arc.edge.distanceM;
  }
  flushRun(last);
  void runStart;
  push("ARRIVE", `You have arrived at ${label(last)}.`, last);

  const knownDistances = p.arcs.map((a) => a.edge.distanceM);
  const allKnown = knownDistances.every((d) => d !== null);
  const walkMetres = p.arcs.filter((a) => a.edge.traversal === "WALK").reduce((s, a) => s + (a.edge.distanceM ?? 0), 0);
  return {
    directions,
    floorTransitions: transitions,
    distanceMetres: allKnown ? round(knownDistances.reduce<number>((s, d) => s + (d ?? 0), 0), 1) : null,
    knownWalkingDistanceMetres: round(walkMetres, 1),
    /** Walking time only, from stored walking distance at the configured speed. Excludes lifts, stairs and waiting. It is an estimate, not a guarantee. */
    estimatedWalkingSeconds: walkMetres > 0 ? Math.round(walkMetres / walkingSpeedMps) : null,
  };
}
