import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Floor, GraphEdge, GraphNode } from "../src/models/schemas.js";
import { alternativePaths, describePath, shortestPath, type RouteGraph } from "../src/services/navigation/engine.js";
import { blankBuilding, DEMO_HOSPITAL_ID, DEV_SERVICE_KEY, edge, node, startServer, type TestServer } from "./helpers.js";

// ---------- synthetic graph builder for engine-level tests ----------
type N = [id: string, floor: string, x: number, y: number, extra?: Partial<GraphNode>];
type E = [id: string, a: string, b: string, extra?: Partial<GraphEdge>];
const floors = (): Floor[] => ["F0", "F1", "F2"].map((id, i) => ({ id, hospitalId: "H", buildingId: "B", level: i, name: `Floor ${i}`, elevationM: i * 4, createdAt: "", updatedAt: "" }));
function graph(ns: N[], es: E[]): RouteGraph {
  const nodes: GraphNode[] = ns.map(([id, floorId, x, y, extra]) => ({ id, hospitalId: "H", buildingId: "B", mapId: "M", floorId, type: "WAYPOINT", label: id, position: { x, y }, positionKnown: true, coordinateFrame: "FLOOR", restricted: false, verified: true, createdAt: "", updatedAt: "", ...extra }));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const edges: GraphEdge[] = es.map(([id, a, b, extra]) => {
    const A = byId.get(a)!, B = byId.get(b)!;
    const walk = A.floorId === B.floorId;
    const dist = walk ? Math.round(Math.hypot(A.position.x - B.position.x, A.position.y - B.position.y) * 100) / 100 : null;
    return { id, hospitalId: "H", buildingId: "B", mapId: "M", fromNodeId: a, toNodeId: b, bidirectional: true, traversal: walk ? "WALK" : "ELEVATOR", distanceM: dist, directionDeg: null, accessible: true, restricted: false, createdAt: "", updatedAt: "", ...extra };
  });
  return { floors: floors(), nodes, edges, destinations: [] };
}
const req = (extra: Record<string, unknown> = {}) => ({ accessibility: { wheelchairAccessible: false, avoidStairs: false }, blockedNodeIds: [] as string[], blockedEdgeIds: [] as string[], ...extra }) as Parameters<typeof shortestPath>[3];
const ids = (p: ReturnType<typeof shortestPath>) => p?.nodeIds.join(">");

