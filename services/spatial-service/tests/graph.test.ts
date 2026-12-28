import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { COL } from "../src/repositories/store.js";
import { bearing, turnDelta } from "../src/utils/geometry.js";
import { blankBuilding, DEMO_BUILDING_ID, DEMO_HOSPITAL_ID, DEV_SERVICE_KEY, DEV_VIEWER_KEY, edge, node, OTHER_KEY, startServer, type TestServer } from "./helpers.js";

const patch = (s: TestServer, mapId: string, body: Record<string, unknown>) => s.call("POST", `/api/v1/maps/${mapId}/graph/patch`, { body });
const validate = async (s: TestServer, mapId: string) => (await s.call("POST", `/api/v1/maps/${mapId}/validate`)).data.validation;
const codes = (v: any) => v.issues.map((i: any) => i.code);

describe("geometry", () => {
  it("computes bearings and turns clockwise from +y", () => {
    assert.equal(bearing({ x: 0, y: 0 }, { x: 0, y: 5 }), 0);
    assert.equal(bearing({ x: 0, y: 0 }, { x: 5, y: 0 }), 90);
    assert.equal(turnDelta(0, 90), 90);
    assert.equal(turnDelta(0, 270), -90);
    assert.equal(turnDelta(350, 10), 20);
  });
});

