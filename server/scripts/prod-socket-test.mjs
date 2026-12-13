import { io } from "socket.io-client";

const BASE = process.argv[2];
const TOKEN = process.argv[3];
if (!BASE || !TOKEN) {
  console.error("Usage: node prod-socket-test.mjs <base-url> <token>");
  process.exit(1);
}
const callId = `prod-socket-test-${Date.now()}`;

const socket = io(BASE, { transports: ["websocket", "polling"] });
const received = [];

socket.on("connect", async () => {
  console.log("socket connected via:", socket.io.engine.transport.name);
  socket.onAny((event, payload) => received.push({ event, callId: payload?.callId }));

  await fetch(`${BASE}/api/vapi/webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ message: { type: "status-update", status: "ringing", call: { id: callId, customer: { number: "+919812345678" } } } }),
  });

  setTimeout(() => {
    const matched = received.filter((r) => r.callId === callId);
    console.log("events received for this call:", JSON.stringify(matched));
    const pass = matched.some((r) => r.event === "clinova:call:incoming");
    console.log(pass ? "PASS - clinova:call:incoming broadcast received on production" : "FAIL - no incoming broadcast received");
    socket.close();
    process.exit(pass ? 0 : 1);
  }, 2500);
});

socket.on("connect_error", (err) => {
  console.error("FAIL - socket connect error:", err.message);
  process.exit(1);
});
