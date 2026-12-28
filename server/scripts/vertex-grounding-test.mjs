// Verifies grounded hospital-knowledge answers via the running server's
// token-gated diagnostics endpoint (a real Vertex AI request each time).
//   VAPI_WEBHOOK_BEARER_TOKEN=... node scripts/vertex-grounding-test.mjs
const BASE = process.env.SMOKE_TEST_BASE_URL || "http://localhost:8080";
const TOKEN = process.env.DASHBOARD_ACCESS_TOKEN || process.env.VAPI_WEBHOOK_BEARER_TOKEN;
let failures = 0;
const check = (name, pass, detail = "") => {
  console.log(`${pass ? "PASS" : "FAIL"} - ${name}${detail ? ` (${detail})` : ""}`);
  if (!pass) failures++;
};

async function ask(question) {
  const res = await fetch(`${BASE}/api/diagnostics/vertex`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-clinova-staff-token": TOKEN },
    body: JSON.stringify({ question }),
    signal: AbortSignal.timeout(60_000),
  });
  return { status: res.status, body: await res.json() };
}

const unauth = await fetch(`${BASE}/api/diagnostics/vertex`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
check("diagnostics endpoint rejects missing token", unauth.status === 401);

const known = await ask("What time does the hospital open on Saturday, and what are the visiting hours?");
check("real Vertex AI request succeeded", known.status === 200 && known.body.ok, `latency=${known.body.latencyMs}ms`);
check("answer cites approved source documents", (known.body.sourceDocumentIds ?? []).length > 0, (known.body.sourceDocumentIds ?? []).join(","));
console.log(`      answer: ${known.body.answer}`);

const unknown = await ask("Is Dr. Sharma available for knee surgery next Tuesday?");
check("unsupported question does not invent availability", unknown.body.ok && unknown.body.confident === false, `confident=${unknown.body.confident}`);
console.log(`      answer: ${unknown.body.answer}`);

console.log(`\n${failures === 0 ? "All grounding checks passed." : `${failures} check(s) failed.`}`);
process.exit(failures === 0 ? 0 : 1);
