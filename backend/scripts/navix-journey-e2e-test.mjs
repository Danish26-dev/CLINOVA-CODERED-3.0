// End-to-end on-site journey through the CORE backend, which calls the
// deployed spatial service: ARRIVA -> NAVIX -> CONSULTA -> SERVIX -> CONTINUA.
// Also covers the spatial event receiver and Socket.IO delivery.
//
//   SMOKE_TEST_BASE_URL=... VAPI_WEBHOOK_BEARER_TOKEN=... SPATIAL_WEBHOOK_SECRET=... \
//   QR_ANCHORS_FILE=<navix-qr-anchors.json from publish-demo-hospital-map.mjs> \
//     node scripts/navix-journey-e2e-test.mjs
import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import { io } from "socket.io-client";

const BASE = process.env.SMOKE_TEST_BASE_URL || "http://localhost:8080";
const VAPI = process.env.VAPI_WEBHOOK_BEARER_TOKEN;
const HOOK = process.env.SPATIAL_WEBHOOK_SECRET;
const QR = JSON.parse(readFileSync(process.env.QR_ANCHORS_FILE, "utf8")).anchors;
if (!VAPI || !HOOK) {
  console.error("Set VAPI_WEBHOOK_BEARER_TOKEN and SPATIAL_WEBHOOK_SECRET.");
  process.exit(1);
}
const qr = (nodeId) => QR[nodeId].payload;
const run = Date.now();
const caller = { id: `navix-e2e-${run}`, customer: { number: `+9175${String(run).slice(-8)}` } };
let failures = 0;
const check = (name, pass, detail = "") => {
  console.log(`${pass ? "PASS" : "FAIL"} - ${name}${detail ? ` (${detail})` : ""}`);
  if (!pass) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function http(method, path, { body, headers = {} } = {}) {
  const r = await fetch(`${BASE}${path}`, { method, headers: { "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
}
const vapi = (message) => http("POST", "/api/vapi/webhook", { body: { message }, headers: { Authorization: `Bearer ${VAPI}` } });
const tool = async (name, args) => (await vapi({ type: "tool-calls", call: caller, toolCallList: [{ id: `tc-${name}-${run}-${Math.random().toString(36).slice(2, 6)}`, type: "function", function: { name, arguments: args } }] })).body?.results?.[0];
let TOKEN = "";
const patient = (method, path, body, token = TOKEN) => http(method, `/api${path}`, { body, headers: { "x-journey-token": token } });
const staff = (method, path, body) => http(method, `/api${path}`, { body });
const transitions = (j) => (j?.navigation?.floorTransitions ?? []).map((t) => t.traversal);

function weekday(offset) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  while (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

async function main() {
  // ---- live dashboard socket in the hospital room ----
  const socket = io(BASE, { transports: ["websocket"] });
  const received = [];
  for (const ev of ["clinova:journey:updated", "clinova:navix:route", "clinova:spatial:event", "clinova:escalation:created"]) socket.on(ev, (env) => received.push({ ev, env }));
  await new Promise((r) => socket.on("connect", r));
  socket.emit("hospital:subscribe", "CLN-HOSP-0001");
  await sleep(300);

  const ready = (await http("GET", "/api/ready")).body;
  check("core readiness reports the spatial service ok", ready?.spatialService === "ok", ready?.spatialService);

  // ================= booking (CLINOVA Reception tools) =================
  await vapi({ type: "status-update", status: "in-progress", call: caller });
  const date = weekday(2);
  const avail = await tool("check_appointment_availability", { department: "Cardiology", preferredDate: date });
  const slot = (avail?.result ?? "").match(/\b\d{2}:\d{2}\b/)?.[0];
  const booked = await tool("book_appointment", { department: "Cardiology", date, time: slot, patientName: "Navix Test" });
  check("Cardiology appointment booked via Reception tool", /Booking reference/.test(booked?.result ?? ""), booked?.result ?? booked?.error);
  await vapi({ type: "end-of-call-report", endedReason: "customer-ended-call", durationSeconds: 30, call: caller });
  const patientId = (await http("GET", `/api/calls/${caller.id}`)).body?.session?.patientId;
  check("patient linked from the call", !!patientId);

  // ================= navigation link =================
  const link = await staff("POST", `/journeys/${encodeURIComponent(patientId)}/navigation-link`);
  TOKEN = link.body?.token ?? "";
  check("staff issues a patient navigation link", link.status === 201 && link.body?.path?.startsWith("/patient/navigate/"));
  check("navigation endpoints reject a missing token", (await patient("GET", "/patient-journey", null, "")).status === 401);
  check("navigation endpoints reject a forged token", (await patient("GET", "/patient-journey", null, `${TOKEN.split(".")[0]}.forged-secret`)).status === 401);
  const start = (await patient("GET", "/patient-journey")).body;
  check("patient sees their appointment", start?.appointment?.departmentId === "Cardiology" && start?.journey?.currentStage === "appointment");
  check("token hash is never returned", start?.journey && !("navigationTokenHash" in start.journey));

  // ================= 1-2. ARRIVA: geofence is NOT arrival =================
  const geo = (await patient("POST", "/patient-journey/geofence", { source: "DEMO_SIMULATION" })).body?.journey;
  check("geofence entry recorded by ARRIVA", geo?.activeAgent === "ARRIVA" && geo?.arrival?.status === "NEAR_HOSPITAL");
  check("geofence entry does not count as arrival", geo?.currentStage === "appointment" && geo?.arrival?.status !== "CONFIRMED" && !geo?.navigation);
  check("handoff refused before confirmed arrival", (await staff("POST", `/journeys/${encodeURIComponent(patientId)}/handoff`, { to: "SERVIX" })).status === 409);

  // ================= 3. arrival must be at an ARRIVA anchor =================
  const wrongPoint = await patient("POST", "/patient-journey/arrive", { qrPayload: qr("F-CARDIOLOGY") });
  check("department QR cannot confirm arrival", wrongPoint.status === 422 && wrongPoint.body?.error === "not_an_arrival_point");
  const forged = await patient("POST", "/patient-journey/arrive", { qrPayload: "clinova://anchor/cla_forged00000000" });
  check("unknown QR anchor rejected", forged.status === 404);
  check("non-CLINOVA QR rejected by validation", (await patient("POST", "/patient-journey/arrive", { qrPayload: "https://evil.example/x" })).status === 400);

  // ================= 4-5. arrival confirmed -> NAVIX route =================
  const arrived = (await patient("POST", "/patient-journey/arrive", { qrPayload: qr("G-ENTRANCE") })).body?.journey;
  check("QR scan at entrance confirms arrival", arrived?.arrival?.status === "CONFIRMED" && arrived?.arrival?.confirmedBy === "QR_ANCHOR" && arrived?.currentStage === "arrival");
  check("appointment matched to the Cardiology destination", arrived?.navigation?.destinationName === "Cardiology" && arrived?.navigation?.purpose === "CONSULTATION");
  check("NAVIX route returned with directions", arrived?.activeAgent === "NAVIX" && arrived?.navigation?.status === "ROUTED" && arrived.navigation.directions.length > 2, `${arrived?.navigation?.directions?.length} steps`);
  check("route is from the published map", (arrived?.navigation?.mapVersion ?? 0) >= 1);
  check("default route takes the stairs", transitions(arrived).includes("STAIRS"), transitions(arrived).join(","));

  // ================= wheelchair-accessible routing preserved =================
  const wc = (await patient("POST", "/patient-journey/accessibility", { wheelchairAccessible: true })).body?.journey;
  check("wheelchair preference recalculates the route via the lift", wc?.navigation?.wheelchairAccessible === true && transitions(wc).includes("ELEVATOR") && !transitions(wc).includes("STAIRS"), transitions(wc).join(","));
  check("wheelchair directions never mention stairs", !(wc?.navigation?.directions ?? []).some((d) => /stairs/i.test(d.text)));

  // ================= 6. reaching the department =================
  const offRoute = await patient("POST", "/patient-journey/reached", { qrPayload: qr("F-DIAGNOSTICS") });
  check("scanning the wrong department re-routes instead of completing", offRoute.status === 409 && offRoute.body?.error === "wrong_destination" && offRoute.body?.journey?.navigation?.status === "ROUTED");
  const reached = (await patient("POST", "/patient-journey/reached", { qrPayload: qr("F-CARDIOLOGY") })).body?.journey;
  // ================= 7. CONSULTA takes over =================
  check("reaching Cardiology hands over to CONSULTA", reached?.activeAgent === "CONSULTA" && reached?.currentStage === "consultation" && reached?.navigation?.status === "COMPLETED");

  // ================= restricted destinations stay inaccessible =================
  const restricted = (await staff("POST", `/journeys/${encodeURIComponent(patientId)}/handoff`, { to: "SERVIX", destinationName: "Operation Theatre (staff only)" })).body?.journey;
  check("restricted destination is never routed", restricted?.navigation?.status === "UNAVAILABLE" && (restricted?.navigation?.directions ?? []).length === 0, restricted?.navigation?.routeStatus);

  // ================= 8. SERVIX -> CONTINUA =================
  const toLab = (await staff("POST", `/journeys/${encodeURIComponent(patientId)}/handoff`, { to: "SERVIX" })).body?.journey;
  check("CONSULTA -> SERVIX: NAVIX routes to Diagnostics", toLab?.navigation?.destinationName === "Diagnostics" && toLab?.navigation?.status === "ROUTED" && toLab?.navigation?.forAgent === "SERVIX");
  check("handoff refused while the patient is still walking", (await staff("POST", `/journeys/${encodeURIComponent(patientId)}/handoff`, { to: "CONTINUA" })).status === 409);
  const atLab = (await staff("POST", `/journeys/${encodeURIComponent(patientId)}/destination-reached`)).body?.journey;
  check("staff confirms arrival at Diagnostics: SERVIX takes over", atLab?.activeAgent === "SERVIX" && atLab?.currentStage === "diagnostics");
  const toBilling = (await staff("POST", `/journeys/${encodeURIComponent(patientId)}/handoff`, { to: "CONTINUA", destinationName: "Billing" })).body?.journey;
  check("SERVIX -> CONTINUA: wheelchair route to Billing via the lift", toBilling?.navigation?.destinationName === "Billing" && transitions(toBilling).includes("ELEVATOR"), transitions(toBilling).join(","));
  const atBilling = (await patient("POST", "/patient-journey/reached", { qrPayload: qr("G-BILLING") })).body?.journey;
  check("billing reached: CONTINUA handles checkout", atBilling?.activeAgent === "CONTINUA" && atBilling?.currentStage === "billing");
  const done = (await staff("POST", `/journeys/${encodeURIComponent(patientId)}/handoff`, { to: "COMPLETE" })).body?.journey;
  check("visit complete, follow-up stays with CONTINUA", done?.currentStage === "follow-up" && done?.activeAgent === "CONTINUA");
  const agents = new Set((done?.agentTimeline ?? []).map((t) => t.agent));
  check("timeline covers all five AirGents in order", ["ARRIVA", "NAVIX", "CONSULTA", "SERVIX", "CONTINUA"].every((a) => agents.has(a)), [...agents].join(" > "));

  // ================= dashboard list + isolation =================
  const list = (await staff("GET", "/journeys")).body?.journeys ?? [];
  check("journey visible in CLINOVA Command list", list.some((j) => j.patientId === patientId && j.activeAgent === "CONTINUA"));
  check("unknown hospital rejected", (await staff("GET", "/journeys?hospitalId=OTHER-HOSPITAL")).status === 404);

  // ================= spatial event receiver (webhook contract v1.1, HMAC) =================
  const ev = { seq: 1, eventId: `evt_e2e_${run}`, version: 1, source: "clinova-spatial-service", type: "spatial.route.published", hospitalId: "CLN-HOSP-0001", buildingId: "CLN-MAIN", timestamp: new Date().toISOString(), payload: { mapId: "map_CLN-MAIN", version: 1, token: "must-not-forward" } };
  const sign = (raw, ts) => `v1=${createHmac("sha256", HOOK).update(`${ts}.${raw}`).digest("hex")}`;
  const hook = async (body, { ts = Math.floor(Date.now() / 1000), signature } = {}) => {
    const raw = JSON.stringify(body);
    const r = await fetch(`${BASE}/api/spatial/events`, { method: "POST", headers: { "content-type": "application/json", "x-clinova-timestamp": String(ts), "x-clinova-signature": signature ?? sign(raw, ts) }, body: raw });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  check("event webhook rejects an unsigned delivery", (await hook(ev, { signature: "" })).status === 401);
  check("event webhook rejects a wrong signature", (await hook(ev, { signature: "v1=" + "0".repeat(64) })).status === 401);
  check("event webhook rejects a replayed (stale) delivery", (await hook(ev, { ts: Math.floor(Date.now() / 1000) - 3600 })).status === 401);
  check("event webhook rejects an invalid event", (await hook({ ...ev, eventId: `evt_bad_${run}`, type: "not.spatial" })).status === 400);
  const first = await hook(ev);
  check("valid spatial event accepted and forwarded", first.status === 200 && first.body?.forwarded === true);
  check("duplicate delivery is not re-emitted", (await hook(ev)).body?.duplicate === true);
  check("events for hospitals this deployment doesn't serve are not broadcast", (await hook({ ...ev, eventId: `evt_e2e_demo_${run}`, hospitalId: "SPATIAL-DEMO-HOSPITAL" })).body?.forwarded === false);

  await sleep(1500);
  socket.close();
  // The spatial eventId is carried as the envelope's correlation id (callId field).
  const spatialEvents = received.filter((r) => r.ev === "clinova:spatial:event" && r.env.callId === ev.eventId);
  check("spatial event re-emitted once on the hospital Socket.IO room", spatialEvents.length === 1);
  check("sensitive payload fields are stripped", spatialEvents[0] && !("token" in (spatialEvents[0].env.payload.details ?? {})));
  check("journey updates streamed live", received.filter((r) => r.ev === "clinova:journey:updated" && r.env.payload.patientId === patientId).length >= 6);
  check("NAVIX route events streamed live", received.some((r) => r.ev === "clinova:navix:route" && r.env.payload.patientId === patientId));
  check("restricted attempt escalated to staff live", received.some((r) => r.ev === "clinova:escalation:created" && /navix/.test(r.env.payload.reason)));

  console.log(`\n${failures === 0 ? "All NAVIX journey checks passed." : `${failures} check(s) failed.`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