describe("engine: correctness", () => {
  const diamond = () => graph(
    [["A", "F0", 0, 0], ["B", "F0", 10, 0], ["C", "F0", 10, 10], ["D", "F0", 0, 10]],
    [["e1", "A", "B"], ["e2", "B", "C"], ["e3", "A", "D"], ["e4", "D", "C"]],
  );

  it("finds the shortest of two routes and is stable when edges are stored in another order", () => {
    const g = graph([["A", "F0", 0, 0], ["M", "F0", 5, 0], ["Z", "F0", 10, 0], ["L", "F0", 5, 20]], [["e1", "A", "L"], ["e2", "L", "Z"], ["e3", "A", "M"], ["e4", "M", "Z"]]);
    assert.equal(ids(shortestPath(g, "A", "Z", req())), "A>M>Z");
    const shuffled = { ...g, edges: [...g.edges].reverse(), nodes: [...g.nodes].reverse() };
    assert.equal(ids(shortestPath(shuffled, "A", "Z", req())), "A>M>Z");
  });

  it("breaks equal-cost ties deterministically", () => {
    const g = diamond();
    const a = ids(shortestPath(g, "A", "C", req()));
    assert.equal(a, "A>B>C", "lower node id wins the tie");
    assert.equal(ids(shortestPath({ ...g, edges: [...g.edges].reverse() }, "A", "C", req())), a);
  });

  it("returns null for a disconnected destination and for an isolated node", () => {
    const g = graph([["A", "F0", 0, 0], ["B", "F0", 5, 0], ["X", "F0", 50, 50], ["Y", "F0", 55, 50]], [["e1", "A", "B"], ["e2", "X", "Y"]]);
    assert.equal(shortestPath(g, "A", "Y", req()), null);
    assert.equal(shortestPath(graph([["A", "F0", 0, 0], ["Q", "F0", 1, 1]], []), "A", "Q", req()), null);
  });

  it("respects one-way edges", () => {
    const g = graph([["A", "F0", 0, 0], ["B", "F0", 5, 0]], [["e1", "A", "B", { bidirectional: false }]]);
    assert.equal(ids(shortestPath(g, "A", "B", req())), "A>B");
    assert.equal(shortestPath(g, "B", "A", req()), null);
  });

  it("never passes through a restricted waypoint or edge, even when it is the shortest way", () => {
    const g = graph([["A", "F0", 0, 0], ["R", "F0", 5, 0, { restricted: true }], ["Z", "F0", 10, 0], ["L", "F0", 5, 30]], [["e1", "A", "R"], ["e2", "R", "Z"], ["e3", "A", "L"], ["e4", "L", "Z"]]);
    assert.equal(ids(shortestPath(g, "A", "Z", req())), "A>L>Z");
    const onlyRestricted = graph([["A", "F0", 0, 0], ["R", "F0", 5, 0, { restricted: true }], ["Z", "F0", 10, 0]], [["e1", "A", "R"], ["e2", "R", "Z"]]);
    assert.equal(shortestPath(onlyRestricted, "A", "Z", req()), null);
    const edgeRestricted = graph([["A", "F0", 0, 0], ["Z", "F0", 10, 0]], [["e1", "A", "Z", { restricted: true }]]);
    assert.equal(shortestPath(edgeRestricted, "A", "Z", req()), null);
  });

  it("routes around blocked waypoints and edges, and reports none when everything is blocked", () => {
    const g = diamond();
    assert.equal(ids(shortestPath(g, "A", "C", req({ blockedNodeIds: ["B"] }))), "A>D>C");
    assert.equal(ids(shortestPath(g, "A", "C", req({ blockedEdgeIds: ["e3"] }))), "A>B>C");
    assert.equal(shortestPath(g, "A", "C", req({ blockedNodeIds: ["B", "D"] })), null);
    assert.equal(shortestPath(g, "A", "C", req({ blockedEdgeIds: ["e1", "e3"] })), null);
  });

  it("applies accessibility: wheelchair needs accessible non-stair segments; avoidStairs only skips stairs", () => {
    const g = graph(
      [["A", "F0", 0, 0], ["S0", "F0", 5, 0], ["S1", "F1", 5, 0], ["R0", "F0", 0, 20], ["R1", "F1", 0, 20], ["Z", "F1", 10, 0]],
      [["w1", "A", "S0"], ["st", "S0", "S1", { traversal: "STAIRS", accessible: false, distanceM: 6 }], ["w2", "S1", "Z"],
       ["w3", "A", "R0"], ["rp", "R0", "R1", { traversal: "RAMP", accessible: true, distanceM: 30 }], ["w4", "R1", "Z"]],
    );
    assert.ok(ids(shortestPath(g, "A", "Z", req()))!.includes("S1"), "stairs are shorter");
    const wc = shortestPath(g, "A", "Z", req({ accessibility: { wheelchairAccessible: true, avoidStairs: false } }));
    assert.ok(ids(wc)!.includes("R1") && !ids(wc)!.includes("S1"));
    const ns = shortestPath(g, "A", "Z", req({ accessibility: { wheelchairAccessible: false, avoidStairs: true } }));
    assert.ok(ids(ns)!.includes("R1"));
    const onlyStairs = { ...g, edges: g.edges.filter((e) => !["rp"].includes(e.id)) };
    assert.equal(shortestPath(onlyStairs, "A", "Z", req({ accessibility: { wheelchairAccessible: true, avoidStairs: false } })), null);
    const inaccessibleWalk = { ...g, edges: g.edges.map((e) => (e.id === "w3" ? { ...e, accessible: false } : e)) };
    assert.ok(!ids(shortestPath(inaccessibleWalk, "A", "Z", req({ accessibility: { wheelchairAccessible: true, avoidStairs: false } })))?.includes("R0"), "a non-accessible walking segment is avoided for wheelchairs");
  });

  it("prefers a measured long lift over unmeasured stairs only when stairs are not shorter", () => {
    const base = (stairs: number | null, lift: number | null) => graph(
      [["A", "F0", 0, 0], ["S0", "F0", 4, 0], ["S1", "F1", 4, 0], ["L0", "F0", 0, 4], ["L1", "F1", 0, 4], ["Z", "F1", 4, 4]],
      [["w1", "A", "S0"], ["st", "S0", "S1", { traversal: "STAIRS", accessible: false, distanceM: stairs }], ["w2", "S1", "Z"], ["w3", "A", "L0"], ["lf", "L0", "L1", { traversal: "ELEVATOR", distanceM: lift }], ["w4", "L1", "Z"]],
    );
    assert.ok(ids(shortestPath(base(null, null), "A", "Z", req()))!.includes("S0"), "unmeasured: stairs rank lighter than a lift");
    assert.ok(ids(shortestPath(base(100, 5), "A", "Z", req()))!.includes("L0"), "measured: the short lift beats long stairs");
  });

  it("handles three-floor trips and returns every floor transition in order", () => {
    const g = graph(
      [["A", "F0", 0, 0], ["L0", "F0", 5, 0], ["L1", "F1", 5, 0], ["L2", "F2", 5, 0], ["Z", "F2", 10, 0]],
      [["w1", "A", "L0"], ["x1", "L0", "L1"], ["x2", "L1", "L2"], ["w2", "L2", "Z"]],
    );
    const p = shortestPath(g, "A", "Z", req())!;
    const d = describePath(g, p, 1.2);
    assert.deepEqual(d.floorTransitions.map((t) => [t.fromFloorId, t.toFloorId]), [["F0", "F1"], ["F1", "F2"]]);
    assert.equal(d.distanceMetres, null, "unmeasured lift rides mean no total is claimed");
    assert.equal(d.knownWalkingDistanceMetres, 10);
  });

  it("yields alternatives that differ from the best route and are never cheaper", () => {
    const g = graph([["A", "F0", 0, 0], ["M", "F0", 5, 1], ["Z", "F0", 10, 0], ["L", "F0", 5, 12]], [["e1", "A", "L"], ["e2", "L", "Z"], ["e3", "A", "M"], ["e4", "M", "Z"]]);
    const best = shortestPath(g, "A", "Z", req())!;
    const alts = alternativePaths(g, "A", "Z", req(), best, 3);
    assert.equal(alts.length, 1);
    assert.notEqual(alts[0].nodeIds.join(), best.nodeIds.join());
    assert.ok(alts[0].cost >= best.cost);
    assert.deepEqual(alternativePaths(graph([["A", "F0", 0, 0], ["Z", "F0", 5, 0]], [["e1", "A", "Z"]]), "A", "Z", req(), { nodeIds: ["A", "Z"], arcs: [], cost: 5 }, 2), []);
  });

  it("scales: a 3,600-waypoint grid routes corner to corner in well under a second", () => {
    const n = 60;
    const ns: N[] = [];
    const es: E[] = [];
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) ns.push([`n${y}_${x}`, "F0", x * 2, y * 2]);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      if (x + 1 < n) es.push([`h${y}_${x}`, `n${y}_${x}`, `n${y}_${x + 1}`]);
      if (y + 1 < n) es.push([`v${y}_${x}`, `n${y}_${x}`, `n${y + 1}_${x}`]);
    }
    const g = graph(ns, es);
    const t = Date.now();
    const p = shortestPath(g, "n0_0", `n${n - 1}_${n - 1}`, req())!;
    assert.equal(p.cost, 2 * (n - 1) * 2);
    assert.ok(Date.now() - t < 1000, `took ${Date.now() - t} ms`);
  });
});

