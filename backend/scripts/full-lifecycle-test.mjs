// Exercises a full call lifecycle against a running local server, including
// out-of-order protection (a late "ringing" must not revive a completed call)
// and transcript partial->final deduplication.
const BASE = process.env.SMOKE_TEST_BASE_URL || "http://localhost:8080";
const TOKEN = process.env.VAPI_WEBHOOK_BEARER_TOKEN;
if (!TOKEN) {
  console.error("Set VAPI_WEBHOOK_BEARER_TOKEN first.");
  process.exit(1);
}

const callId = `lifecycle-test-${Date.now()}`;
let failures = 0;
function check(name, pass, detail = "") {
  console.log(`${pass ? "PASS" : "FAIL"} - ${name}${detail ? ` (${detail})` : ""}`);
  if (!pass) failures++;
}

async function post(message) {
  const res = await fetch(`${BASE}/api/vapi/webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ message }),
  });
  return res;
}

async function getSession() {
  const res = await fetch(`${BASE}/api/calls/${callId}`);
  if (!res.ok) return null;
  const body = await res.json();
  return body.session;
}

async function main() {
  // 1. ringing
  await post({ type: "status-update", status: "ringing", call: { id: callId, customer: { number: "+919812345678" } } });
  let s = await getSession();
  check("status ringing persisted", s?.status === "ringing");

  // 2. in-progress
  await post({ type: "status-update", status: "in-progress", call: { id: callId } });
  s = await getSession();
  check("status in-progress persisted", s?.status === "in-progress");

  // 3. transcript partial then final from caller
  await post({ type: "transcript", transcriptType: "partial", role: "user", transcript: "I need an appoint", call: { id: callId } });
  await post({ type: "transcript", transcriptType: "final", role: "user", transcript: "I need an appointment", call: { id: callId } });
  s = await getSession();
  check("partial transcript replaced by final (no duplicate)", s?.transcript?.length === 1, `got ${s?.transcript?.length}`);
  check("final transcript text correct", s?.transcript?.[0]?.text === "I need an appointment");

  // 4. assistant reply
  await post({ type: "transcript", transcriptType: "final", role: "assistant", transcript: "Sure, let me help.", call: { id: callId } });
  s = await getSession();
  check("assistant line appended (2 total)", s?.transcript?.length === 2, `got ${s?.transcript?.length}`);

  // 5. end-of-call-report marks completed
  await post({ type: "end-of-call-report", endedReason: "customer-ended-call", durationSeconds: 42, summary: "Booked an appointment.", call: { id: callId } });
  s = await getSession();
  check("status completed after end-of-call-report", s?.status === "completed");
  check("duration persisted", s?.durationSeconds === 42);

  // 6. OUT-OF-ORDER: a late "ringing" must NOT revive a completed call
  await post({ type: "status-update", status: "ringing", call: { id: callId } });
  s = await getSession();
  check("late out-of-order ringing did not revive completed call", s?.status === "completed", `got ${s?.status}`);

  console.log(`\n${failures === 0 ? "All lifecycle checks passed." : `${failures} check(s) failed.`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main();
