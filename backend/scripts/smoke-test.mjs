// Minimal smoke test for the running container, per Phase 10 of the deployment
// spec. Run against a container already started on localhost:8080
// (`docker run --rm -p 8080:8080 --env-file .env clinova:local` in another terminal first).
const BASE = process.env.SMOKE_TEST_BASE_URL || "http://localhost:8080";
const TOKEN = process.env.VAPI_WEBHOOK_BEARER_TOKEN || "";

let failures = 0;

function check(name, pass, detail = "") {
  console.log(`${pass ? "PASS" : "FAIL"} - ${name}${detail ? ` (${detail})` : ""}`);
  if (!pass) failures++;
}

async function main() {
  // 1. Health
  try {
    const res = await fetch(`${BASE}/api/health`);
    const body = await res.json();
    check("GET /api/health", res.ok && body.status === "ok");
  } catch (e) {
    check("GET /api/health", false, String(e));
  }

  // 2. Frontend loads
  try {
    const res = await fetch(`${BASE}/`);
    const html = await res.text();
    check("Frontend index loads", res.ok && html.includes("<div id=\"root\""));
  } catch (e) {
    check("Frontend index loads", false, String(e));
  }

  // 3. SPA fallback on a deep route
  try {
    const res = await fetch(`${BASE}/hospital/command`);
    check("SPA fallback for /hospital/command", res.ok);
  } catch (e) {
    check("SPA fallback for /hospital/command", false, String(e));
  }

  // 4. Webhook rejects missing/invalid auth
  try {
    const res = await fetch(`${BASE}/api/vapi/webhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: { type: "status-update", call: { id: "test" }, status: "ringing" } }),
    });
    check("Webhook rejects missing auth (401/500)", res.status === 401 || res.status === 500, `got ${res.status}`);
  } catch (e) {
    check("Webhook rejects missing auth", false, String(e));
  }

  // 5. Webhook accepts a valid test fixture (only if a token is configured)
  if (TOKEN) {
    try {
      const testCallId = `smoke-test-${Date.now()}`;
      const res = await fetch(`${BASE}/api/vapi/webhook`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({
          message: {
            type: "status-update",
            status: "ringing",
            call: { id: testCallId, assistantId: "test-assistant", customer: { number: "+919812345678" } },
            timestamp: Date.now(),
          },
        }),
      });
      check("Valid webhook fixture accepted", res.ok, `got ${res.status}`);
    } catch (e) {
      check("Valid webhook fixture accepted", false, String(e));
    }
  } else {
    console.log("SKIP - Valid webhook fixture test (VAPI_WEBHOOK_BEARER_TOKEN not set in this shell)");
  }

  console.log(`\n${failures === 0 ? "All checks passed." : `${failures} check(s) failed.`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main();
