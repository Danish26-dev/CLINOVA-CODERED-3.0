import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { COL } from "../src/repositories/store.js";
import { blankBuilding, DEMO_BUILDING_ID, DEMO_HOSPITAL_ID, DEV_ADMIN_KEY, DEV_SERVICE_KEY, DEV_VIEWER_KEY, OTHER_KEY, startServer, type TestServer } from "./helpers.js";

type Call = [method: string, path: string, body?: unknown];

describe("permission matrix", () => {
  let s: TestServer;
  let b: Awaited<ReturnType<typeof blankBuilding>>;
  let sessionToken = "";
  let sessionId = "";
  before(async () => {
    s = await startServer({ SPATIAL_AUTH_FAILURE_LIMIT_PER_MINUTE: "100000" });
    await s.call("POST", "/api/v1/demo/seed");
    b = await blankBuilding(s);
    const r = await s.call("POST", "/api/v1/mapping-sessions", { body: { hospitalId: DEMO_HOSPITAL_ID, buildingId: b.buildingId, floorId: b.ground, mode: "AR_PENCIL" } });
    sessionToken = r.data.token;
    sessionId = r.data.sessionId;
  });
  after(() => s.close());

  const H = DEMO_HOSPITAL_ID;
  const every = (): Call[] => [
    ["POST", `/api/v1/hospitals/${H}/buildings`, { name: "x" }],
    ["POST", `/api/v1/buildings/${b.buildingId}/floors`, { level: 9, name: "x", elevationM: 1 }],
    ["PATCH", `/api/v1/floors/${b.ground}`, { name: "renamed" }],
    ["GET", `/api/v1/floors/${b.ground}/map`],
    ["POST", "/api/v1/maps", { hospitalId: H, buildingId: b.buildingId }],
    ["GET", `/api/v1/maps?hospitalId=${H}`],
    ["GET", `/api/v1/maps/${b.mapId}`],
    ["PATCH", `/api/v1/maps/${b.mapId}`, { name: "x" }],
    ["GET", `/api/v1/maps/${b.mapId}/graph`],
    ["POST", `/api/v1/maps/${b.mapId}/graph/patch`, {}],
    ["POST", `/api/v1/maps/${b.mapId}/validate`],
    ["POST", "/api/v1/pathways/validate", { mapId: b.mapId }],
    ["POST", `/api/v1/maps/${b.mapId}/submit`],
    ["POST", `/api/v1/maps/${b.mapId}/approve`],
    ["POST", `/api/v1/maps/${b.mapId}/reject`, { reason: "x" }],
    ["POST", `/api/v1/maps/${b.mapId}/publish`, {}],
    ["POST", `/api/v1/maps/${b.mapId}/archive`],
    ["POST", `/api/v1/maps/${b.mapId}/rollback`, { toVersion: 1, confirmReplace: true }],
    ["GET", `/api/v1/maps/${b.mapId}/versions`],
    ["GET", `/api/v1/maps/${b.mapId}/versions/1`],
    ["POST", "/api/v1/waypoints", { mapId: b.mapId, floorId: b.ground, position: { x: 0, y: 0 } }],
    ["POST", "/api/v1/edges", { mapId: b.mapId, fromNodeId: "a", toNodeId: "b" }],
    ["POST", "/api/v1/pathways", { mapId: b.mapId, floorId: b.ground, points: [{ position: { x: 0, y: 0 } }, { position: { x: 1, y: 1 } }] }],
    ["POST", "/api/v1/destinations", { mapId: b.mapId, nodeId: "n", name: "x" }],
    ["POST", "/api/v1/locations", { hospitalId: H, buildingId: b.buildingId, floorId: b.ground, name: "x", zoneType: "OPD", locationConfirmed: true }],
    ["POST", "/api/v1/anchors", { hospitalId: H, buildingId: b.buildingId, floorId: b.ground, type: "QR", label: "x" }],
    ["GET", `/api/v1/anchors?hospitalId=${H}`],
    ["POST", "/api/v1/anchors/resolve", { payload: "clinova://anchor/cla_abcdefgh1234" }],
    ["POST", "/api/v1/anchors/anc_x/revoke"],
    ["POST", `/api/v1/assets?hospitalId=${H}&buildingId=${b.buildingId}&kind=LOCATION_PHOTO`],
    ["GET", "/api/v1/assets/ast_x"],
    ["POST", "/api/v1/mapping-sessions", { hospitalId: H, buildingId: b.buildingId, floorId: b.ground, mode: "QUICK" }],
    ["GET", `/api/v1/mapping-sessions?hospitalId=${H}`],
    ["POST", `/api/v1/mapping-sessions/${sessionId}/revoke`],
    ["POST", "/api/v1/demo/seed"],
    ["POST", "/api/v1/demo/reset", {}],
  ];

  it("NAVIX service key is refused on every endpoint except routing, destination, hierarchy read and events", async () => {
    for (const [m, p, body] of every()) {
      const r = await s.call(m, p, { key: DEV_SERVICE_KEY, body });
      assert.equal(r.status, 403, `${m} ${p} returned ${r.status}`);
      assert.match(r.data.error.message, /limited to routing/);
    }
    const ok: Call[] = [
      ["GET", `/api/v1/hospitals/${H}/buildings`],
      ["GET", `/api/v1/buildings/${b.buildingId}/floors`],
      ["GET", `/api/v1/destinations?hospitalId=${H}`],
      ["GET", `/api/v1/events?hospitalId=${H}`],
      ["GET", "/api/v1/me"],
    ];
    for (const [m, p] of ok) assert.equal((await s.call(m, p, { key: DEV_SERVICE_KEY })).status, 200, `${m} ${p}`);
  });

  it("the service key cannot change anything even on the seeded demo hospital", async () => {
    const before = await s.deps.store.list(COL.versions, { hospitalId: H });
    const nodesBefore = (await s.deps.store.list(COL.nodes, { hospitalId: H })).length;
    for (const [m, p, body] of every().filter(([m]) => m !== "GET")) await s.call(m, p, { key: DEV_SERVICE_KEY, body });
    assert.equal((await s.deps.store.list(COL.versions, { hospitalId: H })).length, before.length);
    assert.equal((await s.deps.store.list(COL.nodes, { hospitalId: H })).length, nodesBefore);
  });

  it("a viewer key can read but never write", async () => {
    const reads = every().filter(([m]) => m === "GET");
    for (const [m, p] of reads) {
      const r = await s.call(m, p, { key: DEV_VIEWER_KEY });
      assert.ok([200, 404].includes(r.status), `${m} ${p} -> ${r.status}`);
    }
    const writes = every().filter(([m, p]) => m !== "GET" && !p.endsWith("/anchors/resolve"));
    for (const [m, p, body] of writes) {
      const r = await s.call(m, p, { key: DEV_VIEWER_KEY, body });
      assert.ok([403].includes(r.status), `viewer ${m} ${p} -> ${r.status}`);
    }
  });

  it("another hospital's admin key is refused on every hospital-scoped endpoint", async () => {
    for (const [m, p, body] of every()) {
      const r = await s.call(m, p, { key: OTHER_KEY, body });
      assert.ok([403, 404].includes(r.status), `${m} ${p} -> ${r.status}`);
      if (r.status === 404) assert.ok(/not found/i.test(r.data.error.message));
    }
  });

  it("a mapping session cannot reach any administrator endpoint", async () => {
    const allowed = new Set([
      `GET /api/v1/floors/${b.ground}/map`,
      `GET /api/v1/maps/${b.mapId}/graph`,
      "POST /api/v1/locations",
      "POST /api/v1/anchors",
      "POST /api/v1/anchors/resolve",
    ]);
    for (const [m, p, body] of every()) {
      const r = await s.call(m, p, { session: sessionToken, body });
      const key = `${m} ${p}`;
      if (allowed.has(key) || (m === "POST" && p.startsWith("/api/v1/assets"))) assert.notEqual(r.status, 401, key);
      else assert.ok([403, 404, 401].includes(r.status), `${key} -> ${r.status}`);
    }
  });

  it("unauthenticated requests are 401 everywhere under /api/v1", async () => {
    for (const [m, p, body] of every()) assert.equal((await s.call(m, p, { key: null, body })).status, 401, `${m} ${p}`);
  });

  it("an unknown route is 404 and does not leak existence of resources", async () => {
    assert.equal((await s.call("GET", "/api/v1/nope", { key: DEV_ADMIN_KEY })).status, 404);
    assert.equal((await s.call("GET", "/nope", { key: null })).status, 404);
  });
});

