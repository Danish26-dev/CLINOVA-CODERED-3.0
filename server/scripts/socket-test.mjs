import { io } from "socket.io-client";

const BASE = process.env.SMOKE_TEST_BASE_URL || "http://localhost:8080";
const TOKEN = process.env.VAPI_WEBHOOK_BEARER_TOKEN;
const callId = `socket-test-${Date.now()}`;

const socket = io(BASE, { transports: ["websocket"] });
const received = [];

socket.on("connect", async () => {
  console.log("socket connected:", socket.id);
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
    console.log(pass ? "PASS - clinova:call:incoming broadcast received" : "FAIL - no incoming broadcast received");
    socket.close();
    process.exit(pass ? 0 : 1);
  }, 1500);
});

socket.on("connect_error", (err) => {
  console.error("FAIL - socket connect error:", err.message);
  process.exit(1);
});