describe("graph validation", () => {
  let s: TestServer;
  before(async () => (s = await startServer()));
  after(() => s.close());

  it("accepts a connected map and computes edge distances itself", async () => {
    const b = await blankBuilding(s);
    const r = await patch(s, b.mapId, {
      nodes: [node("A", b.ground, "ENTRANCE", 0, 0), node("B", b.ground, "OPD", 3, 4)],
      edges: [edge("e1", "A", "B", { distanceM: 999 })],
      destinations: [{ id: "d1", nodeId: "B", name: "OPD" }],
    });
    assert.equal(r.status, 200);
    const g = (await s.call("GET", `/api/v1/maps/${b.mapId}/graph`)).data;
    assert.equal(g.edges[0].distanceM, 5, "client-supplied distance is ignored for same-floor walking edges");
    const v = await validate(s, b.mapId);
    assert.equal(v.valid, true, JSON.stringify(v.issues));
  });

  it("detects a disconnected destination", async () => {
    const b = await blankBuilding(s);
    await patch(s, b.mapId, {
      nodes: [node("A", b.ground, "ENTRANCE", 0, 0), node("B", b.ground, "OPD", 0, 5), node("C", b.ground, "LABORATORY", 50, 50)],
      edges: [edge("e1", "A", "B")],
      destinations: [{ id: "d1", nodeId: "B", name: "OPD" }, { id: "d2", nodeId: "C", name: "Lab" }],
    });
    const v = await validate(s, b.mapId);
    assert.equal(v.valid, false);
    assert.ok(v.issues.some((i: any) => i.code === "DISCONNECTED_DESTINATION" && i.destinationId === "d2"));
    assert.ok(!v.issues.some((i: any) => i.code === "DISCONNECTED_DESTINATION" && i.destinationId === "d1"));
  });

  it("treats one-way edges as directed when checking reachability", async () => {
    const b = await blankBuilding(s);
    await patch(s, b.mapId, {
      nodes: [node("A", b.ground, "ENTRANCE", 0, 0), node("B", b.ground, "OPD", 0, 5)],
      edges: [edge("e1", "B", "A", { bidirectional: false })],
      destinations: [{ id: "d1", nodeId: "B", name: "OPD" }],
    });
    assert.ok(codes(await validate(s, b.mapId)).includes("DISCONNECTED_DESTINATION"));
  });

  it("rejects a walking edge between floors", async () => {
    const b = await blankBuilding(s);
    await patch(s, b.mapId, {
      nodes: [node("A", b.ground, "ENTRANCE", 0, 0), node("B", b.first, "OPD", 0, 5)],
      edges: [edge("e1", "A", "B")],
      destinations: [{ id: "d1", nodeId: "B", name: "OPD" }],
    });
    const v = await validate(s, b.mapId);
    assert.ok(codes(v).includes("INVALID_FLOOR_TRANSITION"));
    assert.ok(codes(v).includes("DISCONNECTED_DESTINATION") === true || v.valid === false);
  });

  it("rejects an elevator edge that does not join elevator waypoints, or stairs marked accessible", async () => {
    const b = await blankBuilding(s);
    await patch(s, b.mapId, {
      nodes: [node("A", b.ground, "ENTRANCE", 0, 0), node("L0", b.ground, "ELEVATOR", 0, 5), node("X1", b.first, "OPD", 0, 5), node("S0", b.ground, "STAIRS", 5, 5), node("S1", b.first, "STAIRS", 5, 5)],
      edges: [edge("e1", "A", "L0"), edge("e2", "L0", "X1", { traversal: "ELEVATOR" }), edge("e3", "A", "S0"), edge("e4", "S0", "S1", { traversal: "STAIRS" })],
      destinations: [{ id: "d1", nodeId: "X1", name: "OPD" }],
    });
    const v = await validate(s, b.mapId);
    assert.ok(v.issues.some((i: any) => i.code === "MISSING_TRANSITION_NODE" && i.edgeId === "e2"));
    // The service forces stairs to be non-accessible on write, so that path is never wrongly accessible.
    const g = (await s.call("GET", `/api/v1/maps/${b.mapId}/graph`)).data;
    assert.equal(g.edges.find((e: any) => e.id === "e4").accessible, false);
  });

  it("rejects a vertical transition between waypoints on the same floor", async () => {
    const b = await blankBuilding(s);
    await patch(s, b.mapId, {
      nodes: [node("A", b.ground, "ENTRANCE", 0, 0), node("L0", b.ground, "ELEVATOR", 0, 5), node("L1", b.ground, "ELEVATOR", 0, 9)],
      edges: [edge("e1", "A", "L0"), edge("e2", "L0", "L1", { traversal: "ELEVATOR" })],
      destinations: [{ id: "d1", nodeId: "A", name: "Entrance" }],
    });
    assert.ok(codes(await validate(s, b.mapId)).includes("INVALID_FLOOR_TRANSITION"));
  });

  it("flags destinations reachable only through a restricted area", async () => {
    const b = await blankBuilding(s);
    await patch(s, b.mapId, {
      nodes: [node("A", b.ground, "ENTRANCE", 0, 0), node("B", b.ground, "OPD", 0, 5), node("C", b.ground, "LABORATORY", 0, 10)],
      edges: [edge("e1", "A", "B", { restricted: true }), edge("e2", "B", "C")],
      destinations: [{ id: "d1", nodeId: "C", name: "Lab" }],
    });
    assert.ok(codes(await validate(s, b.mapId)).includes("RESTRICTED_TRAVERSAL"));
  });

  it("requires a start node, destinations and floor-relative coordinates", async () => {
    const b = await blankBuilding(s);
    assert.ok(codes(await validate(s, b.mapId)).includes("EMPTY_MAP"));
    await patch(s, b.mapId, { nodes: [node("A", b.ground, "OPD", 0, 0, { coordinateFrame: "AR_SESSION" })], destinations: [{ id: "d1", nodeId: "A", name: "OPD" }] });
    const c = codes(await validate(s, b.mapId));
    assert.ok(c.includes("NO_START_NODE"));
    assert.ok(c.includes("INCONSISTENT_COORDINATES"));
  });

  it("will not accept unverified emergency exits", async () => {
    const b = await blankBuilding(s);
    await patch(s, b.mapId, {
      nodes: [node("A", b.ground, "ENTRANCE", 0, 0), node("X", b.ground, "EXIT", 0, 5, { verified: false })],
      edges: [edge("e1", "A", "X")],
      destinations: [{ id: "d1", nodeId: "X", name: "Exit" }],
    });
    assert.ok(codes(await validate(s, b.mapId)).includes("EGRESS_NOT_VERIFIED"));
  });

  it("rejects bad references on write: edges to missing nodes, nodes on foreign floors, bad anchors", async () => {
    const b = await blankBuilding(s);
    const other = await blankBuilding(s);
    assert.equal((await patch(s, b.mapId, { edges: [edge("e1", "nope", "nada")] })).status, 422);
    assert.equal((await patch(s, b.mapId, { nodes: [node("A", other.ground, "OPD", 0, 0)] })).status, 422);
    assert.equal((await patch(s, b.mapId, { nodes: [node("A", b.ground, "OPD", 0, 0, { anchorId: "missing" })] })).status, 422);
    assert.equal((await patch(s, b.mapId, { nodes: [node("A", b.ground, "OPD", 0, 0)], destinations: [{ id: "d", nodeId: "zzz", name: "x" }] })).status, 422);
  });

  it("creates a pathway from a polyline, then edits and deletes segments", async () => {
    const b = await blankBuilding(s);
    const r = await s.call("POST", "/api/v1/pathways", { body: { mapId: b.mapId, floorId: b.ground, points: [{ position: { x: 0, y: 0 }, type: "ENTRANCE" }, { position: { x: 0, y: 10 } }, { position: { x: 10, y: 10 }, type: "OPD" }] } });
    assert.equal(r.status, 201);
    assert.equal(r.data.nodeIds.length, 3);
    assert.equal(r.data.edgeIds.length, 2);
    let g = (await s.call("GET", `/api/v1/maps/${b.mapId}/graph`)).data;
    assert.deepEqual(g.edges.map((e: any) => e.distanceM).sort(), [10, 10]);
    // Move a point: distances recomputed.
    const moved = g.nodes.find((n: any) => n.id === r.data.nodeIds[2]);
    await patch(s, b.mapId, { nodes: [{ ...moved, position: { x: 20, y: 10 } }], edges: g.edges.filter((e: any) => e.toNodeId === moved.id) });
    g = (await s.call("GET", `/api/v1/maps/${b.mapId}/graph`)).data;
    assert.deepEqual(g.edges.map((e: any) => e.distanceM).sort((a: number, c: number) => a - c), [10, 20]);
    // Deleting a node removes its edges.
    await patch(s, b.mapId, { deletedNodeIds: [moved.id] });
    g = (await s.call("GET", `/api/v1/maps/${b.mapId}/graph`)).data;
    assert.equal(g.nodes.length, 2);
    assert.equal(g.edges.length, 1);
  });

  it("returns a map to DRAFT when edited after submission", async () => {
    const b = await blankBuilding(s);
    await patch(s, b.mapId, { nodes: [node("A", b.ground, "ENTRANCE", 0, 0)] });
    await s.call("POST", `/api/v1/maps/${b.mapId}/submit`);
    assert.equal((await s.call("GET", `/api/v1/maps/${b.mapId}`)).data.map.status, "SUBMITTED");
    await patch(s, b.mapId, { nodes: [node("B", b.ground, "OPD", 0, 5)] });
    assert.equal((await s.call("GET", `/api/v1/maps/${b.mapId}`)).data.map.status, "DRAFT");
  });
});