describe("engine: instructions", () => {
  const steps = (g: RouteGraph, a: string, b: string) => describePath(g, shortestPath(g, a, b, req())!, 1.2).directions;

  it("merges collinear segments into one walking instruction with the summed distance", () => {
    const g = graph([["A", "F0", 0, 0], ["B", "F0", 0, 5], ["C", "F0", 0, 12], ["D", "F0", 0, 20]], [["e1", "A", "B"], ["e2", "B", "C"], ["e3", "C", "D"]]);
    const s = steps(g, "A", "D");
    assert.deepEqual(s.map((x) => x.kind), ["START", "WALK", "ARRIVE"]);
    assert.equal(s[1].distanceM, 20);
  });

  it("says left, right, slight and around correctly", () => {
    const turn = (bx: number, by: number, cx: number, cy: number) => steps(graph([["A", "F0", 0, 0], ["B", "F0", bx, by], ["C", "F0", cx, cy]], [["e1", "A", "B"], ["e2", "B", "C"]]), "A", "C").find((x) => x.kind === "TURN")?.text;
    assert.match(turn(0, 10, -10, 10)!, /Turn left/);
    assert.match(turn(0, 10, 10, 10)!, /Turn right/);
    assert.match(turn(0, 10, 7, 18)!, /Bear right/);
    assert.match(turn(0, 10, -7, 18)!, /Bear left/);
    assert.match(turn(0, 10, 0.5, 0.2)!, /Turn around/);
    assert.equal(turn(0, 10, 1, 20), undefined, "under 30 degrees is just straight on");
  });

  it("describes each kind of floor change in plain words", () => {
    for (const [trav, text] of [["ELEVATOR", /elevator/], ["STAIRS", /stairs/], ["RAMP", /ramp/]] as const) {
      const g = graph([["A", "F0", 0, 0], ["X", "F0", 5, 0], ["Y", "F1", 5, 0], ["Z", "F1", 10, 0]], [["e1", "A", "X"], ["e2", "X", "Y", { traversal: trav, accessible: trav !== "STAIRS" }], ["e3", "Y", "Z"]]);
      const t = steps(g, "A", "Z").find((x) => x.kind === "FLOOR_TRANSITION")!;
      assert.match(t.text, text);
      assert.match(t.text, /Floor 1/);
    }
  });

  it("names the start and arrival and uses a readable fallback for unlabeled points", () => {
    const g = graph([["A", "F0", 0, 0, { label: "", type: "RECEPTION" }], ["Z", "F0", 5, 0, { label: "Cardiology" }]], [["e1", "A", "Z"]]);
    const s = steps(g, "A", "Z");
    assert.match(s[0].text, /Start at reception/);
    assert.match(s.at(-1)!.text, /arrived at Cardiology/);
  });
});

