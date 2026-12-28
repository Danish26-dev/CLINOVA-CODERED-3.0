import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { COL } from "../src/repositories/store.js";
import { blankBuilding, DEMO_HOSPITAL_ID, DEV_VIEWER_KEY, OTHER_HOSPITAL, OTHER_KEY, PNG, startServer, type TestServer } from "./helpers.js";

describe("service health, auth and isolation", () => {
  let s: TestServer;
  before(async () => (s = await startServer()));
  after(() => s.close());

  it("serves /health, /api/spatial/health and /ready without credentials", async () => {
    for (const p of ["/health", "/api/spatial/health"]) {
      const r = await s.call("GET", p, { key: null });
      assert.equal(r.status, 200);
      assert.equal(r.data.status, "ok");
    }
    const ready = await s.call("GET", "/ready", { key: null });
    assert.equal(ready.status, 200);
    assert.equal(ready.data.checks.store, "ok");
  });

  it("rejects missing and wrong credentials", async () => {
    assert.equal((await s.call("GET", `/api/v1/hospitals/${DEMO_HOSPITAL_ID}/buildings`, { key: null })).status, 401);
    assert.equal((await s.call("GET", `/api/v1/hospitals/${DEMO_HOSPITAL_ID}/buildings`, { key: "nope-nope-nope-nope" })).status, 401);
  });

  it("enforces roles: a viewer cannot write", async () => {
    const r = await s.call("POST", `/api/v1/hospitals/${DEMO_HOSPITAL_ID}/buildings`, { key: DEV_VIEWER_KEY, body: { name: "X" } });
    assert.equal(r.status, 403);
  });

  it("isolates hospitals: another hospital's key cannot read or write this hospital", async () => {
    const b = await blankBuilding(s);
    assert.equal((await s.call("GET", `/api/v1/hospitals/${DEMO_HOSPITAL_ID}/buildings`, { key: OTHER_KEY })).status, 403);
    assert.equal((await s.call("GET", `/api/v1/buildings/${b.buildingId}/floors`, { key: OTHER_KEY })).status, 403);
    assert.equal((await s.call("GET", `/api/v1/maps/${b.mapId}/graph`, { key: OTHER_KEY })).status, 403);
    assert.equal((await s.call("POST", "/api/v1/waypoints", { key: OTHER_KEY, body: { mapId: b.mapId, floorId: b.ground, position: { x: 0, y: 0 } } })).status, 403);
    // And cannot create a building under a hospital it does not own.
    assert.equal((await s.call("POST", `/api/v1/hospitals/${DEMO_HOSPITAL_ID}/buildings`, { key: OTHER_KEY, body: { name: "Intruder" } })).status, 403);
  });

  it("rejects malformed bodies with a validation error", async () => {
    const r = await s.call("POST", `/api/v1/hospitals/${DEMO_HOSPITAL_ID}/buildings`, { body: { name: "" } });
    assert.equal(r.status, 400);
    assert.equal(r.data.error.code, "validation_failed");
  });
});