describe("publishing workflow", () => {
  let s: TestServer;
  before(async () => (s = await startServer()));
  after(() => s.close());

  async function readyMap(extra = "") {
    const b = await blankBuilding(s);
    await patch(s, b.mapId, {
      nodes: [node("A", b.ground, "ENTRANCE", 0, 0), node("B", b.ground, "OPD", 0, 8 + extra.length)],
      edges: [edge("e1", "A", "B")],
      destinations: [{ id: "d1", nodeId: "B", name: "OPD" }],
    });
    return b;
  }

  it("enforces the state machine and role permissions", async () => {
    const b = await readyMap();
    assert.equal((await s.call("POST", `/api/v1/maps/${b.mapId}/publish`, { body: {} })).status, 409, "cannot publish a draft");
    assert.equal((await s.call("POST", `/api/v1/maps/${b.mapId}/approve`)).status, 409, "cannot approve a draft");
    await s.call("POST", `/api/v1/maps/${b.mapId}/submit`);
    assert.equal((await s.call("POST", `/api/v1/maps/${b.mapId}/approve`, { key: DEV_VIEWER_KEY })).status, 403);
    assert.equal((await s.call("POST", `/api/v1/maps/${b.mapId}/approve`, { key: OTHER_KEY })).status, 403);
    const ap = await s.call("POST", `/api/v1/maps/${b.mapId}/approve`);
    assert.equal(ap.status, 200);
    assert.equal(ap.data.map.status, "APPROVED");
    assert.equal((await s.call("POST", `/api/v1/maps/${b.mapId}/publish`, { key: DEV_VIEWER_KEY, body: {} })).status, 403);
    const pub = await s.call("POST", `/api/v1/maps/${b.mapId}/publish`, { body: { note: "first" } });
    assert.equal(pub.status, 201);
    assert.equal(pub.data.version.version, 1);
  });

  it("refuses to approve or publish a map with validation errors", async () => {
    const b = await blankBuilding(s);
    await patch(s, b.mapId, { nodes: [node("A", b.ground, "ENTRANCE", 0, 0), node("C", b.ground, "OPD", 40, 40)], destinations: [{ id: "d1", nodeId: "C", name: "Lost" }] });
    await s.call("POST", `/api/v1/maps/${b.mapId}/submit`);
    const r = await s.call("POST", `/api/v1/maps/${b.mapId}/approve`);
    assert.equal(r.status, 422);
    assert.equal(r.data.error.details.valid, false);
  });

  it("rejects with a reason", async () => {
    const b = await readyMap();
    await s.call("POST", `/api/v1/maps/${b.mapId}/submit`);
    const r = await s.call("POST", `/api/v1/maps/${b.mapId}/reject`, { body: { reason: "Door missing" } });
    assert.equal(r.data.map.status, "REJECTED");
    assert.equal(r.data.map.rejectionReason, "Door missing");
    assert.equal((await s.call("POST", `/api/v1/maps/${b.mapId}/reject`, { body: {} })).status, 400);
  });

  it("never overwrites a published map without confirmation, keeps history and rolls back", async () => {
    const b = await readyMap();
    const publish = async (confirm?: boolean) => {
      await s.call("POST", `/api/v1/maps/${b.mapId}/submit`);
      await s.call("POST", `/api/v1/maps/${b.mapId}/approve`);
      return s.call("POST", `/api/v1/maps/${b.mapId}/publish`, { body: confirm === undefined ? {} : { confirmReplace: confirm } });
    };
    assert.equal((await publish()).data.version.version, 1);
    // Edit (changes distance A-B to 20) and republish.
    await patch(s, b.mapId, { nodes: [node("B", b.ground, "OPD", 0, 20)], edges: [edge("e1", "A", "B")] });
    const blocked = await publish();
    assert.equal(blocked.status, 409);
    assert.equal(blocked.data.error.details.currentVersion, 1);
    assert.equal((await s.call("GET", `/api/v1/maps/${b.mapId}/versions`)).data.versions.length, 1, "nothing was replaced");
    assert.equal((await publish(true)).data.version.version, 2);

    const route = (version?: number) => s.call("POST", "/api/v1/routes/calculate", { key: DEV_SERVICE_KEY, body: { hospitalId: DEMO_HOSPITAL_ID, buildingId: b.buildingId, sourceNodeId: "A", destinationNodeId: "B", ...(version ? { version } : {}) } });
    assert.equal((await route()).data.distanceMetres, 20);
    assert.equal((await route()).data.mapVersion, 2);

    assert.equal((await s.call("POST", `/api/v1/maps/${b.mapId}/rollback`, { body: { toVersion: 1 } })).status, 409, "needs confirmation");
    const rb = await s.call("POST", `/api/v1/maps/${b.mapId}/rollback`, { body: { toVersion: 1, confirmReplace: true } });
    assert.equal(rb.data.version.version, 3);
    assert.equal(rb.data.version.rolledBackFrom, 1);
    const after = await route();
    assert.equal(after.data.mapVersion, 3);
    assert.equal(after.data.distanceMetres, 8, "rollback restored the version 1 geometry");
    const versions = (await s.call("GET", `/api/v1/maps/${b.mapId}/versions`)).data.versions;
    assert.deepEqual(versions.map((v: any) => [v.version, v.status]), [[3, "PUBLISHED"], [2, "ARCHIVED"], [1, "ARCHIVED"]]);
    assert.equal((await route(2)).data.distanceMetres, 20, "history stays addressable");
    assert.equal((await s.call("POST", `/api/v1/maps/${b.mapId}/rollback`, { body: { toVersion: 99, confirmReplace: true } })).status, 404);
  });

  it("does not route drafts: a map that was never published is NOT_PUBLISHED", async () => {
    const b = await readyMap();
    const r = await s.call("POST", "/api/v1/routes/calculate", { key: DEV_SERVICE_KEY, body: { hospitalId: DEMO_HOSPITAL_ID, buildingId: b.buildingId, sourceNodeId: "A", destinationNodeId: "B" } });
    assert.equal(r.status, 200);
    assert.equal(r.data.status, "NOT_PUBLISHED");
  });

  it("persists published data in the store, not in process memory", async () => {
    const b = await readyMap();
    await s.call("POST", `/api/v1/maps/${b.mapId}/submit`);
    await s.call("POST", `/api/v1/maps/${b.mapId}/approve`);
    await s.call("POST", `/api/v1/maps/${b.mapId}/publish`, { body: {} });
    const doc: any = await s.deps.store.get(COL.versions, `${b.mapId}_v1`);
    assert.equal(doc.status, "PUBLISHED");
    assert.equal(doc.nodes.length, 2);
    assert.ok((await s.deps.store.list(COL.nodes, { mapId: b.mapId })).length === 2);
  });
});

