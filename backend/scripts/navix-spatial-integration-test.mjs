// NAVIX <-> deployed spatial service integration test, using the NAVIX
// "service" key exactly as the core backend does (server to server).
// Requires the published demonstration map for CLN-HOSP-0001
// (scripts/publish-demo-hospital-map.mjs).
//
//   SPATIAL_SERVICE_URL=https://... SPATIAL_SERVICE_KEY=<navix key> node scripts/navix-spatial-integration-test.mjs
const BASE = (process.env.SPATIAL_SERVICE_URL || "").replace(/\/$/, "");
const KEY = process.env.SPATIAL_SERVICE_KEY;
if (!BASE || !KEY) {
  console.error("Set SPATIAL_SERVICE_URL and SPATIAL_SERVICE_KEY.");
  process.exit(1);
}
const H = "CLN-HOSP-0001";
const B = "CLN-MAIN";
let failures = 0;
const check = (name, pass, detail = "") => {
  console.log(`${pass ? "PASS" : "FAIL"} - ${name}${detail ? ` (${detail})` : ""}`);
  if (!pass) failures++;
};
const api = async (method, path, body, key = KEY) => {
  const r = await fetch(`${BASE}/api/v1${path}`, { method, headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const route = (extra) => api("POST", "/routes/calculate", { hospitalId: H, buildingId: B, sourceDestinationId: "DST-G-ENTRANCE", accessibility: { wheelchairAccessible: false, avoidStairs: false }, ...extra });
const traversals = (r) => (r.body?.floorTransitions ?? []).map((t) => t.traversal);

// ---- authentication on protected operations ----
check("route calculation without a key is rejected", (await api("POST", "/routes/calculate", { hospitalId: H, buildingId: B }, null)).status === 401);
check("route calculation with a wrong key is rejected", (await api("POST", "/routes/calculate", { hospitalId: H, buildingId: B }, "wrong-key-wrong-key-wrong-key")).status === 401);
check("service key cannot publish maps", [401, 403].includes((await api("POST", `/maps/map_${B}/publish`, { confirmReplace: true })).status));
check("service key cannot edit the graph", [401, 403].includes((await api("POST", `/maps/map_${B}/graph/patch`, { nodes: [], edges: [], destinations: [] })).status));

// ---- tenant isolation ----
check("service key is refused for another hospital", (await api("POST", "/routes/calculate", { hospitalId: "OTHER-HOSPITAL", buildingId: B, sourceNodeId: "G-ENTRANCE", destinationNodeId: "F-CARDIOLOGY" })).status === 403);
check("destinations of another hospital are refused", (await api("GET", "/destinations?hospitalId=OTHER-HOSPITAL")).status === 403);

// ---- published destinations ----
const dests = (await api("GET", `/destinations?hospitalId=${H}`)).body?.destinations ?? [];
check("published destinations available for the hospital", dests.length >= 10, `${dests.length}`);
check("restricted destination is not offered", !dests.some((d) => /operation theatre/i.test(d.name)));
for (const dept of ["General Medicine", "Cardiology", "Orthopaedics", "Paediatrics", "Diagnostics"]) {
  check(`core department "${dept}" is mapped`, dests.some((d) => d.name === dept));
}

// ---- route calculation ----
const std = await route({ destinationId: "DST-F-CARDIOLOGY" });
check("route to Cardiology is AVAILABLE on the published version", std.body?.status === "AVAILABLE" && std.body?.mapVersion >= 1, `v${std.body?.mapVersion}`);
check("route has ordered turn-by-turn directions ending in ARRIVE", (std.body?.directions ?? []).at(-1)?.kind === "ARRIVE" && std.body.directions[0].kind === "START");
check("default route uses the nearer stairs", traversals(std).includes("STAIRS"), traversals(std).join(","));

const wc = await route({ destinationId: "DST-F-CARDIOLOGY", accessibility: { wheelchairAccessible: true, avoidStairs: true } });
check("wheelchair route is AVAILABLE", wc.body?.status === "AVAILABLE");
check("wheelchair route uses the lift, never stairs", traversals(wc).includes("ELEVATOR") && !traversals(wc).includes("STAIRS") && (wc.body?.edges ?? []).every((e) => e.accessible), traversals(wc).join(","));
check("lift ride distance is not invented (distanceMetres null)", wc.body?.distanceMetres === null && typeof wc.body?.knownWalkingDistanceMetres === "number");

const restricted = await route({ destinationNodeId: "F-OT" });
check("restricted destination returns RESTRICTED, no route", restricted.body?.status === "RESTRICTED" && (restricted.body?.nodes ?? []).length === 0);
check("restricted node never appears on a patient route", ![std, wc].some((r) => (r.body?.nodes ?? []).some((n) => n.id === "F-OT")));

const closed = await route({ destinationId: "DST-F-CARDIOLOGY", accessibility: { wheelchairAccessible: true, avoidStairs: true }, blockedEdgeIds: ["E-LIFT"] });
check("wheelchair route with the lift closed returns NO_ROUTE (escalate)", closed.body?.status === "NO_ROUTE", closed.body?.reason);
const detour = await route({ destinationId: "DST-F-CARDIOLOGY", blockedEdgeIds: ["E-STAIRS"] });
check("closing the stairs recalculates via the lift", detour.body?.status === "AVAILABLE" && traversals(detour).includes("ELEVATOR"));

// ---- anchors (contract v1.1: the service key routes FROM a scanned code; it cannot read anchors) ----
check("service key cannot call /anchors/resolve (default-deny)", (await api("POST", "/anchors/resolve", { payload: "clinova://anchor/cla_doesnotexist000" })).status === 403);
const forged = await api("POST", "/routes/calculate", { hospitalId: H, sourceAnchorCode: "clinova://anchor/cla_doesnotexist000", destinationId: "DST-G-RECEPTION" });
check("unknown QR code as a route start is rejected", forged.status === 404);
if (process.env.QR_ANCHORS_FILE) {
  const { readFileSync } = await import("node:fs");
  const QR = JSON.parse(readFileSync(process.env.QR_ANCHORS_FILE, "utf8")).anchors;
  const fromQr = await api("POST", "/routes/calculate", { hospitalId: H, sourceAnchorCode: QR["G-ENTRANCE"].payload, destinationId: "DST-F-CARDIOLOGY" });
  check("route from a scanned entrance QR starts at the entrance", fromQr.body?.status === "AVAILABLE" && fromQr.body?.start === "G-ENTRANCE");
  const atDest = await api("POST", "/routes/calculate", { hospitalId: H, sourceAnchorCode: QR["F-CARDIOLOGY"].payload, destinationId: "DST-F-CARDIOLOGY" });
  check("scanning the destination's own QR means already there", atDest.body?.status === "AVAILABLE" && atDest.body?.start === "F-CARDIOLOGY");
  check("hospital QR cannot be used for another hospital", (await api("POST", "/routes/calculate", { hospitalId: "SPATIAL-DEMO-HOSPITAL", sourceAnchorCode: QR["G-ENTRANCE"].payload, destinationName: "Reception" })).status === 404);
}
const byName = await api("POST", "/routes/calculate", { hospitalId: H, sourceName: "Reception", destinationName: "Dermatology" });
check("unknown department name returns NOT_FOUND, not a guess", byName.body?.status === "NOT_FOUND");

console.log(`\n${failures === 0 ? "All NAVIX spatial integration checks passed." : `${failures} check(s) failed.`}`);
process.exit(failures === 0 ? 0 : 1);