describe("mapping sessions", () => {
  let s: TestServer;
  let b: Awaited<ReturnType<typeof blankBuilding>>;
  before(async () => {
    s = await startServer();
    b = await blankBuilding(s);
  });
  after(() => s.close());

  const create = (body: Record<string, unknown> = {}) =>
    s.call("POST", "/api/v1/mapping-sessions", { body: { hospitalId: DEMO_HOSPITAL_ID, buildingId: b.buildingId, floorId: b.ground, mode: "AR_PENCIL", ...body } });

  it("creates a session, returns the URL once and stores only a hash", async () => {
    const r = await create();
    assert.equal(r.status, 201);
    assert.match(r.data.url, /^https:\/\/clinova\.test\/spatial-map\/msn_[a-z0-9]+\.[A-Za-z0-9_-]{40,}$/);
    assert.equal(r.data.qrData, r.data.url);
    const stored: any = await s.deps.store.get(COL.sessions, r.data.sessionId);
    assert.ok(stored.tokenHash);
    assert.ok(!JSON.stringify(stored).includes(r.data.token), "raw token must not be stored");
    assert.ok(Date.parse(r.data.expiresAt) > Date.now());
    const read = await s.call("GET", `/api/v1/mapping-sessions/${r.data.sessionId}`);
    assert.equal(read.data.session.tokenHash, undefined);
  });

  it("refuses a session for a floor outside the building or another hospital", async () => {
    assert.equal((await create({ floorId: "nope" })).status, 422);
    const o = await s.call("POST", "/api/v1/mapping-sessions", { key: OTHER_KEY, body: { hospitalId: OTHER_HOSPITAL, buildingId: b.buildingId, floorId: b.ground, mode: "QUICK" } });
    assert.equal(o.status, 404);
    const x = await s.call("POST", "/api/v1/mapping-sessions", { key: OTHER_KEY, body: { hospitalId: DEMO_HOSPITAL_ID, buildingId: b.buildingId, floorId: b.ground, mode: "QUICK" } });
    assert.equal(x.status, 403);
  });

  it("rejects an invalid token and a tampered secret", async () => {
    const r = await create();
    assert.equal((await s.call("GET", `/api/v1/mapping-sessions/${r.data.sessionId}/context`, { session: "garbage" })).status, 401);
    assert.equal((await s.call("GET", `/api/v1/mapping-sessions/${r.data.sessionId}/context`, { session: `${r.data.sessionId}.wrongsecret` })).status, 401);
    assert.equal((await s.call("GET", `/api/v1/mapping-sessions/${r.data.sessionId}/context`, { session: r.data.token })).status, 200);
  });

  it("rejects an expired session", async () => {
    const r = await create();
    const stored: any = await s.deps.store.get(COL.sessions, r.data.sessionId);
    await s.deps.store.set(COL.sessions, r.data.sessionId, { ...stored, expiresAt: new Date(Date.now() - 1000).toISOString() });
    const res = await s.call("GET", `/api/v1/mapping-sessions/${r.data.sessionId}/context`, { session: r.data.token });
    assert.equal(res.status, 410);
    assert.equal(res.data.error.code, "session_expired");
  });

  it("rejects a revoked session", async () => {
    const r = await create();
    assert.equal((await s.call("POST", `/api/v1/mapping-sessions/${r.data.sessionId}/revoke`)).status, 200);
    const res = await s.call("GET", `/api/v1/mapping-sessions/${r.data.sessionId}/context`, { session: r.data.token });
    assert.equal(res.status, 410);
    assert.equal(res.data.error.code, "session_revoked");
  });

  it("caps the session lifetime at the configured maximum", async () => {
    const r = await create({ ttlMinutes: 24 * 60 });
    assert.ok(Date.parse(r.data.expiresAt) - Date.now() <= 480 * 60_000 + 5000);
  });

  it("limits a session to its own floor and building", async () => {
    const r = await create();
    const tok = r.data.token;
    const other = await s.call("POST", "/api/v1/locations", { session: tok, body: { hospitalId: DEMO_HOSPITAL_ID, buildingId: b.buildingId, floorId: b.first, name: "Elsewhere", zoneType: "OPD", locationConfirmed: true } });
    assert.equal(other.status, 403);
    // A session can never act as an administrator.
    assert.equal((await s.call("POST", "/api/v1/mapping-sessions", { session: tok, body: { hospitalId: DEMO_HOSPITAL_ID, buildingId: b.buildingId, floorId: b.ground, mode: "QUICK" } })).status, 403);
    assert.equal((await s.call("POST", `/api/v1/maps/${b.mapId}/publish`, { session: tok, body: {} })).status, 403);
    assert.equal((await s.call("POST", `/api/v1/maps/${b.mapId}/approve`, { session: tok })).status, 403);
    // Nor read another session.
    const r2 = await create();
    assert.equal((await s.call("GET", `/api/v1/mapping-sessions/${r2.data.sessionId}`, { session: tok })).status, 403);
  });

  it("saves, resumes and detects a conflicting draft, then submits it", async () => {
    const r = await create();
    const { sessionId, token } = r.data;
    const conn = await s.call("POST", `/api/v1/mapping-sessions/${sessionId}/connect`, { session: token, body: { clientCapabilities: { webxr: false } } });
    assert.equal(conn.data.session.status, "CONNECTED");
    const data = {
      nodes: [
        { id: "n1", floorId: b.ground, type: "ENTRANCE", label: "Door", position: { x: 0, y: 0 } },
        { id: "n2", floorId: b.ground, type: "RECEPTION", label: "Desk", position: { x: 0, y: 10 } },
      ],
      edges: [{ id: "e1", fromNodeId: "n1", toNodeId: "n2" }],
      destinations: [{ id: "d1", nodeId: "n2", name: "Reception" }],
    };
    const save = await s.call("PUT", `/api/v1/mapping-sessions/${sessionId}/draft`, { session: token, body: { baseRevision: 0, data } });
    assert.equal(save.status, 200);
    assert.equal(save.data.revision, 1);
    const stale = await s.call("PUT", `/api/v1/mapping-sessions/${sessionId}/draft`, { session: token, body: { baseRevision: 0, data } });
    assert.equal(stale.status, 409);
    const resumed = await s.call("GET", `/api/v1/mapping-sessions/${sessionId}`, { session: token });
    assert.equal(resumed.data.session.draft.data.nodes.length, 2);
    const sub = await s.call("POST", `/api/v1/mapping-sessions/${sessionId}/submit`, { session: token });
    assert.equal(sub.status, 200);
    assert.equal(sub.data.map.status, "SUBMITTED");
    assert.equal(sub.data.validation.valid, true);
    const g = await s.call("GET", `/api/v1/maps/${b.mapId}/graph`);
    assert.equal(g.data.edges[0].distanceM, 10);
    // Event emitted for the core app.
    const ev = await s.call("GET", `/api/v1/events?hospitalId=${DEMO_HOSPITAL_ID}`);
    assert.ok(ev.data.events.some((e: any) => e.type === "spatial.mapping.submitted" && e.payload.sessionId === sessionId));
    assert.ok(!JSON.stringify(ev.data).includes(token), "events must not contain the token");
    // Closed after submission.
    assert.equal((await s.call("PUT", `/api/v1/mapping-sessions/${sessionId}/draft`, { session: token, body: { baseRevision: 1, data } })).status, 403);
  });

  it("refuses to submit a cross-floor draft from a single-floor link", async () => {
    const r = await create();
    const data = {
      nodes: [{ id: "a1", floorId: b.ground, type: "ELEVATOR", position: { x: 0, y: 0 } }, { id: "a2", floorId: b.first, type: "ELEVATOR", position: { x: 0, y: 0 } }],
      edges: [{ id: "ex", fromNodeId: "a1", toNodeId: "a2", traversal: "ELEVATOR" }],
    };
    await s.call("PUT", `/api/v1/mapping-sessions/${r.data.sessionId}/draft`, { session: r.data.token, body: { baseRevision: 0, data } });
    const sub = await s.call("POST", `/api/v1/mapping-sessions/${r.data.sessionId}/submit`, { session: r.data.token });
    assert.equal(sub.status, 403);
  });
});