describe("NAVIX routing on the demo hospital", () => {
  let s: TestServer;
  before(async () => {
    s = await startServer();
    const r = await s.call("POST", "/api/v1/demo/seed");
    assert.equal(r.status, 201, JSON.stringify(r.data));
  });
  after(() => s.close());

  const route = (body: Record<string, unknown>, key = DEV_SERVICE_KEY) =>
    s.call("POST", "/api/v1/routes/calculate", { key, body: { hospitalId: DEMO_HOSPITAL_ID, buildingId: DEMO_BUILDING_ID, sourceNodeId: "G-RECEPTION", ...body } });

  it("routes from reception to cardiology across floors with a floor transition and directions", async () => {
    const r = await route({ destinationId: "DST-F-CARDIOLOGY" });
    assert.equal(r.status, 200);
    assert.equal(r.data.status, "AVAILABLE");
    assert.equal(r.data.nodes[0].id, "G-RECEPTION");
    assert.equal(r.data.nodes.at(-1).id, "F-CARDIOLOGY");
    assert.equal(r.data.floorTransitions.length, 1);
    assert.equal(r.data.floorTransitions[0].toFloorId, "MAIN-BLOCK-L1");
    assert.equal(r.data.directions[0].kind, "START");
    assert.equal(r.data.directions.at(-1).kind, "ARRIVE");
    assert.ok(r.data.directions.some((d: any) => d.kind === "FLOOR_TRANSITION"));
    assert.equal(r.data.mapVersion, 1);
  });

  it("does not fabricate distance when a vertical transition was not measured", async () => {
    const r = await route({ destinationNodeId: "F-CARDIOLOGY" });
    assert.equal(r.data.distanceMetres, null, "lift/stairs length was never measured");
    assert.ok(r.data.knownWalkingDistanceMetres > 0);
    assert.ok(r.data.estimatedWalkingSeconds > 0);
    assert.match(r.data.estimateBasis, /excludes lifts/);
    const same = await route({ destinationNodeId: "G-WAITING" });
    assert.equal(same.data.distanceMetres, 8, "single-floor routes report the real stored distance");
  });

  it("uses the lift for wheelchair users and avoids stairs on request", async () => {
    const stairs = await route({ destinationNodeId: "F-CARDIOLOGY" });
    assert.equal(stairs.data.floorTransitions[0].traversal, "STAIRS", "stairs are the lighter default");
    const wc = await route({ destinationNodeId: "F-CARDIOLOGY", accessibility: { wheelchairAccessible: true } });
    assert.equal(wc.data.floorTransitions[0].traversal, "ELEVATOR");
    const noStairs = await route({ destinationNodeId: "F-CARDIOLOGY", accessibility: { avoidStairs: true } });
    assert.equal(noStairs.data.floorTransitions[0].traversal, "ELEVATOR");
    assert.ok(wc.data.edges.every((e: any) => e.accessible));
  });

  it("reaches the second floor only by lift and says so when the lift is blocked", async () => {
    const ok = await route({ destinationNodeId: "S-ORTHO" });
    assert.equal(ok.data.status, "AVAILABLE");
    assert.equal(ok.data.floorTransitions.length, 2);
    assert.ok(ok.data.floorTransitions.every((t: any) => t.traversal === "ELEVATOR"));
    const blocked = await route({ destinationNodeId: "S-ORTHO", blockedEdgeIds: ["E-LIFT-12"] });
    assert.equal(blocked.data.status, "NO_ROUTE");
    assert.match(blocked.data.reason, /blocked/);
  });

  it("recalculates around a blocked corridor", async () => {
    const normal = await route({ sourceNodeId: "G-ENTRANCE", destinationNodeId: "G-BILLING" });
    assert.equal(normal.data.status, "AVAILABLE");
    const blocked = await route({ sourceNodeId: "G-ENTRANCE", destinationNodeId: "G-BILLING", blockedNodeIds: ["G-PHARMACY"] });
    assert.equal(blocked.data.status, "NO_ROUTE");
  });

  it("never routes into a restricted area", async () => {
    const r = await route({ destinationNodeId: "S-OT" });
    assert.equal(r.data.status, "RESTRICTED");
    assert.deepEqual(r.data.nodes, []);
    const list = await s.call("GET", `/api/v1/destinations?hospitalId=${DEMO_HOSPITAL_ID}`);
    assert.ok(!list.data.destinations.some((d: any) => d.nodeId === "S-OT"));
  });

  it("offers alternatives when the graph has more than one path", async () => {
    const r = await route({ destinationNodeId: "F-CARDIOLOGY", alternatives: 2 });
    assert.equal(r.data.alternatives.length, 1, "stairs and lift are the two options");
    assert.notDeepEqual(r.data.alternatives[0].nodes.map((n: any) => n.id), r.data.nodes.map((n: any) => n.id));
  });

  it("returns clear turn directions", async () => {
    const r = await route({ sourceNodeId: "G-ENTRANCE", destinationNodeId: "G-OPD" });
    const text = r.data.directions.map((d: any) => d.text).join(" | ");
    assert.match(text, /Turn left/);
    assert.match(text, /arrived at OPD/);
  });

  it("is deterministic", async () => {
    const a = await route({ destinationNodeId: "F-RADIOLOGY" });
    const b = await route({ destinationNodeId: "F-RADIOLOGY" });
    assert.deepEqual(a.data, b.data);
  });

  it("validates input and enforces hospital scope for NAVIX", async () => {
    assert.equal((await route({ destinationNodeId: "NOPE" })).status, 404);
    assert.equal((await route({})).status, 400, "no destination given is a validation error");
    assert.equal((await route({ destinationNodeId: "F-CARDIOLOGY" }, OTHER_KEY)).status, 403);
    assert.equal((await s.call("POST", "/api/v1/routes/calculate", { key: null, body: {} })).status, 401);
    assert.equal((await s.call("POST", "/api/v1/routes/calculate", { key: DEV_SERVICE_KEY, body: { hospitalId: DEMO_HOSPITAL_ID } })).status, 400);
  });

  it("lets a service key read routes but not change the map", async () => {
    assert.equal((await s.call("POST", `/api/v1/maps/map_${DEMO_BUILDING_ID}/graph/patch`, { key: DEV_SERVICE_KEY, body: {} })).status, 403);
    const d = await s.call("GET", `/api/v1/destinations?hospitalId=${DEMO_HOSPITAL_ID}&q=heart`, { key: DEV_SERVICE_KEY });
    assert.deepEqual(d.data.destinations.map((x: any) => x.name), ["Cardiology"], "alias search");
  });

  it("emits a blocked-route event and resets only the demo hospital", async () => {
    const ev = await s.call("GET", `/api/v1/events?hospitalId=${DEMO_HOSPITAL_ID}`);
    assert.ok(ev.data.events.some((e: any) => e.type === "spatial.route.blocked"));
    assert.ok(ev.data.events.some((e: any) => e.type === "spatial.route.published"));
    // A second hospital with data survives a demo reset.
    const prod = await s.call("POST", "/api/v1/hospitals/OTHER-HOSPITAL/buildings", { key: OTHER_KEY, body: { buildingId: "PROD-B", name: "Real building" } });
    assert.equal(prod.status, 201);
    assert.equal((await s.call("POST", "/api/v1/demo/reset", { body: { hospitalId: "OTHER-HOSPITAL" } })).status, 403);
    const reset = await s.call("POST", "/api/v1/demo/reset");
    assert.equal(reset.status, 200);
    assert.ok(reset.data.deleted > 0);
    assert.equal((await s.call("GET", `/api/v1/hospitals/${DEMO_HOSPITAL_ID}/buildings`)).data.buildings.length, 0);
    assert.equal((await s.call("GET", "/api/v1/hospitals/OTHER-HOSPITAL/buildings", { key: OTHER_KEY })).data.buildings.length, 1);
    assert.equal((await s.call("POST", "/api/v1/demo/seed")).status, 201, "can be reseeded");
  });
});
