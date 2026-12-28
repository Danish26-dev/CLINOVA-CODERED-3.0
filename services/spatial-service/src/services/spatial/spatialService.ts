import type { z } from "zod";
import {
  type Anchor, type Asset, type Building, type Destination, type Floor, type GraphEdge, type GraphNode, type GraphPatch, type MapDoc,
  type MapVersion, type PathwayInput, type ValidationReport, BuildingInput, DestinationInput, EdgeInput, FloorInput, FloorPatch, LocationInput, NodeInput,
} from "../../models/schemas.js";
import { COL, docKey } from "../../repositories/store.js";
import { conflict, forbidden, notFound, unprocessable } from "../../utils/errors.js";
import { edgeMetrics } from "../../utils/geometry.js";
import { newId, nowIso, sha256 } from "../../utils/util.js";
import { AnchorService } from "../anchors/anchorService.js";
import type { Deps } from "../deps.js";
import { audit } from "../events.js";
import { validateGraph, type GraphSnapshot } from "../validation/validate.js";

const IMAGE_SIGNATURES: Array<{ type: string; ext: string; test: (b: Buffer) => boolean }> = [
  { type: "image/jpeg", ext: "jpg", test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { type: "image/png", ext: "png", test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { type: "image/webp", ext: "webp", test: (b) => b.subarray(0, 4).toString("ascii") === "RIFF" && b.subarray(8, 12).toString("ascii") === "WEBP" },
];

export class SpatialService {
  anchors: AnchorService;
  constructor(private d: Deps) {
    this.anchors = new AnchorService(d);
  }

  // ---------------- hierarchy ----------------
  async createBuilding(input: z.infer<typeof BuildingInput>, actor: string): Promise<Building> {
    const now = nowIso();
    const id = input.buildingId ?? newId("bld");
    const existing = await this.d.store.get<Building>(COL.buildings, id);
    if (existing && existing.hospitalId !== input.hospitalId) throw conflict("Building id already in use.");
    const b: Building = { id, hospitalId: input.hospitalId, name: input.name, address: input.address, gps: input.gps, createdAt: existing?.createdAt ?? now, updatedAt: now };
    await this.d.store.set(COL.buildings, id, b);
    await this.ensureMap(b.hospitalId, b.id);
    await audit(this.d.store, b.hospitalId, actor, existing ? "building.update" : "building.create", "building", id);
    return b;
  }

  listBuildings(hospitalId: string) {
    return this.d.store.list<Building>(COL.buildings, { hospitalId });
  }

  async getBuilding(id: string): Promise<Building> {
    const b = await this.d.store.get<Building>(COL.buildings, id);
    if (!b) throw notFound("Building");
    return b;
  }

  async createFloor(input: z.infer<typeof FloorInput>, actor: string): Promise<Floor> {
    const b = await this.getBuilding(input.buildingId);
    if (b.hospitalId !== input.hospitalId) throw notFound("Building");
    const id = input.floorId ?? newId("flr");
    const existing = await this.d.store.get<Floor>(COL.floors, id);
    if (existing && (existing.hospitalId !== input.hospitalId || existing.buildingId !== input.buildingId)) throw conflict("Floor id already in use.");
    const siblings = await this.listFloors(input.buildingId);
    if (siblings.some((f) => f.level === input.level && f.id !== id)) throw conflict(`Level ${input.level} already exists in this building.`);
    const now = nowIso();
    const floor: Floor = {
      id, hospitalId: input.hospitalId, buildingId: input.buildingId, level: input.level, name: input.name, elevationM: input.elevationM,
      floorHeightM: input.floorHeightM, ceilingHeightM: input.ceilingHeightM, plan: undefined, createdAt: existing?.createdAt ?? now, updatedAt: now,
    };
    if (input.plan) floor.plan = await this.checkedPlan(input.hospitalId, input.buildingId, input.plan);
    await this.d.store.set(COL.floors, id, floor);
    await audit(this.d.store, floor.hospitalId, actor, existing ? "floor.update" : "floor.create", "floor", id);
    return floor;
  }

  private async checkedPlan(hospitalId: string, buildingId: string, plan: NonNullable<z.infer<typeof FloorInput>["plan"]>): Promise<NonNullable<Floor["plan"]>> {
    const asset = await this.d.store.get<Asset>(COL.assets, plan.assetId);
    if (!asset || asset.hospitalId !== hospitalId || asset.buildingId !== buildingId) throw unprocessable("Floor plan asset not found for this building.");
    return { ...plan, orientationDeg: plan.orientationDeg ?? 0, calibrated: plan.metersPerPixel !== undefined };
  }

  async patchFloor(floorId: string, patch: z.infer<typeof FloorPatch>, actor: string): Promise<Floor> {
    const f = await this.getFloor(floorId);
    const next: Floor = { ...f, ...patch, plan: f.plan, updatedAt: nowIso() };
    if (patch.plan) next.plan = await this.checkedPlan(f.hospitalId, f.buildingId, patch.plan);
    if (patch.level !== undefined) {
      const siblings = await this.listFloors(f.buildingId);
      if (siblings.some((s) => s.level === patch.level && s.id !== f.id)) throw conflict(`Level ${patch.level} already exists in this building.`);
    }
    await this.d.store.set(COL.floors, floorId, next);
    await audit(this.d.store, f.hospitalId, actor, "floor.update", "floor", floorId);
    return next;
  }

  async getFloor(id: string): Promise<Floor> {
    const f = await this.d.store.get<Floor>(COL.floors, id);
    if (!f) throw notFound("Floor");
    return f;
  }

  async listFloors(buildingId: string): Promise<Floor[]> {
    return (await this.d.store.list<Floor>(COL.floors, { buildingId })).sort((a, b) => a.level - b.level);
  }

  // ---------------- maps ----------------
  async ensureMap(hospitalId: string, buildingId: string): Promise<MapDoc> {
    const id = `map_${buildingId}`;
    const existing = await this.d.store.get<MapDoc>(COL.maps, id);
    if (existing) {
      if (existing.hospitalId !== hospitalId) throw forbidden("Not permitted for this hospital.");
      return existing;
    }
    const b = await this.getBuilding(buildingId);
    if (b.hospitalId !== hospitalId) throw notFound("Building");
    const now = nowIso();
    const m: MapDoc = { id, hospitalId, buildingId, name: `${b.name} map`, status: "DRAFT", draftRevision: 0, publishedVersion: null, createdAt: now, updatedAt: now };
    await this.d.store.set(COL.maps, id, m);
    await this.d.events.publish("spatial.map.created", hospitalId, { buildingId }, { mapId: id });
    return m;
  }

  async getMap(id: string): Promise<MapDoc> {
    const m = await this.d.store.get<MapDoc>(COL.maps, id);
    if (!m) throw notFound("Map");
    return m;
  }

  listMaps(hospitalId: string, buildingId?: string) {
    return this.d.store.list<MapDoc>(COL.maps, buildingId ? { hospitalId, buildingId } : { hospitalId });
  }

  async renameMap(id: string, name: string): Promise<MapDoc> {
    const m = await this.getMap(id);
    const next = { ...m, name, updatedAt: nowIso() };
    await this.d.store.set(COL.maps, id, next);
    return next;
  }

  async floorMap(floorId: string) {
    const floor = await this.getFloor(floorId);
    const map = await this.ensureMap(floor.hospitalId, floor.buildingId);
    const g = await this.graph(map.id);
    return {
      floor, map,
      nodes: g.nodes.filter((n) => n.floorId === floorId),
      edges: g.edges.filter((e) => g.nodes.some((n) => n.id === e.fromNodeId && n.floorId === floorId) || g.nodes.some((n) => n.id === e.toNodeId && n.floorId === floorId)),
      destinations: g.destinations.filter((d) => g.nodes.find((n) => n.id === d.nodeId)?.floorId === floorId),
      anchors: g.anchors.filter((a) => a.floorId === floorId),
    };
  }

  async graph(mapId: string) {
    const map = await this.getMap(mapId);
    const [floors, nodes, edges, destinations, anchors] = await Promise.all([
      this.listFloors(map.buildingId),
      this.d.store.list<GraphNode>(COL.nodes, { mapId }),
      this.d.store.list<GraphEdge>(COL.edges, { mapId }),
      this.d.store.list<Destination>(COL.destinations, { mapId }),
      this.d.store.list<Anchor>(COL.anchors, { buildingId: map.buildingId }),
    ]);
    return { map, floors, nodes, edges, destinations, anchors: anchors.filter((a) => a.hospitalId === map.hospitalId) };
  }

  private snapshot(g: Awaited<ReturnType<SpatialService["graph"]>>): GraphSnapshot {
    return { hospitalId: g.map.hospitalId, buildingId: g.map.buildingId, floors: g.floors, nodes: g.nodes, edges: g.edges, destinations: g.destinations, anchors: g.anchors };
  }

  async validate(mapId: string, actor: string, persist = true): Promise<ValidationReport> {
    const g = await this.graph(mapId);
    const report = validateGraph(this.snapshot(g));
    if (persist) {
      await this.d.store.set(COL.maps, mapId, { ...g.map, lastValidation: report });
      await this.d.events.publish("spatial.route.validated", g.map.hospitalId, { buildingId: g.map.buildingId }, { mapId, valid: report.valid, errors: report.errors, warnings: report.warnings });
      await audit(this.d.store, g.map.hospitalId, actor, "map.validate", "map", mapId, { valid: report.valid, errors: report.errors });
    }
    return report;
  }

  // ---------------- graph editing ----------------
  private async touch(map: MapDoc): Promise<MapDoc> {
    const next: MapDoc = { ...map, status: map.status === "ARCHIVED" ? "ARCHIVED" : "DRAFT", draftRevision: map.draftRevision + 1, updatedAt: nowIso(), lastValidation: undefined, submittedAt: undefined, reviewedAt: undefined, reviewedBy: undefined, rejectionReason: undefined };
    await this.d.store.set(COL.maps, map.id, next);
    return next;
  }

  /** Applies a graph patch atomically enough for single-writer editing: nodes, then edges, then destinations, then deletions. */
  async applyPatch(mapId: string, patch: GraphPatch, actor: string): Promise<{ map: MapDoc; counts: Record<string, number> }> {
    const map = await this.getMap(mapId);
    if (map.status === "ARCHIVED") throw conflict("This map is archived.");
    const floors = new Map((await this.listFloors(map.buildingId)).map((f) => [f.id, f]));
    const nodeById = new Map((await this.d.store.list<GraphNode>(COL.nodes, { mapId })).map((n) => [n.id, n]));
    const now = nowIso();
    const hb = { hospitalId: map.hospitalId, buildingId: map.buildingId, mapId };
    /** Document keys are scoped by map, so client-chosen ids can never collide with or probe another map or hospital. */
    const k = (id: string) => docKey(mapId, id);

    for (const n of patch.nodes) {
      if (!floors.has(n.floorId)) throw unprocessable(`Waypoint ${n.id} references a floor that is not in this building.`);
      const prev = nodeById.get(n.id);
      if (n.anchorId) {
        const a = await this.d.store.get<Anchor>(COL.anchors, n.anchorId);
        if (!a || a.hospitalId !== map.hospitalId || a.buildingId !== map.buildingId) throw unprocessable(`Waypoint ${n.id} references an unknown anchor.`);
      }
      const node: GraphNode = { ...hb, id: n.id, floorId: n.floorId, type: n.type, label: n.label, position: n.position, positionKnown: n.positionKnown, coordinateFrame: n.coordinateFrame, anchorId: n.anchorId, restricted: n.restricted || n.type === "RESTRICTED", verified: n.verified, createdAt: prev?.createdAt ?? now, updatedAt: now };
      nodeById.set(n.id, node);
      await this.d.store.set(COL.nodes, k(n.id), node);
    }

    const existingEdges = await this.d.store.list<GraphEdge>(COL.edges, { mapId });
    for (const e of patch.edges) {
      const a = nodeById.get(e.fromNodeId);
      const b = nodeById.get(e.toNodeId);
      if (!a || !b) throw unprocessable(`Edge ${e.id} references a waypoint that does not exist.`);
      if (a.id === b.id) throw unprocessable(`Edge ${e.id} connects a waypoint to itself.`);
      const prev = existingEdges.find((x) => x.id === e.id);
      const known = a.positionKnown && b.positionKnown;
      const m = known ? edgeMetrics(a, b, e.traversal, e.distanceM) : { distanceM: e.distanceM ?? null, directionDeg: null };
      const edge: GraphEdge = { ...hb, id: e.id, fromNodeId: a.id, toNodeId: b.id, bidirectional: e.bidirectional, traversal: e.traversal, distanceM: m.distanceM, directionDeg: m.directionDeg, accessible: e.traversal === "STAIRS" ? false : e.accessible, restricted: e.restricted || a.restricted || b.restricted, note: e.note, createdAt: prev?.createdAt ?? now, updatedAt: now };
      await this.d.store.set(COL.edges, k(e.id), edge);
    }

    for (const d of patch.destinations) {
      const n = nodeById.get(d.nodeId);
      if (!n) throw unprocessable(`Destination ${d.name} references a waypoint that does not exist.`);
      const prev = await this.d.store.get<Destination>(COL.destinations, k(d.id));
      const dest: Destination = { ...hb, id: d.id, nodeId: d.nodeId, name: d.name, category: d.category ?? n.type, aliases: d.aliases, airgents: d.airgents, description: d.description, photoAssetId: d.photoAssetId, createdAt: prev?.createdAt ?? now, updatedAt: now };
      await this.d.store.set(COL.destinations, k(d.id), dest);
    }

    for (const a of patch.anchors) {
      if (a.type === "QR") throw unprocessable("QR anchors are created with POST /api/v1/anchors so the service can issue the code.");
      if (!floors.has(a.floorId)) throw unprocessable(`Anchor ${a.id} references a floor that is not in this building.`);
      await this.anchors.create({ ...a, hospitalId: map.hospitalId, buildingId: map.buildingId, mapId }, actor);
    }

    for (const id of patch.deletedEdgeIds) {
      const e = existingEdges.find((x) => x.id === id);
      if (e) await this.d.store.delete(COL.edges, k(id));
    }
    for (const id of patch.deletedDestinationIds) {
      await this.d.store.delete(COL.destinations, k(id));
    }
    for (const id of patch.deletedNodeIds) {
      const n = nodeById.get(id);
      if (!n) continue;
      await this.d.store.delete(COL.nodes, k(id));
      nodeById.delete(id);
      for (const e of await this.d.store.list<GraphEdge>(COL.edges, { mapId })) if (e.fromNodeId === id || e.toNodeId === id) await this.d.store.delete(COL.edges, k(e.id));
      for (const dd of await this.d.store.list<Destination>(COL.destinations, { mapId })) if (dd.nodeId === id) await this.d.store.delete(COL.destinations, k(dd.id));
    }

    const next = await this.touch(map);
    await audit(this.d.store, map.hospitalId, actor, "map.edit", "map", mapId, { nodes: patch.nodes.length, edges: patch.edges.length, destinations: patch.destinations.length });
    await this.d.events.publish("spatial.pathway.updated", map.hospitalId, { buildingId: map.buildingId }, {
      mapId, status: next.status, draftRevision: next.draftRevision,
      nodesChanged: patch.nodes.length, edgesChanged: patch.edges.length, destinationsChanged: patch.destinations.length,
      nodesDeleted: patch.deletedNodeIds.length, edgesDeleted: patch.deletedEdgeIds.length,
    });
    return { map: next, counts: { nodes: patch.nodes.length, edges: patch.edges.length, destinations: patch.destinations.length, anchors: patch.anchors.length } };
  }

  async addWaypoint(mapId: string, input: z.infer<typeof NodeInput>, actor: string) {
    const id = input.id ?? newId("wp");
    const r = await this.applyPatch(mapId, { nodes: [{ ...input, id }], edges: [], destinations: [], anchors: [], deletedNodeIds: [], deletedEdgeIds: [], deletedDestinationIds: [] }, actor);
    return { id, map: r.map };
  }

  async addEdge(mapId: string, input: z.infer<typeof EdgeInput>, actor: string) {
    const id = input.id ?? newId("edg");
    const r = await this.applyPatch(mapId, { nodes: [], edges: [{ ...input, id }], destinations: [], anchors: [], deletedNodeIds: [], deletedEdgeIds: [], deletedDestinationIds: [] }, actor);
    return { id, map: r.map };
  }

  async addDestination(mapId: string, input: z.infer<typeof DestinationInput>, actor: string) {
    const id = input.id ?? newId("dst");
    const r = await this.applyPatch(mapId, { nodes: [], edges: [], destinations: [{ ...input, id }], anchors: [], deletedNodeIds: [], deletedEdgeIds: [], deletedDestinationIds: [] }, actor);
    return { id, map: r.map };
  }

  /** Turns a drawn polyline into connected waypoints and edges. */
  async addPathway(input: PathwayInput, actor: string) {
    const nodes = input.points.map((p) => ({
      id: p.id ?? newId("wp"),
      floorId: input.floorId,
      type: p.type,
      label: p.label || input.label || "",
      position: p.position,
      positionKnown: true,
      coordinateFrame: input.coordinateFrame,
      anchorId: p.anchorId,
      restricted: input.restricted,
      verified: false,
    }));
    const edges = nodes.slice(1).map((n, i) => ({
      id: newId("edg"), fromNodeId: nodes[i].id, toNodeId: n.id, bidirectional: input.bidirectional, traversal: "WALK" as const,
      accessible: input.accessible, restricted: input.restricted,
    }));
    const r = await this.applyPatch(input.mapId, { nodes, edges, destinations: [], anchors: [], deletedNodeIds: [], deletedEdgeIds: [], deletedDestinationIds: [] }, actor);
    return { nodeIds: nodes.map((n) => n.id), edgeIds: edges.map((e) => e.id), map: r.map };
  }

  /** Quick Deployment: one photographed, administrator-confirmed location. GPS is stored as metadata only. */
  async createLocation(input: z.infer<typeof LocationInput>, actor: string) {
    const floor = await this.getFloor(input.floorId);
    if (floor.hospitalId !== input.hospitalId || floor.buildingId !== input.buildingId) throw unprocessable("Floor does not belong to this hospital and building.");
    const map = await this.ensureMap(input.hospitalId, input.buildingId);
    if (input.mapId && input.mapId !== map.id) throw unprocessable("Map does not belong to this building.");
    if (input.assetId) {
      const a = await this.d.store.get<Asset>(COL.assets, input.assetId);
      if (!a || a.hospitalId !== input.hospitalId || a.buildingId !== input.buildingId) throw unprocessable("Photograph not found for this building.");
    }
    const nodeId = newId("wp");
    const positionKnown = input.position !== undefined;
    const anchor = await this.anchors.create(
      { hospitalId: input.hospitalId, buildingId: input.buildingId, floorId: input.floorId, mapId: map.id, nodeId, type: "QR", label: `${input.name} marker`, transform: input.position ? { ...input.position, headingDeg: 0 } : undefined, gps: input.gps },
      actor,
    );
    const type = input.zoneType === "CORRIDOR" ? "CORRIDOR" : input.zoneType;
    const dstId = newId("dst");
    const r = await this.applyPatch(
      map.id,
      {
        nodes: [{ id: nodeId, floorId: input.floorId, type, label: input.name, position: input.position ?? { x: 0, y: 0 }, positionKnown, coordinateFrame: "FLOOR", anchorId: anchor.id, restricted: input.zoneType === "RESTRICTED", verified: false }],
        edges: [],
        destinations: input.zoneType === "CORRIDOR" ? [] : [{ id: dstId, nodeId, name: input.name, category: input.zoneType, aliases: [], airgents: input.airgents, description: input.description, photoAssetId: input.assetId }],
        anchors: [], deletedNodeIds: [], deletedEdgeIds: [], deletedDestinationIds: [],
      },
      actor,
    );
    await audit(this.d.store, input.hospitalId, actor, "location.create", "location", nodeId, { gpsStatus: input.gpsStatus, hasPhoto: !!input.assetId });
    return { nodeId, destinationId: input.zoneType === "CORRIDOR" ? null : dstId, anchor, qrPayload: `clinova://anchor/${anchor.qrCode}`, gpsStatus: input.gpsStatus, map: r.map, positionKnown };
  }

  // ---------------- assets ----------------
  async putAsset(args: { hospitalId: string; buildingId: string; floorId?: string; kind: Asset["kind"]; bytes: Buffer; declaredType?: string; actor: string }): Promise<Asset> {
    const { bytes } = args;
    if (bytes.length === 0) throw unprocessable("Empty upload.");
    if (bytes.length > this.d.cfg.maxUploadBytes) throw unprocessable(`Image exceeds ${Math.round(this.d.cfg.maxUploadBytes / 1024 / 1024)} MB.`);
    const sig = IMAGE_SIGNATURES.find((s) => s.test(bytes));
    if (!sig) throw unprocessable("Only JPEG, PNG or WebP images are accepted.");
    if (args.declaredType && args.declaredType.split(";")[0].trim() !== sig.type) throw unprocessable("File content does not match the declared content type.");
    const b = await this.getBuilding(args.buildingId);
    if (b.hospitalId !== args.hospitalId) throw notFound("Building");
    if (args.floorId) {
      const f = await this.getFloor(args.floorId);
      if (f.buildingId !== args.buildingId) throw unprocessable("Floor does not belong to this building.");
    }
    const id = newId("ast");
    const folder = args.kind === "FLOOR_PLAN" ? "floor-plans" : args.kind === "LOCATION_PHOTO" ? "location-photos" : "mapping-evidence";
    const asset: Asset = {
      id, hospitalId: args.hospitalId, buildingId: args.buildingId, floorId: args.floorId, kind: args.kind,
      objectPath: `hospitals/${args.hospitalId}/buildings/${args.buildingId}/${folder}/${id}.${sig.ext}`,
      contentType: sig.type, bytes: bytes.length, sha256: sha256(bytes.toString("base64")), createdBy: args.actor, createdAt: nowIso(),
    };
    await this.d.objects.put(asset.objectPath, bytes, sig.type);
    await this.d.store.set(COL.assets, id, asset);
    await audit(this.d.store, args.hospitalId, args.actor, "asset.upload", "asset", id, { kind: args.kind, bytes: bytes.length });
    return asset;
  }

  async getAsset(id: string): Promise<{ meta: Asset; bytes: Buffer }> {
    const meta = await this.d.store.get<Asset>(COL.assets, id);
    if (!meta) throw notFound("Asset");
    const obj = await this.d.objects.get(meta.objectPath);
    if (!obj) throw notFound("Asset content");
    return { meta, bytes: obj.bytes };
  }

  // ---------------- workflow ----------------
  async submit(mapId: string, actor: string): Promise<MapDoc> {
    const m = await this.getMap(mapId);
    if (m.status === "ARCHIVED") throw conflict("This map is archived.");
    const next: MapDoc = { ...m, status: "SUBMITTED", submittedAt: nowIso(), submittedBy: actor, reviewedAt: undefined, reviewedBy: undefined, rejectionReason: undefined, updatedAt: nowIso() };
    await this.d.store.set(COL.maps, mapId, next);
    await audit(this.d.store, m.hospitalId, actor, "map.submit", "map", mapId);
    return next;
  }

  async approve(mapId: string, actor: string): Promise<{ map: MapDoc; report: ValidationReport }> {
    const m = await this.getMap(mapId);
    if (m.status !== "SUBMITTED") throw conflict(`Only a submitted map can be approved (status is ${m.status}).`);
    const report = await this.validate(mapId, actor);
    if (!report.valid) throw unprocessable("The map has validation errors and cannot be approved.", report);
    const fresh = await this.getMap(mapId);
    const next: MapDoc = { ...fresh, status: "APPROVED", reviewedAt: nowIso(), reviewedBy: actor, rejectionReason: undefined };
    await this.d.store.set(COL.maps, mapId, next);
    await this.d.events.publish("spatial.route.approved", m.hospitalId, { buildingId: m.buildingId }, { mapId });
    await audit(this.d.store, m.hospitalId, actor, "map.approve", "map", mapId);
    return { map: next, report };
  }

  async reject(mapId: string, reason: string, actor: string): Promise<MapDoc> {
    const m = await this.getMap(mapId);
    if (m.status !== "SUBMITTED") throw conflict(`Only a submitted map can be rejected (status is ${m.status}).`);
    const next: MapDoc = { ...m, status: "REJECTED", reviewedAt: nowIso(), reviewedBy: actor, rejectionReason: reason };
    await this.d.store.set(COL.maps, mapId, next);
    await this.d.events.publish("spatial.route.rejected", m.hospitalId, { buildingId: m.buildingId }, { mapId });
    await audit(this.d.store, m.hospitalId, actor, "map.reject", "map", mapId, { reason });
    return next;
  }

  async listVersions(mapId: string): Promise<Omit<MapVersion, "floors" | "nodes" | "edges" | "destinations" | "anchors">[]> {
    const m = await this.getMap(mapId);
    const all = await this.d.store.list<MapVersion>(COL.versions, { mapId, hospitalId: m.hospitalId });
    return all.sort((a, b) => b.version - a.version).map(({ floors, nodes, edges, destinations, anchors, ...meta }) => {
      void floors; void nodes; void edges; void destinations; void anchors;
      return meta;
    });
  }

  async getVersion(mapId: string, version: number): Promise<MapVersion> {
    const v = await this.d.store.get<MapVersion>(COL.versions, `${mapId}_v${version}`);
    if (!v) throw notFound("Map version");
    return v;
  }

  async getPublished(hospitalId: string, buildingId: string, version?: number): Promise<MapVersion | null> {
    const list = await this.d.store.list<MapVersion>(COL.versions, { hospitalId, buildingId, ...(version ? { version } : { status: "PUBLISHED" }) });
    return list.sort((a, b) => b.version - a.version)[0] ?? null;
  }

  private async nextVersionNumber(mapId: string): Promise<number> {
    const all = await this.d.store.list<MapVersion>(COL.versions, { mapId });
    return all.reduce((m, v) => Math.max(m, v.version), 0) + 1;
  }

  private async archiveCurrent(mapId: string) {
    for (const v of await this.d.store.list<MapVersion>(COL.versions, { mapId, status: "PUBLISHED" })) await this.d.store.set(COL.versions, v.id, { ...v, status: "ARCHIVED" });
  }

  async publish(mapId: string, args: { note?: string; confirmReplace: boolean }, actor: string): Promise<MapVersion> {
    const m = await this.getMap(mapId);
    if (m.status !== "APPROVED") throw conflict(`Only an approved map can be published (status is ${m.status}).`);
    const current = (await this.d.store.list<MapVersion>(COL.versions, { mapId, status: "PUBLISHED" }))[0];
    if (current && !args.confirmReplace) throw conflict(`Version ${current.version} is currently published. Resend with confirmReplace=true to replace it.`, { currentVersion: current.version });
    const g = await this.graph(mapId);
    const report = validateGraph(this.snapshot(g));
    if (!report.valid) throw unprocessable("The map has validation errors and cannot be published.", report);
    const version = await this.nextVersionNumber(mapId);
    const doc: MapVersion = {
      id: `${mapId}_v${version}`, hospitalId: m.hospitalId, buildingId: m.buildingId, mapId, version, status: "PUBLISHED", publishedAt: nowIso(), publishedBy: actor, note: args.note, isDemo: m.isDemo,
      floors: g.floors, nodes: g.nodes, edges: g.edges, destinations: g.destinations, anchors: g.anchors.filter((a) => a.status === "ACTIVE"), validation: report,
    };
    await this.archiveCurrent(mapId);
    await this.d.store.set(COL.versions, doc.id, doc);
    await this.d.store.set(COL.maps, mapId, { ...g.map, publishedVersion: version, lastValidation: report, updatedAt: nowIso() });
    await this.d.events.publish("spatial.route.published", m.hospitalId, { buildingId: m.buildingId }, { mapId, version });
    await audit(this.d.store, m.hospitalId, actor, "map.publish", "map", mapId, { version, replaced: current?.version ?? null });
    return doc;
  }

  /** Republishes an earlier snapshot as a new version. History is never rewritten. */
  async rollback(mapId: string, toVersion: number, confirm: boolean, actor: string): Promise<MapVersion> {
    const m = await this.getMap(mapId);
    if (!confirm) throw conflict("Rolling back replaces the published map. Resend with confirmReplace=true.");
    const target = await this.getVersion(mapId, toVersion);
    const version = await this.nextVersionNumber(mapId);
    const doc: MapVersion = { ...target, id: `${mapId}_v${version}`, version, status: "PUBLISHED", publishedAt: nowIso(), publishedBy: actor, rolledBackFrom: toVersion, note: `Rollback to version ${toVersion}` };
    await this.archiveCurrent(mapId);
    await this.d.store.set(COL.versions, doc.id, doc);
    await this.d.store.set(COL.maps, mapId, { ...m, publishedVersion: version, updatedAt: nowIso() });
    await this.d.events.publish("spatial.route.rolledback", m.hospitalId, { buildingId: m.buildingId }, { mapId, version, rolledBackFrom: toVersion });
    await audit(this.d.store, m.hospitalId, actor, "map.rollback", "map", mapId, { toVersion, newVersion: version });
    return doc;
  }

  async archive(mapId: string, actor: string): Promise<MapDoc> {
    const m = await this.getMap(mapId);
    if (m.publishedVersion !== null) {
      await this.archiveCurrent(mapId);
    }
    const next: MapDoc = { ...m, status: "ARCHIVED", publishedVersion: null, updatedAt: nowIso() };
    await this.d.store.set(COL.maps, mapId, next);
    await audit(this.d.store, m.hospitalId, actor, "map.archive", "map", mapId);
    return next;
  }

  // ---------------- destinations ----------------
  /** Patient-facing lookups use the published snapshot only. */
  async publishedDestinations(hospitalId: string, buildingId?: string, q?: string) {
    const buildings = buildingId ? [await this.getBuilding(buildingId)] : await this.listBuildings(hospitalId);
    const out: Array<Destination & { floorId: string; floorName: string; buildingName: string; version: number; restricted: boolean }> = [];
    for (const b of buildings) {
      if (b.hospitalId !== hospitalId) continue;
      const v = await this.getPublished(hospitalId, b.id);
      if (!v) continue;
      for (const d of v.destinations) {
        const n = v.nodes.find((x) => x.id === d.nodeId);
        if (!n || n.restricted) continue;
        const f = v.floors.find((x) => x.id === n.floorId);
        out.push({ ...d, floorId: n.floorId, floorName: f?.name ?? "", buildingName: b.name, version: v.version, restricted: false });
      }
    }
    const needle = q?.trim().toLowerCase();
    return needle ? out.filter((d) => d.name.toLowerCase().includes(needle) || d.aliases.some((a) => a.toLowerCase().includes(needle)) || (d.category ?? "").toLowerCase().includes(needle)) : out;
  }
}
