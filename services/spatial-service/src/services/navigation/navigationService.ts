import type { RouteRequest } from "../../models/schemas.js";
import { notFound } from "../../utils/errors.js";
import { sha256 } from "../../utils/util.js";
import type { Deps } from "../deps.js";
import type { SpatialService } from "../spatial/spatialService.js";
import { alternativePaths, describePath, shortestPath, type PathResult, type RouteGraph } from "./engine.js";

export type RouteStatus = "AVAILABLE" | "NO_ROUTE" | "RESTRICTED" | "NOT_PUBLISHED";

export class NavigationService {
  constructor(private d: Deps, private spatial: SpatialService) {}

  /**
   * Deterministic routing over the *published* map version only. Drafts are never routed.
   * No model is involved. If a route is not possible the answer says so; nothing is invented.
   */
  async route(req: RouteRequest) {
    const v = await this.spatial.getPublished(req.hospitalId, req.buildingId, req.version);
    if (!v) {
      this.d.events.publish("spatial.route.blocked", req.hospitalId, { buildingId: req.buildingId }, { reason: "NOT_PUBLISHED" });
      return { status: "NOT_PUBLISHED" as RouteStatus, reason: "No published map exists for this building." };
    }
    const g: RouteGraph = v;
    const resolve = (nodeId?: string, destId?: string, what = "Waypoint") => {
      if (nodeId) {
        const n = g.nodes.find((x) => x.id === nodeId);
        if (!n) throw notFound(`${what} ${nodeId}`);
        return n;
      }
      if (destId) {
        const dd = g.destinations.find((x) => x.id === destId);
        const n = dd && g.nodes.find((x) => x.id === dd.nodeId);
        if (!dd || !n) throw notFound(`Destination ${destId}`);
        return n;
      }
      throw notFound(`${what} (provide a node id or destination id)`);
    };
    const src = resolve(req.sourceNodeId, req.sourceDestinationId, "Source");
    const dst = resolve(req.destinationNodeId, req.destinationId, "Destination");
    const base = { hospitalId: req.hospitalId, buildingId: req.buildingId, mapVersion: v.version, mapId: v.mapId, journeyRef: req.journeyRef ?? null, verification: { validated: v.validation.valid, validatedAt: v.validation.checkedAt, warnings: v.validation.warnings, unverifiedWaypoints: g.nodes.filter((n) => !n.verified).length } };

    if (dst.restricted || src.restricted) {
      this.d.events.publish("spatial.route.blocked", req.hospitalId, { buildingId: req.buildingId }, { reason: "RESTRICTED", destinationNodeId: dst.id });
      return { ...base, status: "RESTRICTED" as RouteStatus, reason: "The destination is in a restricted area and cannot be offered as a patient route.", nodes: [], directions: [], floorTransitions: [], restrictions: [{ nodeId: dst.id, type: "RESTRICTED_DESTINATION" }], distanceMetres: null };
    }
    if (src.id === dst.id) {
      const p: PathResult = { nodeIds: [src.id], arcs: [], cost: 0 };
      return { ...base, ...this.shape(g, p), status: "AVAILABLE" as RouteStatus, alternatives: [], distanceMetres: 0, reason: "Already at the destination." };
    }
    const best = shortestPath(g, src.id, dst.id, req);
    if (!best) {
      this.d.events.publish("spatial.route.blocked", req.hospitalId, { buildingId: req.buildingId }, { reason: "NO_ROUTE", sourceNodeId: src.id, destinationNodeId: dst.id });
      const reason = req.blockedNodeIds.length || req.blockedEdgeIds.length ? "Every path is blocked by the closures supplied." : req.accessibility.wheelchairAccessible ? "No wheelchair-accessible route exists in the published map." : req.accessibility.avoidStairs ? "No route without stairs exists in the published map." : "No route exists between these points in the published map.";
      return { ...base, status: "NO_ROUTE" as RouteStatus, reason, nodes: [], directions: [], floorTransitions: [], restrictions: [], distanceMetres: null, recalculationHint: "Ask the hospital to review the map or choose a different destination." };
    }
    const alts = req.alternatives > 0 ? alternativePaths(g, src.id, dst.id, req, best, req.alternatives) : [];
    return {
      ...base,
      ...this.shape(g, best),
      status: "AVAILABLE" as RouteStatus,
      alternatives: alts.map((a) => this.shape(g, a)),
    };
  }

  private shape(g: RouteGraph, p: PathResult) {
    const d = describePath(g, p, this.d.cfg.walkingSpeedMps);
    const nodeMap = new Map(g.nodes.map((n) => [n.id, n]));
    const floorMap = new Map(g.floors.map((f) => [f.id, f]));
    return {
      routeId: `RT-${sha256(p.nodeIds.join(">")).slice(0, 10).toUpperCase()}`,
      nodes: p.nodeIds.map((id) => {
        const n = nodeMap.get(id)!;
        return { id: n.id, label: n.label, type: n.type, floorId: n.floorId, floorName: floorMap.get(n.floorId)?.name ?? null, position: n.positionKnown ? n.position : null, verified: n.verified };
      }),
      edges: p.arcs.map((a) => ({ id: a.edge.id, from: a.from, to: a.to, traversal: a.edge.traversal, distanceM: a.edge.distanceM, accessible: a.edge.accessible })),
      directions: d.directions,
      floorTransitions: d.floorTransitions,
      restrictions: [] as Array<Record<string, unknown>>,
      distanceMetres: d.distanceMetres,
      knownWalkingDistanceMetres: d.knownWalkingDistanceMetres,
      estimatedWalkingSeconds: d.estimatedWalkingSeconds,
      estimateBasis: d.estimatedWalkingSeconds === null ? null : `walking distance at ${this.d.cfg.walkingSpeedMps} m/s; excludes lifts, stairs and waiting`,
    };
  }
}