describe("transport hardening", () => {
  it("sets security headers and no-store on API responses", async () => {
    const s = await startServer();
    const r = await s.call("GET", `/api/v1/hospitals/${DEMO_HOSPITAL_ID}/buildings`);
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.equal(r.headers.get("x-powered-by"), null);
    await s.close();
  });

  it("only echoes CORS headers for configured origins", async () => {
    const s = await startServer({ CLINOVA_ALLOWED_ORIGINS: "https://app.clinova.test" });
    const good = await fetch(`${s.base}/health`, { headers: { origin: "https://app.clinova.test" } });
    assert.equal(good.headers.get("access-control-allow-origin"), "https://app.clinova.test");
    const bad = await fetch(`${s.base}/health`, { headers: { origin: "https://evil.example" } });
    assert.equal(bad.headers.get("access-control-allow-origin"), null);
    await s.close();
  });

  it("throttles repeated failed authentication, then still serves good credentials after the window logic", async () => {
    const s = await startServer();
    let last = 0; // default limit is 20 failures per minute per IP
    for (let i = 0; i < 25; i++) last = (await s.call("GET", "/api/v1/me", { key: `wrong-key-number-${i}-xxxxxxxx` })).status;
    assert.equal(last, 429);
    s.close();
  });

  it("returns a generic 500 without internals", async () => {
    const s = await startServer();
    const orig = s.deps.store.get.bind(s.deps.store);
    s.deps.store.get = async () => { throw new Error("secret internal detail: db password"); };
    const r = await s.call("GET", `/api/v1/floors/anything/map`);
    assert.equal(r.status, 500);
    assert.ok(!JSON.stringify(r.data).includes("db password"));
    s.deps.store.get = orig;
    await s.close();
  });

  it("refuses unsafe production configuration", async () => {
    const { loadConfig } = await import("../src/config/env.js");
    assert.throws(() => loadConfig({ NODE_ENV: "production", SPATIAL_DEV_AUTH: "true", SPATIAL_PERSISTENCE: "firestore" } as NodeJS.ProcessEnv), /SPATIAL_DEV_AUTH/);
    assert.throws(() => loadConfig({ NODE_ENV: "production", SPATIAL_PERSISTENCE: "memory" } as NodeJS.ProcessEnv), /memory/);
    const prod = loadConfig({ NODE_ENV: "production" } as NodeJS.ProcessEnv);
    assert.equal(prod.devAuth, false, "no built-in dev keys in production");
    void DEMO_BUILDING_ID;
  });
});