describe("assets, quick deployment and anchors", () => {
  let s: TestServer;
  let b: Awaited<ReturnType<typeof blankBuilding>>;
  before(async () => {
    s = await startServer();
    b = await blankBuilding(s);
  });
  after(() => s.close());

  const upload = (kind: string, opts: { raw?: Buffer; contentType?: string; key?: string } = {}) =>
    s.call("POST", `/api/v1/assets?hospitalId=${DEMO_HOSPITAL_ID}&buildingId=${b.buildingId}&floorId=${b.ground}&kind=${kind}`, { raw: opts.raw ?? PNG, contentType: opts.contentType, key: opts.key });

  it("stores a photograph in the object store and its metadata in the document store", async () => {
    const r = await upload("LOCATION_PHOTO");
    assert.equal(r.status, 201);
    const meta: any = await s.deps.store.get(COL.assets, r.data.asset.id);
    assert.match(meta.objectPath, new RegExp(`^hospitals/${DEMO_HOSPITAL_ID}/buildings/${b.buildingId}/location-photos/ast_`));
    assert.ok((await s.deps.objects.get(meta.objectPath))!.bytes.equals(PNG));
    assert.ok(!JSON.stringify(meta).includes("iVBOR"), "no image data in the document");
    const back = await s.call("GET", `/api/v1/assets/${r.data.asset.id}`);
    assert.equal(back.status, 200);
    assert.ok(Buffer.from(back.data).equals(PNG));
    assert.equal((await s.call("GET", `/api/v1/assets/${r.data.asset.id}`, { key: OTHER_KEY })).status, 403);
  });

  it("rejects non-images, spoofed types and oversized files", async () => {
    assert.equal((await upload("LOCATION_PHOTO", { raw: Buffer.from("<html>not an image</html>") })).status, 422);
    assert.equal((await upload("LOCATION_PHOTO", { contentType: "image/jpeg" })).status, 422, "PNG bytes declared as JPEG");
    assert.equal((await upload("LOCATION_PHOTO", { contentType: "application/pdf", raw: PNG })).status, 415);
    const small = await startServer({ SPATIAL_MAX_UPLOAD_BYTES: "50" });
    const bb = await blankBuilding(small);
    const big = await small.call("POST", `/api/v1/assets?hospitalId=${DEMO_HOSPITAL_ID}&buildingId=${bb.buildingId}&kind=LOCATION_PHOTO`, { raw: PNG });
    assert.equal(big.status, 413);
    await small.close();
  });

  it("quick deployment requires the administrator to confirm the location; GPS denial is fine", async () => {
    const base = { hospitalId: DEMO_HOSPITAL_ID, buildingId: b.buildingId, floorId: b.ground, name: "Radiology", zoneType: "RADIOLOGY" };
    assert.equal((await s.call("POST", "/api/v1/locations", { body: base })).status, 400, "unconfirmed location");
    assert.equal((await s.call("POST", "/api/v1/locations", { body: { ...base, locationConfirmed: false } })).status, 400);
    const photo = await upload("LOCATION_PHOTO");
    const ok = await s.call("POST", "/api/v1/locations", { body: { ...base, locationConfirmed: true, gpsStatus: "DENIED", assetId: photo.data.asset.id, airgents: ["SERVIX"] } });
    assert.equal(ok.status, 201);
    assert.equal(ok.data.gpsStatus, "DENIED");
    assert.equal(ok.data.positionKnown, false);
    assert.match(ok.data.qrPayload, /^clinova:\/\/anchor\/cla_/);
    assert.ok(!ok.data.qrPayload.includes(DEMO_HOSPITAL_ID), "QR carries no hospital information");
    const g = await s.call("GET", `/api/v1/maps/${b.mapId}/graph`);
    const d = g.data.destinations.find((x: any) => x.name === "Radiology");
    assert.deepEqual(d.airgents, ["SERVIX"]);
    assert.equal(d.photoAssetId, photo.data.asset.id);
    const gpsOk = await s.call("POST", "/api/v1/locations", { body: { ...base, name: "Pharmacy", zoneType: "PHARMACY", locationConfirmed: true, gpsStatus: "CAPTURED", gps: { lat: 12.97, lng: 77.59, accuracyM: 800 } } });
    assert.equal(gpsOk.status, 201);
    assert.equal(gpsOk.data.anchor.gps.accuracyM, 800, "accuracy is stored as given and never used to infer a room");
  });

  it("registers a QR anchor, resolves it, refuses other hospitals and reports revoked anchors", async () => {
    const created = await s.call("POST", "/api/v1/anchors", { body: { hospitalId: DEMO_HOSPITAL_ID, buildingId: b.buildingId, floorId: b.first, type: "QR", label: "Lift lobby", transform: { x: 3, y: 4, headingDeg: 90 } } });
    assert.equal(created.status, 201);
    assert.equal(created.data.anchor.persistent, true);
    const payload = created.data.qrPayload as string;
    const r = await s.call("POST", "/api/v1/anchors/resolve", { body: { payload } });
    assert.equal(r.status, 200);
    assert.equal(r.data.anchor.floorId, b.first);
    assert.deepEqual(r.data.anchor.transform, { x: 3, y: 4, headingDeg: 90 });
    assert.equal(r.data.anchor.referenceLevel, "POSE");
    assert.equal((await s.call("POST", "/api/v1/anchors/resolve", { key: OTHER_KEY, body: { payload } })).status, 404);
    assert.equal((await s.call("POST", "/api/v1/anchors/resolve", { body: { payload: "clinova://anchor/cla_doesnotexist123" } })).status, 404);
    await s.call("POST", `/api/v1/anchors/${created.data.anchor.id}/revoke`);
    const gone = await s.call("POST", "/api/v1/anchors/resolve", { body: { payload } });
    assert.equal(gone.status, 410);
    assert.match(gone.data.error.message, /Re-establish/);
  });

  it("never marks camera-session, floor-relative or AR-provider anchors as persistent", async () => {
    for (const type of ["CAMERA_SESSION", "FLOOR_RELATIVE", "BUILDING_RELATIVE"]) {
      const r = await s.call("POST", "/api/v1/anchors", { body: { hospitalId: DEMO_HOSPITAL_ID, buildingId: b.buildingId, floorId: b.ground, type, label: type, transform: { x: 1, y: 1 } } });
      assert.equal(r.status, 201);
      assert.equal(r.data.anchor.persistent, false, type);
      assert.equal(r.data.anchor.qrCode, undefined);
    }
    const ar = await s.call("POST", "/api/v1/anchors", { body: { hospitalId: DEMO_HOSPITAL_ID, buildingId: b.buildingId, floorId: b.ground, type: "AR_PROVIDER", label: "cloud", provider: { name: "arcore-cloud", externalId: "x" } } });
    assert.equal(ar.data.anchor.persistent, false, "no provider adapter exists, so it is not claimed persistent");
  });

  it("writes an audit trail", async () => {
    const rows = await s.deps.store.list<any>(COL.audit, { hospitalId: DEMO_HOSPITAL_ID });
    assert.ok(rows.some((r) => r.action === "asset.upload"));
    assert.ok(rows.some((r) => r.action === "anchor.create"));
  });
});
