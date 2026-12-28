// Live test of the real event path: spatial service -> POST /api/spatial/events
// on the core backend -> Socket.IO hospital room. Triggers two genuine events
// on the deployed spatial service and checks they reach a dashboard client.
//
//   CORE_URL=... SPATIAL_SERVICE_URL=... SPATIAL_SERVICE_KEY=<navix key> \
//   SPATIAL_ADMIN_KEY=<studio admin key> node scripts/spatial-webhook-live-test.mjs
import { io } from "socket.io-client";

const CORE = process.env.CORE_URL;
const SPATIAL = (process.env.SPATIAL_SERVICE_URL || "").replace(/\/$/, "");
const NAVIX = process.env.SPATIAL_SERVICE_KEY;
const ADMIN = process.env.SPATIAL_ADMIN_KEY;
let failures = 0;
const check = (name, pass, detail = "") => {
  console.log(`${pass ? "PASS" : "FAIL"} - ${name}${detail ? ` (${detail})` : ""}`);
  if (!pass) failures++;
};
const post = (path, key, body) =>
  fetch(`${SPATIAL}/api/v1${path}`, { method: "POST", headers: { Authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify(body ?? {}) }).then((r) => r.status);

const socket = io(CORE, { transports: ["websocket"] });
const got = [];
socket.on("clinova:spatial:event", (env) => got.push(env));
await new Promise((r) => socket.on("connect", r));
socket.emit("hospital:subscribe", "CLN-HOSP-0001");
await new Promise((r) => setTimeout(r, 500));

// 1. Validation (read-only check; does not change the published version).
check("spatial validate call accepted", (await post("/maps/map_CLN-MAIN/validate", ADMIN)) === 200);
// 2. A NAVIX route request to the restricted theatre (spatial emits route.blocked).
check("restricted route request accepted", (await post("/routes/calculate", NAVIX, { hospitalId: "CLN-HOSP-0001", buildingId: "CLN-MAIN", sourceDestinationId: "DST-G-ENTRANCE", destinationNodeId: "F-OT" })) === 200);

for (let i = 0; i < 20 && got.length < 2; i++) await new Promise((r) => setTimeout(r, 500));
socket.close();
const types = got.map((e) => e.payload.spatialType);
check("spatial.route.validated delivered to the hospital room", types.includes("spatial.route.validated"), types.join(", "));
check("spatial.route.blocked delivered to the hospital room", types.includes("spatial.route.blocked"));
check("blocked event carries the reason, no secrets", got.some((e) => e.payload.spatialType === "spatial.route.blocked" && e.payload.details.reason === "RESTRICTED" && !Object.keys(e.payload.details).some((k) => /token|key|secret/i.test(k))));
console.log(`\n${failures === 0 ? "Live spatial webhook checks passed." : `${failures} check(s) failed.`}`);
process.exit(failures === 0 ? 0 : 1);
