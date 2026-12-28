import type { Destination, GraphNode, MapVersion, RouteRequest } from "../../models/schemas.js";
import { notFound } from "../../utils/errors.js";
import { sha256 } from "../../utils/util.js";
import type { Deps } from "../deps.js";
import type { SpatialService } from "../spatial/spatialService.js";
import { alternativePaths, describePath, shortestPath, type PathResult, type RouteGraph } from "./engine.js";

export type RouteStatus = "AVAILABLE" | "NO_ROUTE" | "RESTRICTED" | "NOT_PUBLISHED" | "AMBIGUOUS" | "NOT_FOUND" | "BUILDING_REQUIRED";

interface Candidate { destinationId: string; name: string; floorName: string | null; buildingId: string }

/** Matches a spoken or typed place name against destination names and aliases. Exact beats partial. */
export function matchDestinations(v: Pick<MapVersion, "destinations" | "nodes" | "floors">, query: string): Destination[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const names = (d: Destination) => [d.name, ...d.aliases].map((x) => x.toLowerCase());
  const usable = v.destinations.filter((d) => !v.nodes.find((n) => n.id === d.nodeId)?.restricted);
  const exact = usable.filter((d) => names(d).includes(q));
  if (exact.length) return exact;
  return usable.filter((d) => names(d).some((n) => n.includes(q) || (n.length >= 4 && q.includes(n))));
}

export class NavigationService {
  constructor(private d: Deps, private spatial: SpatialService) {}

  private async blocked(hospitalId: string, buildingId: string | undefined, reason: string, extra: Record<string, unknown> = {}) {
    await this.d.events.publish("spatial.route.blocked", hospitalId, { buildingId }, { reason, ...extra });
  }