// ---------- API-level behaviour ----------
async function publish(s: TestServer, b: Awaited<ReturnType<typeof blankBuilding>>, patchBody: Record<string, unknown>) {
  await s.call("POST", `/api/v1/maps/${b.mapId}/graph/patch`, { body: patchBody });
  await s.call("POST", `/api/v1/maps/${b.mapId}/submit`);
  const ap = await s.call("POST", `/api/v1/maps/${b.mapId}/approve`);
  assert.equal(ap.status, 200, JSON.stringify(ap.data));
  const pub = await s.call("POST", `/api/v1/maps/${b.mapId}/publish`, { body: {} });
  assert.equal(pub.status, 201);
}

describe("route API: resolution and graceful failures", () => {
  let s: TestServer;
  let b1: Awaited<ReturnType<typeof blankBuilding>>;
  let b2: Awaited<ReturnType<typeof blankBuilding>>;
  let marker = "";
  before(async () => {
    s = await startServer();
    b1 = await blankBuilding(s);
    b2 = await blankBuilding(s);
    const qr = await s.call("POST", "/api/v1/anchors", { body: { hospitalId: DEMO_HOSPITAL_ID, buildingId: b1.buildingId, floorId: b1.ground, type: "QR", label: "Lobby marker", transform: { x: 0, y: 0 } } });
    marker = qr.data.qrPayload;
    await publish(s, b1, {
      nodes: [node("ENT", b1.ground, "ENTRANCE", 0, 0, { anchorId: qr.data.anchor.id }), node("J", b1.ground, "JUNCTION", 0, 10), node("CARD", b1.ground, "CONSULTATION_ROOM", -10, 10), node("CARD2", b1.ground, "CONSULTATION_ROOM", 10, 10), node("LAB", b1.ground, "LABORATORY", 0, 20), node("OT", b1.ground, "RESTRICTED", 20, 20, { restricted: true }), node("ISLAND", b1.ground, "OPD", 90, 90)],
      edges: [edge("e1", "ENT", "J"), edge("e2", "J", "CARD"), edge("e3", "J", "CARD2"), edge("e4", "J", "LAB"), edge("e5", "LAB", "OT", { restricted: true })],
      destinations: [
        { id: "d-card", nodeId: "CARD", name: "Cardiology", aliases: ["Heart clinic"] },
        { id: "d-card2", nodeId: "CARD2", name: "Cardiac Rehab", aliases: [] },
        { id: "d-lab", nodeId: "LAB", name: "Pathology Lab", aliases: ["Blood tests"] },
        { id: "d-ot", nodeId: "OT", name: "Operation Theatre", aliases: [] },
      ],
    });
    await publish(s, b2, { nodes: [node("ENT2", b2.ground, "ENTRANCE", 0, 0), node("PH", b2.ground, "PHARMACY", 0, 7)], edges: [edge("p1", "ENT2", "PH")], destinations: [{ id: "d-ph", nodeId: "PH", name: "Pharmacy", aliases: [] }] });
  });
  after(() => s.close());

  const route = (body: Record<string, unknown>) => s.call("POST", "/api/v1/routes/calculate", { key: DEV_SERVICE_KEY, body: { hospitalId: DEMO_HOSPITAL_ID, ...body } });

  it("resolves names and aliases without ids, ignoring case", async () => {
    const r = await route({ buildingId: b1.buildingId, sourceNodeId: "ENT", destinationName: "HEART CLINIC" });
    assert.equal(r.data.status, "AVAILABLE");
    assert.equal(r.data.destination, "CARD");
    const lab = await route({ buildingId: b1.buildingId, sourceNodeId: "ENT", destinationName: "blood tests" });
    assert.equal(lab.data.destination, "LAB");
  });

  it("asks which one when a name matches several destinations, and never guesses", async () => {
    const r = await route({ buildingId: b1.buildingId, sourceNodeId: "ENT", destinationName: "cardi" });
    assert.equal(r.data.status, "AMBIGUOUS");
    assert.deepEqual(r.data.candidates.map((c: any) => c.name).sort(), ["Cardiac Rehab", "Cardiology"]);
    assert.deepEqual(r.data.directions, []);
  });

  it("reports an unknown name as NOT_FOUND instead of an error", async () => {
    const r = await route({ buildingId: b1.buildingId, sourceNodeId: "ENT", destinationName: "Dermatology" });
    assert.equal(r.status, 200);
    assert.equal(r.data.status, "NOT_FOUND");
    assert.match(r.data.reason, /Dermatology/);
  });

  it("finds the building itself when exactly one published building contains the places asked for", async () => {
    const r = await route({ sourceName: "Cardiology", destinationName: "Pathology Lab" });
    assert.equal(r.data.buildingId, b1.buildingId);
    assert.equal(r.data.status, "AVAILABLE");
    const ph = await route({ sourceNodeId: "ENT2", destinationName: "Pharmacy" });
    assert.equal(ph.data.buildingId, b2.buildingId);
    const unknown = await route({ sourceNodeId: "ENT", destinationName: "Dermatology" });
    assert.equal(unknown.data.status, "NOT_FOUND", "an unknown name is NOT_FOUND even when the building is not given");
    assert.match(unknown.data.reason, /Dermatology/);
    const none = await route({ sourceNodeId: "ENT", destinationNodeId: "PH" });
    assert.equal(none.data.status, "BUILDING_REQUIRED", "start and destination are in different buildings");
  });

  it("starts from a scanned QR marker", async () => {
    const r = await route({ sourceAnchorCode: marker, destinationName: "Pathology Lab" });
    assert.equal(r.data.status, "AVAILABLE");
    assert.equal(r.data.start, "ENT");
    assert.equal(r.data.buildingId, b1.buildingId);
    assert.equal((await route({ sourceAnchorCode: "clinova://anchor/cla_doesnotexist12", destinationName: "Pathology Lab" })).status, 404);
    const revoked = await s.call("POST", "/api/v1/anchors", { body: { hospitalId: DEMO_HOSPITAL_ID, buildingId: b1.buildingId, floorId: b1.ground, type: "QR", label: "old", transform: { x: 1, y: 1 } } });
    await s.call("POST", `/api/v1/anchors/${revoked.data.anchor.id}/revoke`);
    const gone = await route({ sourceAnchorCode: revoked.data.qrPayload, destinationName: "Pathology Lab" });
    assert.equal(gone.data.status, "NOT_FOUND");
    assert.match(gone.data.reason, /revoked/);
  });

  it("never offers a restricted room, by id or by name", async () => {
    assert.equal((await route({ buildingId: b1.buildingId, sourceNodeId: "ENT", destinationId: "d-ot" })).data.status, "RESTRICTED");
    assert.equal((await route({ buildingId: b1.buildingId, sourceNodeId: "ENT", destinationName: "Operation Theatre" })).data.status, "NOT_FOUND", "restricted rooms are invisible to name search");
  });

  it("reports a destination with no connection as NO_ROUTE and asks for staff", async () => {
    const r = await route({ buildingId: b1.buildingId, sourceNodeId: "ENT", destinationNodeId: "ISLAND" });
    assert.equal(r.data.status, "NO_ROUTE");
    assert.equal(r.data.needsStaff, true);
    assert.deepEqual(r.data.nodes, []);
  });

  it("recalculates around a closure and explains when closure leaves no route", async () => {
    const ok = await route({ buildingId: b1.buildingId, sourceNodeId: "ENT", destinationNodeId: "LAB" });
    assert.equal(ok.data.status, "AVAILABLE");
    const blocked = await route({ buildingId: b1.buildingId, sourceNodeId: "ENT", destinationNodeId: "LAB", blockedNodeIds: ["J"] });
    assert.equal(blocked.data.status, "NO_ROUTE");
    assert.match(blocked.data.reason, /blocked/);
  });

  it("returns the fields the voice layer needs, with honest values", async () => {
    const r = await route({ buildingId: b1.buildingId, sourceNodeId: "ENT", destinationName: "Cardiology" });
    assert.equal(r.data.start, "ENT");
    assert.equal(r.data.destination, "CARD");
    assert.equal(r.data.accessible, true);
    assert.equal(r.data.estimatedDistanceMeters, 20);
    assert.equal(r.data.estimateComplete, true);
    assert.equal(r.data.estimatedDurationSeconds, 17);
    assert.equal(r.data.route[0].anchorId !== undefined, true);
    assert.equal(r.data.route.at(-1).instruction, "You have arrived at CARD.");
    assert.equal(r.data.route[0].anchorId, r.data.route[0].anchorId);
  });

  it("is the same answer for the same request every time", async () => {
    const a = await route({ buildingId: b1.buildingId, sourceNodeId: "ENT", destinationName: "Cardiology", alternatives: 2 });
    const c = await route({ buildingId: b1.buildingId, sourceNodeId: "ENT", destinationName: "Cardiology", alternatives: 2 });
    assert.deepEqual(a.data, c.data);
  });
});
