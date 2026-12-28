// End-to-end receptionist workflow test against a running server, using
// Vapi-shaped webhook payloads (the exact JSON Vapi sends). Exercises real
// Firestore and, when configured, real Vertex AI. This is a webhook-level
// test — it does NOT replace a real phone call through Twilio -> Vapi.
//
//   VAPI_WEBHOOK_BEARER_TOKEN=... SMOKE_TEST_BASE_URL=http://localhost:8080 \
//     node scripts/receptionist-e2e-test.mjs
const BASE = process.env.SMOKE_TEST_BASE_URL || "http://localhost:8080";
const TOKEN = process.env.VAPI_WEBHOOK_BEARER_TOKEN;
if (!TOKEN) {
  console.error("Set VAPI_WEBHOOK_BEARER_TOKEN first.");
  process.exit(1);
}

const run = Date.now();
// A unique caller per run so the test never collides with earlier runs.
const CALLER = `+9170${String(run).slice(-8)}`;
let failures = 0;
const check = (name, pass, detail = "") => {
  console.log(`${pass ? "PASS" : "FAIL"} - ${name}${detail ? ` (${detail})` : ""}`);
  if (!pass) failures++;
};

const post = (message, token = TOKEN, header = "authorization") =>
  fetch(`${BASE}/api/vapi/webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json", [header]: header === "authorization" ? `Bearer ${token}` : token },
    body: JSON.stringify({ message }),
  });
const get = async (path) => {
  const res = await fetch(`${BASE}${path}`);
  return { status: res.status, body: res.ok ? await res.json() : null };
};
const call = (id) => ({ id, customer: { number: CALLER } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function futureWeekday(offsetDays) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  while (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1); // skip Sunday (closed)
  return d.toISOString().slice(0, 10);
}

async function tool(callId, name, args, toolCallId = `tc-${name}-${run}-${Math.random().toString(36).slice(2, 7)}`) {
  const res = await post({ type: "tool-calls", call: call(callId), toolCallList: [{ id: toolCallId, type: "function", function: { name, arguments: args } }] });
  const body = await res.json();
  return { status: res.status, toolCallId, result: body.results?.[0] };
}

async function main() {
  // ---- Auth ----
  check("rejects wrong bearer token", (await post({ type: "status-update", status: "ringing", call: call("x") }, "wrong")).status === 401);
  check("accepts legacy X-Vapi-Secret header", (await post({ type: "status-update", status: "ringing", call: call(`auth-${run}`) }, TOKEN, "x-vapi-secret")).status === 200);

  // ================= Scenario 1: new patient booking =================
  const c1 = `e2e-new-${run}`;
  await post({ type: "status-update", status: "ringing", call: call(c1) });
  await post({ type: "status-update", status: "in-progress", call: call(c1) });
  let s = (await get(`/api/calls/${c1}`)).body?.session;
  check("call session created in-progress", s?.status === "in-progress");
  check("caller number masked in API response", !!s?.callerNumberMasked && !s.callerNumberMasked.includes(CALLER.slice(-7)));
  check("protected caller number never returned by API", s && !("callerNumberProtected" in s));

  await post({ type: "transcript", transcriptType: "partial", role: "user", transcript: "I want to book", call: call(c1) });
  await post({ type: "transcript", transcriptType: "final", role: "user", transcript: "I want to book a cardiology appointment", call: call(c1) });
  await post({ type: "transcript", transcriptType: "final", role: "user", transcript: "I want to book a cardiology appointment", call: call(c1) }); // retried delivery
  s = (await get(`/api/calls/${c1}`)).body?.session;
  check("partial not persisted, duplicate final deduplicated", s?.transcript?.length === 1, `lines=${s?.transcript?.length}`);

  const lookup = await tool(c1, "lookup_patient", {});
  check("lookup_patient: new caller has no record", /new patient/i.test(lookup.result?.result ?? ""), lookup.result?.result);

  const date = futureWeekday(3);
  const avail = await tool(c1, "check_appointment_availability", { department: "cardiology", preferredDate: date });
  check("availability checked against configured slots", /Available/i.test(avail.result?.result ?? ""), avail.result?.result);
  const slot = (avail.result?.result ?? "").match(/\b\d{2}:\d{2}\b/)?.[0] ?? "10:00";

  const bad = await tool(c1, "book_appointment", { department: "cardiology", date: "tomorrow", time: slot });
  check("book_appointment rejects invalid date via Zod", !!bad.result?.error, bad.result?.error);

  const book = await tool(c1, "book_appointment", { department: "cardiology", date, time: slot, patientName: "Test Patient" });
  check("book_appointment succeeds and returns reference", /Booking reference/i.test(book.result?.result ?? ""), book.result?.result ?? book.result?.error);

  // Retry of the SAME toolCallId must return the stored result, not book again.
  const retry = await post({ type: "tool-calls", call: call(c1), toolCallList: [{ id: book.toolCallId, type: "function", function: { name: "book_appointment", arguments: { department: "cardiology", date, time: slot } } }] });
  const retryBody = await retry.json();
  check("retried tool call is idempotent (same result)", retryBody.results?.[0]?.result === book.result?.result);

  // A different caller trying the same slot must be refused.
  const c1b = `e2e-other-${run}`;
  const otherCaller = { id: c1b, customer: { number: `+9171${String(run).slice(-8)}` } };
  const clash = await post({ type: "tool-calls", call: otherCaller, toolCallList: [{ id: `tc-clash-${run}`, type: "function", function: { name: "book_appointment", arguments: { department: "cardiology", date, time: slot } } }] });
  const clashBody = await clash.json();
  check("double-booking the same slot is refused", !!clashBody.results?.[0]?.error, clashBody.results?.[0]?.error);

  s = (await get(`/api/calls/${c1}`)).body?.session;
  check("tool activity recorded on session", (s?.toolActivity ?? []).some((t) => t.toolName === "book_appointment" && t.status === "completed"));
  check("patient linked to call session", !!s?.patientId);
  const journey = s?.patientId ? (await get(`/api/journeys/${encodeURIComponent(s.patientId)}`)).body?.journey : null;
  check("patient journey advanced to appointment stage", journey?.currentStage === "appointment", journey?.currentStage);

  await post({ type: "transcript", transcriptType: "final", role: "assistant", transcript: "You're booked for cardiology. Anything else?", call: call(c1) });
  await post({ type: "status-update", status: "ended", call: { ...call(c1), endedReason: "customer-ended-call" } });
  const eocr = await post({ type: "end-of-call-report", endedReason: "customer-ended-call", durationSeconds: 95, call: call(c1) });
  check("end-of-call-report acknowledged", eocr.status === 200);
  s = (await get(`/api/calls/${c1}`)).body?.session;
  check("call completed and persisted", s?.status === "completed" && s?.durationSeconds === 95);

  // Vertex AI runs asynchronously after the ack — poll for it.
  let summaryStatus = s?.summaryStatus;
  for (let i = 0; i < 20 && summaryStatus === "pending"; i++) {
    await sleep(1500);
    s = (await get(`/api/calls/${c1}`)).body?.session;
    summaryStatus = s?.summaryStatus;
  }
  check("Vertex AI post-call intelligence completed", summaryStatus === "completed", `summaryStatus=${summaryStatus}`);
  check("structured intelligence validated + stored", !!s?.intelligence?.summary, s?.intelligence?.summary);

  const history = (await get(`/api/calls?limit=50`)).body;
  check("completed call appears in history", (history?.sessions ?? []).some((x) => x.callId === c1));

  // ================= Scenario 2: returning patient reschedule =================
  const c2 = `e2e-return-${run}`;
  await post({ type: "status-update", status: "in-progress", call: call(c2) });
  const lookup2 = await tool(c2, "lookup_patient", {});
  check("returning patient verified by phone with active appointment", /Returning patient/i.test(lookup2.result?.result ?? "") && /Active appointment/i.test(lookup2.result?.result ?? ""), lookup2.result?.result);
  const newDate = futureWeekday(5);
  // Pick a slot that is actually free (earlier runs may hold some slots).
  const freeCheck = await tool(c2, "check_appointment_availability", { department: "cardiology", preferredDate: newDate });
  const freeTime = (freeCheck.result?.result ?? "").match(/\b\d{2}:\d{2}\b/)?.[0] ?? "14:30";
  const resched = await tool(c2, "reschedule_appointment", { newDate, newTime: freeTime });
  check("reschedule_appointment updates the appointment", /Rescheduled/i.test(resched.result?.result ?? ""), resched.result?.result ?? resched.result?.error);
  const spoofed = await tool(c2, "lookup_patient", { phone: "+919999999999" });
  check("mismatched spoken phone is not treated as verified", /does not match/i.test(spoofed.result?.result ?? ""));

  // ================= Scenario 3: urgent escalation =================
  const c3 = `e2e-urgent-${run}`;
  await post({ type: "status-update", status: "in-progress", call: call(c3) });
  await post({ type: "transcript", transcriptType: "final", role: "user", transcript: "My father has chest pain and can't breathe", call: call(c3) });
  s = (await get(`/api/calls/${c3}`)).body?.session;
  check("CLINOVA Guard flagged the call", s?.escalationStatus === "open" && s?.guardTriggered === true);
  const escalations = (await get(`/api/escalations`)).body?.escalations ?? [];
  const esc = escalations.find((e) => e.callId === c3);
  check("emergency escalation persisted in Firestore", esc?.urgency === "emergency", esc?.urgency);
  await post({ type: "transcript", transcriptType: "final", role: "user", transcript: "Please hurry, it is an emergency", call: call(c3) });
  const escAfter = ((await get(`/api/escalations`)).body?.escalations ?? []).filter((e) => e.callId === c3);
  check("Guard raises one emergency escalation per call", escAfter.length === 1, `count=${escAfter.length}`);
  if (esc) {
    const ack = await fetch(`${BASE}/api/escalations/${esc.escalationId}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "acknowledge", staffId: "nurse-desk-1" }) });
    const ackBody = await ack.json();
    check("staff can acknowledge escalation", ackBody.escalation?.status === "acknowledged");
    const resolve = await fetch(`${BASE}/api/escalations/${esc.escalationId}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "resolve", staffId: "nurse-desk-1" }) });
    check("staff can resolve escalation", (await resolve.json()).escalation?.status === "resolved");
  }

  // Close every call this test opened so none is left showing as live.
  for (const [id, c] of [[`auth-${run}`, call(`auth-${run}`)], [c1b, otherCaller], [c2, call(c2)], [c3, call(c3)]]) {
    await post({ type: "end-of-call-report", endedReason: "test-complete", durationSeconds: 10, call: c ?? call(id) });
  }

  // ================= Isolation =================
  check("unknown hospital is rejected", (await get(`/api/calls?hospitalId=OTHER-HOSPITAL`)).status === 404);
  check("call not visible under another hospital", (await get(`/api/calls/${c1}?hospitalId=OTHER-HOSPITAL`)).status === 404);

  console.log(`\n${failures === 0 ? "All receptionist workflow checks passed." : `${failures} check(s) failed.`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
