// Emergency escalation → live call transfer, end to end against a running
// CLINOVA server, with a local fake of Vapi's live-call-control endpoint.
//   1. escalate_to_staff (urgency "emergency") → the server POSTs
//      { type: "transfer", destination: { type: "number", number } } to the call's controlUrl.
//   2. Guard: the caller says "I have chest pain" → same transfer, without any tool call.
//   3. A routine escalation (urgency "low") does NOT transfer.
//
//   SMOKE_TEST_BASE_URL=http://localhost:8080 VAPI_WEBHOOK_BEARER_TOKEN=... EXPECT_NUMBER=+91XXXXXXXXXX node scripts/emergency-transfer-test.mjs
import { createServer } from "node:http";

const BASE = process.env.SMOKE_TEST_BASE_URL || "http://localhost:8080";
const TOKEN = process.env.VAPI_WEBHOOK_BEARER_TOKEN;
const EXPECT = process.env.EXPECT_NUMBER;
let failures = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} - ${name}${extra ? ` (${extra})` : ""}`);
  if (!ok) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Fake Vapi control endpoint: records commands per call.
const received = new Map();
const server = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const callId = req.url.split("/")[2];
    (received.get(callId) ?? received.set(callId, []).get(callId)).push(JSON.parse(body || "{}"));
    res.writeHead(200, { "content-type": "application/json" });
    res.end('{"status":"ok"}');
  });
});
await new Promise((r) => server.listen(8099, "127.0.0.1", r));

const run = Date.now();
const call = (id) => ({ id, customer: { number: `+9175${String(run).slice(-8)}` }, monitor: { controlUrl: `http://127.0.0.1:8099/control/${id}` } });
const vapi = (message) => fetch(`${BASE}/api/vapi/webhook`, { method: "POST", headers: { "content-type": "application/json", Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ message }) }).then((r) => r.json());
const escalate = (c, urgency) => vapi({ type: "tool-calls", call: c, toolCallList: [{ id: `t-${Math.random().toString(36).slice(2)}`, type: "function", function: { name: "escalate_to_staff", arguments: { reason: "caller test", urgency, context: "automated transfer test" } } }] });

try {
  // 1. tool escalation, emergency
  const c1 = call(`e2e-transfer-tool-${run}`);
  await vapi({ type: "status-update", status: "in-progress", call: c1 });
  const r1 = await escalate(c1, "emergency");
  check("escalate_to_staff tells the assistant the call is being connected", /being connected to the hospital's emergency desk/.test(r1.results?.[0]?.result ?? ""), r1.results?.[0]?.result?.slice(0, 90));
  await sleep(1500);
  const t1 = (received.get(c1.id) ?? []).find((x) => x.type === "transfer");
  check("emergency escalation transfers the live call", !!t1 && t1.destination?.type === "number", JSON.stringify(t1 ?? null).slice(0, 120));
  if (EXPECT) check("transfer goes to the hospital escalation number", t1?.destination?.number === EXPECT);
  check("caller hears 'stay on the line' before the transfer", /stay on the line/i.test(t1?.content ?? ""));
  await escalate(c1, "emergency");
  await sleep(800);
  check("a call is transferred only once", (received.get(c1.id) ?? []).filter((x) => x.type === "transfer").length === 1);

  // 2. Guard, no tool call
  const c2 = call(`e2e-transfer-guard-${run}`);
  await vapi({ type: "status-update", status: "in-progress", call: c2 });
  await vapi({ type: "transcript", transcriptType: "final", role: "user", transcript: "I have severe chest pain and I can't breathe", call: c2 });
  await sleep(1500);
  const t2 = (received.get(c2.id) ?? []).find((x) => x.type === "transfer");
  check("Guard (emergency words) transfers the live call", !!t2, JSON.stringify(t2 ?? null).slice(0, 120));

  // 3. routine escalation
  const c3 = call(`e2e-transfer-low-${run}`);
  await vapi({ type: "status-update", status: "in-progress", call: c3 });
  await escalate(c3, "low");
  await sleep(1200);
  check("a routine (low) escalation does not transfer", !(received.get(c3.id) ?? []).some((x) => x.type === "transfer"));

  for (const c of [c1, c2, c3]) await vapi({ type: "end-of-call-report", endedReason: "assistant-forwarded-call", durationSeconds: 10, call: c });
} finally {
  server.close();
}
console.log(`\n${failures === 0 ? "All emergency-transfer checks passed." : `${failures} check(s) failed.`}`);
process.exit(failures === 0 ? 0 : 1);
