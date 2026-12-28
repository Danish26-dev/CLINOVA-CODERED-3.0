import assert from "node:assert/strict";
import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { COL } from "../src/repositories/store.js";
import { MAX_ATTEMPTS, type OutboxRecord } from "../src/services/events.js";
import { blankBuilding, DEMO_HOSPITAL_ID, DEV_SERVICE_KEY, edge, node, startServer, type TestServer } from "./helpers.js";

const SECRET = "test-webhook-secret-0123456789";
const TOKEN = "test-webhook-bearer-token";

interface Received { eventId: string; type: string; attempt: number; sigOk: boolean; bearerOk: boolean; body: any; ts: number }

/** A stand-in for the core backend's receiver: verifies the signature, dedupes on event id, can be told to fail. */
function receiver() {
  const received: Received[] = [];
  const seen = new Set<string>();
  const mode = { next: [] as number[] };
  const processed: string[] = [];
  const server: Server = createServer(async (req: IncomingMessage, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString();
    const ts = Number(req.headers["x-clinova-timestamp"]);
    const sig = String(req.headers["x-clinova-signature"] ?? "");
    const expect = `v1=${createHmac("sha256", SECRET).update(`${ts}.${raw}`).digest("hex")}`;
    const sigOk = sig.length === expect.length && timingSafeEqual(Buffer.from(sig), Buffer.from(expect)) && Math.abs(Date.now() / 1000 - ts) < 300;
    const bearerOk = req.headers.authorization === `Bearer ${TOKEN}`;
    const body = JSON.parse(raw);
    received.push({ eventId: String(req.headers["x-clinova-event-id"]), type: String(req.headers["x-clinova-event-type"]), attempt: Number(req.headers["x-clinova-delivery-attempt"]), sigOk, bearerOk, body, ts });
    if (!sigOk || !bearerOk) { res.statusCode = 401; return res.end(); }
    const forced = mode.next.shift();
    if (forced) { res.statusCode = forced; return res.end(); }
    // Idempotent processing: the second delivery of the same event id is acknowledged and ignored.
    if (!seen.has(body.eventId)) { seen.add(body.eventId); processed.push(body.eventId); }
    res.statusCode = 204;
    res.end();
  });
  return new Promise<{ url: string; received: Received[]; processed: string[]; mode: typeof mode; close: () => Promise<void> }>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/hooks/spatial`, received, processed, mode, close: () => new Promise<void>((r) => server.close(() => r())) })),
  );
}

describe("webhook delivery", () => {
  let hook: Awaited<ReturnType<typeof receiver>>;
  let s: TestServer;
  before(async () => {
    hook = await receiver();
    s = await startServer({ SPATIAL_EVENT_WEBHOOK_URL: hook.url, SPATIAL_EVENT_WEBHOOK_SECRET: SECRET, SPATIAL_EVENT_WEBHOOK_TOKEN: TOKEN });
  });
  after(async () => { await s.close(); await hook.close(); });

  const outbox = (id: string) => s.deps.store.get<OutboxRecord>(COL.events, id);

  it("delivers every lifecycle event once, signed, with unique event ids", async () => {
    const b = await blankBuilding(s);
    await s.call("POST", `/api/v1/maps/${b.mapId}/graph/patch`, { body: { nodes: [node("A", b.ground, "ENTRANCE", 0, 0), node("B", b.ground, "OPD", 0, 6)], edges: [edge("e1", "A", "B")], destinations: [{ id: "d1", nodeId: "B", name: "OPD" }] } });
    await s.call("POST", `/api/v1/maps/${b.mapId}/validate`);
    await s.call("POST", `/api/v1/maps/${b.mapId}/submit`);
    await s.call("POST", `/api/v1/maps/${b.mapId}/approve`);
    await s.call("POST", `/api/v1/maps/${b.mapId}/publish`, { body: {} });
    const mine = hook.received.filter((r) => r.body.buildingId === b.buildingId);
    const types = mine.map((r) => r.type);
    for (const t of ["spatial.map.created", "spatial.pathway.updated", "spatial.route.validated", "spatial.route.approved", "spatial.route.published"]) assert.ok(types.includes(t), `missing ${t} in ${types.join(",")}`);
    assert.ok(mine.every((r) => r.sigOk && r.bearerOk), "every request is signed and carries the bearer token");
    assert.equal(new Set(mine.map((r) => r.eventId)).size, mine.length, "event ids are unique");
    assert.ok(mine.every((r) => r.body.version === 1 && r.body.source === "clinova-spatial-service" && r.body.hospitalId === DEMO_HOSPITAL_ID));
    for (const r of mine) assert.equal((await outbox(r.eventId))!.deliveryStatus, "DELIVERED");
    assert.ok(!JSON.stringify(mine).match(/tokenHash|dev-admin-key|x-mapping-token/), "no secrets in event payloads");
  });

  it("reports a completed mapping session", async () => {
    const b = await blankBuilding(s);
    const r = await s.call("POST", "/api/v1/mapping-sessions", { body: { hospitalId: DEMO_HOSPITAL_ID, buildingId: b.buildingId, floorId: b.ground, mode: "AR_PENCIL" } });
    const data = { nodes: [{ id: "n1", floorId: b.ground, type: "ENTRANCE", position: { x: 0, y: 0 } }], edges: [], destinations: [] };
    await s.call("PUT", `/api/v1/mapping-sessions/${r.data.sessionId}/draft`, { session: r.data.token, body: { baseRevision: 0, data } });
    await s.call("POST", `/api/v1/mapping-sessions/${r.data.sessionId}/submit`, { session: r.data.token });
    const ev = hook.received.find((x) => x.type === "spatial.mapping.submitted" && x.body.payload.sessionId === r.data.sessionId);
    assert.ok(ev, "spatial.mapping.submitted delivered");
    assert.ok(!JSON.stringify(ev).includes(r.data.token), "the mapping token never leaves the service");
  });

  it("retries a failing receiver with the same event id and increasing attempt numbers, and the receiver can deduplicate", async () => {
    hook.mode.next.push(503, 500);
    const before = hook.received.length;
    const b = await blankBuilding(s);
    const created = hook.received.slice(before).find((r) => r.type === "spatial.map.created" && r.body.buildingId === b.buildingId)!;
    assert.equal(created.attempt, 1);
    let rec = (await outbox(created.eventId))!;
    assert.equal(rec.deliveryStatus, "PENDING");
    assert.equal(rec.delivery.attempts, 1);
    assert.equal(rec.delivery.lastStatusCode, 503);
    assert.ok(Date.parse(rec.delivery.nextAttemptAt) > Date.now(), "retry is scheduled in the future");

    // Not due yet: a sweep does nothing.
    assert.equal((await s.call("POST", "/api/v1/events/sweep")).data.attempted, 0);

    // Make it due (as time passing would), second failure, then success.
    await s.deps.store.set(COL.events, rec.id, { ...rec, delivery: { ...rec.delivery, nextAttemptAt: new Date(Date.now() - 1000).toISOString() } });
    let sweep = (await s.call("POST", "/api/v1/events/sweep")).data;
    assert.ok(sweep.attempted >= 1 && sweep.stillPending >= 1);
    rec = (await outbox(created.eventId))!;
    assert.equal(rec.delivery.attempts, 2);
    assert.equal(rec.delivery.lastStatusCode, 500);
    await s.deps.store.set(COL.events, rec.id, { ...rec, delivery: { ...rec.delivery, nextAttemptAt: new Date(Date.now() - 1000).toISOString() } });
    sweep = (await s.call("POST", "/api/v1/events/sweep")).data;
    assert.ok(sweep.delivered >= 1);
    rec = (await outbox(created.eventId))!;
    assert.equal(rec.deliveryStatus, "DELIVERED");
    assert.equal(rec.delivery.attempts, 3);
    const deliveries = hook.received.filter((r) => r.eventId === created.eventId);
    assert.deepEqual(deliveries.map((d) => d.attempt), [1, 2, 3]);
    assert.equal(hook.processed.filter((id) => id === created.eventId).length, 1, "processed once by an idempotent receiver");
  });

  it("does not deliver the same event twice concurrently", async () => {
    const b = await blankBuilding(s);
    const ev = hook.received.find((r) => r.type === "spatial.map.created" && r.body.buildingId === b.buildingId)!;
    const rec = (await outbox(ev.eventId))!;
    assert.equal(rec.deliveryStatus, "DELIVERED");
    const n = hook.received.filter((r) => r.eventId === ev.eventId).length;
    await Promise.all([s.deps.events.attempt(ev.eventId), s.deps.events.attempt(ev.eventId), s.deps.events.sweep()]);
    assert.equal(hook.received.filter((r) => r.eventId === ev.eventId).length, n, "delivered events are never resent");
  });

  it("marks an event FAILED on a permanent client error and after exhausting retries", async () => {
    hook.mode.next.push(400);
    const before = hook.received.length;
    const b = await blankBuilding(s);
    const created = hook.received.slice(before).find((r) => r.type === "spatial.map.created" && r.body.buildingId === b.buildingId)!;
    const rec = (await outbox(created.eventId))!;
    assert.equal(rec.deliveryStatus, "FAILED", "400 is not retried");
    assert.equal(rec.delivery.attempts, 1);

    // Retry exhaustion.
    const synthetic: OutboxRecord = { ...rec, id: "evt_exhaust", deliveryStatus: "PENDING", event: { ...rec.event, eventId: "evt_exhaust" }, delivery: { status: "PENDING", attempts: MAX_ATTEMPTS - 1, nextAttemptAt: new Date(Date.now() - 1000).toISOString() } };
    await s.deps.store.set(COL.events, synthetic.id, synthetic);
    hook.mode.next.push(500);
    await s.deps.events.attempt("evt_exhaust");
    assert.equal((await outbox("evt_exhaust"))!.deliveryStatus, "FAILED");
  });

  it("outbox and sweep are administrator-only and hospital-scoped", async () => {
    assert.equal((await s.call("GET", `/api/v1/events/outbox?hospitalId=${DEMO_HOSPITAL_ID}`, { key: DEV_SERVICE_KEY })).status, 403);
    assert.equal((await s.call("POST", "/api/v1/events/sweep", { key: DEV_SERVICE_KEY })).status, 403);
    const r = await s.call("GET", `/api/v1/events/outbox?hospitalId=${DEMO_HOSPITAL_ID}`);
    assert.equal(r.status, 200);
    assert.equal(r.data.webhookEnabled, true);
    assert.ok(r.data.events.length > 0 && r.data.events[0].eventId && r.data.events[0].status);
    assert.equal((await s.call("GET", `/api/v1/events/outbox?hospitalId=OTHER-HOSPITAL`)).status, 403);
  });

  it("a receiver that rejects the signature gets a 401 and the event stays undelivered", async () => {
    const wrong = await startServer({ SPATIAL_EVENT_WEBHOOK_URL: hook.url, SPATIAL_EVENT_WEBHOOK_SECRET: "a-different-secret-entirely-000", SPATIAL_EVENT_WEBHOOK_TOKEN: TOKEN });
    const before = hook.received.length;
    await blankBuilding(wrong);
    const first = hook.received.slice(before)[0];
    assert.equal(first.sigOk, false);
    const rec = (await wrong.deps.store.get<OutboxRecord>(COL.events, first.eventId))!;
    assert.equal(rec.deliveryStatus, "FAILED", "a 401 is a configuration error, not retried");
    await wrong.close();
  });

  it("does nothing when no webhook is configured and keeps serving events by polling", async () => {
    const plain = await startServer();
    await blankBuilding(plain);
    assert.equal((await plain.deps.store.list(COL.events, { hospitalId: DEMO_HOSPITAL_ID })).length, 0);
    assert.equal((await plain.call("POST", "/api/v1/events/sweep")).data.attempted, 0);
    const ev = await plain.call("GET", `/api/v1/events?hospitalId=${DEMO_HOSPITAL_ID}`);
    assert.ok(ev.data.events.some((e: any) => e.type === "spatial.map.created"));
    await plain.close();
  });

  it("survives an unreachable receiver without failing the API call", async () => {
    const dead = await startServer({ SPATIAL_EVENT_WEBHOOK_URL: "http://127.0.0.1:1/unreachable", SPATIAL_EVENT_WEBHOOK_SECRET: SECRET });
    const b = await blankBuilding(dead);
    assert.ok(b.mapId, "the request still succeeded");
    const rows = await dead.deps.store.list<OutboxRecord>(COL.events, { hospitalId: DEMO_HOSPITAL_ID });
    assert.ok(rows.length > 0 && rows.every((r) => r.deliveryStatus === "PENDING"));
    await dead.close();
  });

  it("requires https and a signing secret for webhooks in production", async () => {
    const { loadConfig } = await import("../src/config/env.js");
    const base = { NODE_ENV: "production", SPATIAL_PERSISTENCE: "firestore" } as NodeJS.ProcessEnv;
    assert.throws(() => loadConfig({ ...base, SPATIAL_EVENT_WEBHOOK_URL: "http://example.com/x", SPATIAL_EVENT_WEBHOOK_SECRET: "x" }), /https/);
    assert.throws(() => loadConfig({ ...base, SPATIAL_EVENT_WEBHOOK_URL: "https://example.com/x" }), /SECRET/);
    assert.ok(loadConfig({ ...base, SPATIAL_EVENT_WEBHOOK_URL: "https://example.com/x", SPATIAL_EVENT_WEBHOOK_SECRET: "x" }).eventWebhookUrl);
  });
});