  /**
   * Deterministic routing over the *published* map version only. Drafts are never routed.
   * No model is involved. If a route is not possible the answer says so; nothing is invented.
   */
  async route(req: RouteRequest) {
    // ---- resolve which building (and therefore which published map) this request is about ----
    let buildingId = req.buildingId;
    let anchorNodeId: string | undefined;
    let anchorIdForLookup: string | undefined;
    if (req.sourceAnchorCode) {
      const a = await this.spatial.anchors.resolveQr(req.sourceAnchorCode);
      if (a.hospitalId !== req.hospitalId) throw notFound("Anchor");
      if (a.status !== "ACTIVE") return { status: "NOT_FOUND" as RouteStatus, reason: "That QR marker has been revoked. Ask staff for the nearest current marker.", hospitalId: req.hospitalId };
      if (buildingId && buildingId !== a.buildingId) return { status: "NOT_FOUND" as RouteStatus, reason: "That QR marker is in a different building.", hospitalId: req.hospitalId, buildingId };
      buildingId = a.buildingId;
      anchorNodeId = a.nodeId;
      anchorIdForLookup = a.id;
    }
    const published: Array<{ buildingId: string; version: MapVersion }> = [];
    if (!buildingId) {
      for (const b of await this.spatial.listBuildings(req.hospitalId)) {
        const v = await this.spatial.getPublished(req.hospitalId, b.id, req.version);
        if (v) published.push({ buildingId: b.id, version: v });
      }
      const holds = (v: MapVersion) =>
        (!req.sourceNodeId || v.nodes.some((n) => n.id === req.sourceNodeId)) &&
        (!req.destinationNodeId || v.nodes.some((n) => n.id === req.destinationNodeId)) &&
        (!req.destinationId || v.destinations.some((x) => x.id === req.destinationId)) &&
        (!req.sourceDestinationId || v.destinations.some((x) => x.id === req.sourceDestinationId)) &&
        (!req.destinationName || matchDestinations(v, req.destinationName).length > 0) &&
        (!req.sourceName || matchDestinations(v, req.sourceName).length > 0);
      const fits = published.filter((p) => holds(p.version));
      if (published.length === 0) return { status: "NOT_PUBLISHED" as RouteStatus, reason: "No published map exists for this hospital.", hospitalId: req.hospitalId };
      const unmatchedName = [req.destinationName, req.sourceName].find((n) => n && !published.some((p) => matchDestinations(p.version, n).length > 0));
      if (fits.length === 0 && unmatchedName) {
        const nm = unmatchedName;
        return { status: "NOT_FOUND" as RouteStatus, reason: `No destination matches "${nm}" in any published building. Check the spelling or ask the patient which department they mean.`, hospitalId: req.hospitalId };
      }
      if (fits.length === 1) buildingId = fits[0].buildingId;
      else return { status: "BUILDING_REQUIRED" as RouteStatus, reason: fits.length === 0 ? "None of the published buildings contains that start and destination." : "More than one building matches. Send buildingId.", hospitalId: req.hospitalId, buildings: (fits.length ? fits : published).map((p) => p.buildingId) };
    }

    const v = published.find((p) => p.buildingId === buildingId)?.version ?? (await this.spatial.getPublished(req.hospitalId, buildingId, req.version));
    if (!v) {
      await this.blocked(req.hospitalId, buildingId, "NOT_PUBLISHED");
      return { status: "NOT_PUBLISHED" as RouteStatus, reason: "No published map exists for this building.", hospitalId: req.hospitalId, buildingId };
    }
    const g: RouteGraph = v;
    const base = { hospitalId: req.hospitalId, buildingId, mapVersion: v.version, mapId: v.mapId, journeyRef: req.journeyRef ?? null, verification: { validated: v.validation.valid, validatedAt: v.validation.checkedAt, warnings: v.validation.warnings, unverifiedWaypoints: g.nodes.filter((n) => !n.verified).length } };

    if (anchorIdForLookup) {
      // The marker may be attached through the waypoint (node.anchorId) rather than anchor.nodeId.
      const attached = g.nodes.find((n) => n.id === anchorNodeId) ?? g.nodes.find((n) => n.anchorId === anchorIdForLookup);
      if (!attached) return { ...base, status: "NOT_FOUND" as RouteStatus, reason: "That QR marker is not part of the published map yet.", nodes: [], directions: [], floorTransitions: [], restrictions: [], distanceMetres: null };
      anchorNodeId = attached.id;
    }

    // ---- resolve the two ends ----
    const byId = (nodeId: string, what: string): GraphNode => {
      const n = g.nodes.find((x) => x.id === nodeId);
      if (!n) throw notFound(`${what} ${nodeId}`);
      return n;
    };
    const byDest = (destId: string, what: string): GraphNode => {
      const dd = g.destinations.find((x) => x.id === destId);
      const n = dd && g.nodes.find((x) => x.id === dd.nodeId);
      if (!dd || !n) throw notFound(`${what} ${destId}`);
      return n;
    };
    const byName = (name: string): GraphNode | { ambiguous: Candidate[] } | null => {
      const hits = matchDestinations(v, name);
      if (hits.length === 0) return null;
      if (hits.length > 1) {
        return { ambiguous: hits.map((h) => ({ destinationId: h.id, name: h.name, buildingId: buildingId!, floorName: g.floors.find((f) => f.id === g.nodes.find((n) => n.id === h.nodeId)?.floorId)?.name ?? null })) };
      }
      return g.nodes.find((n) => n.id === hits[0].nodeId)!;
    };
    const resolveEnd = (nodeId: string | undefined, destId: string | undefined, name: string | undefined, what: "Source" | "Destination", preset?: string) => {
      if (preset) return byId(preset, what);
      if (nodeId) return byId(nodeId, what);
      if (destId) return byDest(destId, what);
      if (name) return byName(name);
      throw notFound(`${what} (send a node id, destination id or name)`);
    };
    const asked = (what: string, name?: string) => `No destination matches "${name}". Check the spelling or ask the patient which department they mean.`.replace("destination", what.toLowerCase());
    const srcRes = resolveEnd(req.sourceNodeId, req.sourceDestinationId, req.sourceName, "Source", anchorNodeId);
    const dstRes = resolveEnd(req.destinationNodeId, req.destinationId, req.destinationName, "Destination");
    for (const [res, label, name] of [[srcRes, "Source", req.sourceName], [dstRes, "Destination", req.destinationName]] as const) {
      if (res === null) return { ...base, status: "NOT_FOUND" as RouteStatus, reason: asked(label, name), nodes: [], directions: [], floorTransitions: [], restrictions: [], distanceMetres: null };
      if ("ambiguous" in res) return { ...base, status: "AMBIGUOUS" as RouteStatus, reason: `More than one ${label.toLowerCase()} matches "${name}". Ask which one.`, candidates: res.ambiguous, nodes: [], directions: [], floorTransitions: [], restrictions: [], distanceMetres: null };
    }
    const src = srcRes as GraphNode;
    const dst = dstRes as GraphNode;

    if (dst.restricted || src.restricted) {
      await this.blocked(req.hospitalId, buildingId, "RESTRICTED", { destinationNodeId: dst.id });
      return { ...base, status: "RESTRICTED" as RouteStatus, reason: "The destination is in a restricted area and cannot be offered as a patient route.", nodes: [], directions: [], floorTransitions: [], restrictions: [{ nodeId: dst.restricted ? dst.id : src.id, type: "RESTRICTED_DESTINATION" }], distanceMetres: null };
    }
    if (src.id === dst.id) {
      const p: PathResult = { nodeIds: [src.id], arcs: [], cost: 0 };
      return { ...base, ...this.shape(g, p), status: "AVAILABLE" as RouteStatus, alternatives: [], distanceMetres: 0, estimatedDistanceMeters: 0, reason: "Already at the destination." };
    }
    const best = shortestPath(g, src.id, dst.id, req);
    if (!best) {
      await this.blocked(req.hospitalId, buildingId, "NO_ROUTE", { sourceNodeId: src.id, destinationNodeId: dst.id });
      const closures = req.blockedNodeIds.length > 0 || req.blockedEdgeIds.length > 0;
      const reason = closures ? "Every path is blocked by the closures supplied."
        : req.accessibility.wheelchairAccessible ? "No wheelchair-accessible route exists in the published map."
        : req.accessibility.avoidStairs ? "No route without stairs exists in the published map."
        : "No route exists between these points in the published map.";
      // Tell the caller whether a less restrictive request would work, so the voice agent can offer a real alternative.
      let hint: string | undefined;
      if (req.accessibility.wheelchairAccessible || req.accessibility.avoidStairs) {
        const relaxed = shortestPath(g, src.id, dst.id, { ...req, accessibility: { wheelchairAccessible: false, avoidStairs: false } });
        if (relaxed) hint = "A route exists only with stairs or non-accessible segments. Staff assistance is needed.";
      }
      return { ...base, status: "NO_ROUTE" as RouteStatus, reason, nodes: [], directions: [], floorTransitions: [], restrictions: [], distanceMetres: null, recalculationHint: hint ?? "Ask the hospital to review the map or choose a different destination.", needsStaff: true };
    }
    const alts = req.alternatives > 0 ? alternativePaths(g, src.id, dst.id, req, best, req.alternatives) : [];
    return { ...base, ...this.shape(g, best), status: "AVAILABLE" as RouteStatus, alternatives: alts.map((a) => this.shape(g, a)) };
  }

  private shape(g: RouteGraph, p: PathResult) {
    const d = describePath(g, p, this.d.cfg.walkingSpeedMps);
    const nodeMap = new Map(g.nodes.map((n) => [n.id, n]));
    const floorMap = new Map(g.floors.map((f) => [f.id, f]));
    const first = nodeMap.get(p.nodeIds[0])!;
    const last = nodeMap.get(p.nodeIds[p.nodeIds.length - 1])!;
    const hasUnmeasured = p.arcs.some((a) => a.edge.distanceM === null);
    return {
      routeId: `RT-${sha256(p.nodeIds.join(">")).slice(0, 10).toUpperCase()}`,
      start: first.id,
      destination: last.id,
      /** True only when every segment of this route is wheelchair accessible. */
      accessible: p.arcs.every((a) => a.edge.accessible && a.edge.traversal !== "STAIRS"),
      nodes: p.nodeIds.map((id) => {
        const n = nodeMap.get(id)!;
        return { id: n.id, label: n.label, type: n.type, floorId: n.floorId, floorName: floorMap.get(n.floorId)?.name ?? null, position: n.positionKnown ? n.position : null, verified: n.verified };
      }),
      edges: p.arcs.map((a) => ({ id: a.edge.id, from: a.from, to: a.to, traversal: a.edge.traversal, distanceM: a.edge.distanceM, accessible: a.edge.accessible })),
      directions: d.directions,
      /** Same steps as `directions`, keyed by the physical anchor so a phone with an AR/QR guide can follow them. */
      route: d.directions.map((s) => ({ step: s.step, kind: s.kind, nodeId: s.nodeId, anchorId: nodeMap.get(s.nodeId)?.anchorId ?? null, floorId: s.floorId, instruction: s.text, distanceM: s.distanceM })),
      floorTransitions: d.floorTransitions,
      restrictions: [] as Array<Record<string, unknown>>,
      distanceMetres: d.distanceMetres,
      estimatedDistanceMeters: d.distanceMetres,
      knownWalkingDistanceMetres: d.knownWalkingDistanceMetres,
      estimatedWalkingSeconds: d.estimatedWalkingSeconds,
      estimatedDurationSeconds: d.estimatedWalkingSeconds,
      /** False when a lift or stair ride was not measured. Totals then cover measured walking only. */
      estimateComplete: !hasUnmeasured,
      estimateBasis: d.estimatedWalkingSeconds === null ? null : `walking distance at ${this.d.cfg.walkingSpeedMps} m/s; excludes lifts, stairs and waiting`,
    };
  }
}
