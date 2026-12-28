// Authors and publishes a DEMONSTRATION indoor map for the core demo
// hospital (CLN-HOSP-0001) through the spatial service's public API — the
// same build -> validate -> submit -> approve -> publish workflow Spatial
// Studio uses. It does not touch spatial-service code or data of any other
// hospital. Idempotent: re-running updates the same building/floors/graph.
//
// The layout is illustrative (not surveyed): every waypoint is
// verified:false, and no EXIT is published as a destination because exits
// must be verified by an authorised person (spatial validation rule).
//
//   SPATIAL_SERVICE_URL=https://... SPATIAL_ADMIN_KEY=<studio-admin key> \
//     node scripts/publish-demo-hospital-map.mjs [--publish] [--out <dir>]
// Without --publish it builds and validates the draft only.
// --out writes the QR anchor payloads (for printing / testing) to <dir>/navix-qr-anchors.json.
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const BASE = (process.env.SPATIAL_SERVICE_URL || "").replace(/\/$/, "");
const KEY = process.env.SPATIAL_ADMIN_KEY;
const PUBLISH = process.argv.includes("--publish");
const outIdx = process.argv.indexOf("--out");
const OUT = outIdx > 0 ? process.argv[outIdx + 1] : null;
if (!BASE || !KEY) {
  console.error("Set SPATIAL_SERVICE_URL and SPATIAL_ADMIN_KEY.");
  process.exit(1);
}

const HOSPITAL = "CLN-HOSP-0001";
const BUILDING = "CLN-MAIN";
const FLOORS = { L0: "CLN-MAIN-L0", L1: "CLN-MAIN-L1" };

async function api(method, path, body) {
  const r = await fetch(`${BASE}/api/v1${path}`, { method, headers: { Authorization: `Bearer ${KEY}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const json = await r.json().catch(() => null);
  return { status: r.status, body: json };
}
function must(res, what) {
  if (res.status >= 300) throw new Error(`${what} failed: ${res.status} ${JSON.stringify(res.body?.error ?? res.body).slice(0, 400)}`);
  return res.body;
}

// Positions in metres, floor-relative (x east, y north).
const NODES = [
  ["G-ENTRANCE", "L0", "ENTRANCE", "Main Entrance", 0, 0],
  ["G-RECEPTION", "L0", "RECEPTION", "Reception", 0, 10],
  ["G-WAITING", "L0", "WAITING_AREA", "Waiting Area", 6, 10],
  ["G-J1", "L0", "JUNCTION", "Ground floor corridor", 0, 18],
  ["G-GENMED", "L0", "OPD", "General Medicine", -10, 18],
  ["G-PHARMACY", "L0", "PHARMACY", "Pharmacy", 10, 18],
  ["G-BILLING", "L0", "BILLING", "Billing", 10, 26],
  ["G-STAIRS", "L0", "STAIRS", "Stairs (Ground)", -3, 22],
  ["G-LIFT", "L0", "ELEVATOR", "Lift (Ground)", 3, 27],
  ["F-STAIRS", "L1", "STAIRS", "Stairs (First)", -3, 22],
  ["F-LIFT", "L1", "ELEVATOR", "Lift (First)", 3, 27],
  ["F-J1", "L1", "JUNCTION", "First floor corridor", 0, 18],
  ["F-CARDIOLOGY", "L1", "CONSULTATION_ROOM", "Cardiology", -10, 18],
  ["F-PAEDIATRICS", "L1", "CONSULTATION_ROOM", "Paediatrics", -10, 28],
  ["F-ORTHO", "L1", "CONSULTATION_ROOM", "Orthopaedics", 0, 8],
  ["F-DIAGNOSTICS", "L1", "LABORATORY", "Diagnostics", 10, 18],
  ["F-OT", "L1", "RESTRICTED", "Operation Theatre (staff only)", 10, 30, true],
];
const WALK = [
  ["G-ENTRANCE", "G-RECEPTION"], ["G-RECEPTION", "G-WAITING"], ["G-RECEPTION", "G-J1"], ["G-J1", "G-GENMED"], ["G-J1", "G-PHARMACY"],
  ["G-PHARMACY", "G-BILLING"], ["G-J1", "G-STAIRS"], ["G-J1", "G-LIFT"],
  ["F-STAIRS", "F-J1"], ["F-LIFT", "F-J1"], ["F-J1", "F-CARDIOLOGY"], ["F-CARDIOLOGY", "F-PAEDIATRICS"], ["F-J1", "F-ORTHO"], ["F-J1", "F-DIAGNOSTICS"],
  ["F-DIAGNOSTICS", "F-OT", true],
];
const DESTS = [
  ["G-ENTRANCE", ["Entrance"], ["ARRIVA"]],
  ["G-RECEPTION", ["Front desk"], ["ARRIVA", "NAVIX"]],
  ["G-WAITING", [], ["ARRIVA"]],
  ["G-GENMED", ["General physician", "OPD"], ["CONSULTA"]],
  ["F-CARDIOLOGY", ["Heart clinic"], ["CONSULTA"]],
  ["F-PAEDIATRICS", ["Children's clinic", "Pediatrics"], ["CONSULTA"]],
  ["F-ORTHO", ["Orthopedics", "Bone clinic"], ["CONSULTA"]],
  ["F-DIAGNOSTICS", ["Lab", "Laboratory", "Pathology"], ["SERVIX"]],
  ["G-PHARMACY", ["Chemist"], ["CONTINUA"]],
  ["G-BILLING", ["Cashier"], ["CONTINUA"]],
  ["F-OT", [], ["CONSULTA"]], // restricted: kept out of patient routes by the spatial service
];
// QR anchors: arrival points and every department door (for "reached" confirmation).
const ANCHORS = ["G-ENTRANCE", "G-RECEPTION", "G-GENMED", "F-CARDIOLOGY", "F-PAEDIATRICS", "F-ORTHO", "F-DIAGNOSTICS", "G-PHARMACY", "G-BILLING"];

async function main() {
  console.log(PUBLISH ? "Mode: build + validate + PUBLISH" : "Mode: build + validate only (add --publish to publish)");
  const buildings = must(await api("GET", `/hospitals/${HOSPITAL}/buildings`), "list buildings").buildings ?? [];
  if (!buildings.some((b) => b.id === BUILDING)) {
    must(await api("POST", `/hospitals/${HOSPITAL}/buildings`, { buildingId: BUILDING, name: "CLINOVA Demo Hospital — Main Block (demonstration layout)" }), "create building");
    console.log("created building", BUILDING);
  } else console.log("building exists", BUILDING);

  const floors = must(await api("GET", `/buildings/${BUILDING}/floors`), "list floors").floors ?? [];
  for (const [k, level, name, elevationM] of [["L0", 0, "Ground Floor", 0], ["L1", 1, "First Floor", 4.2]]) {
    if (!floors.some((f) => f.id === FLOORS[k])) {
      must(await api("POST", `/buildings/${BUILDING}/floors`, { hospitalId: HOSPITAL, buildingId: BUILDING, floorId: FLOORS[k], level, name, elevationM, floorHeightM: 4.2 }), `create floor ${k}`);
      console.log("created floor", FLOORS[k]);
    }
  }

  const map = must(await api("POST", "/maps", { hospitalId: HOSPITAL, buildingId: BUILDING, name: "Main Block map (DEMONSTRATION LAYOUT — not surveyed)" }), "ensure map").map;
  console.log("map", map.id, "status", map.status, "published", map.publishedVersion ?? "none");

  const patch = {
    nodes: NODES.map(([id, f, type, label, x, y, restricted]) => ({ id, floorId: FLOORS[f], type, label, position: { x, y }, positionKnown: true, coordinateFrame: "FLOOR", restricted: !!restricted, verified: false })),
    edges: [
      ...WALK.map(([a, b, restricted], i) => ({ id: `E-W${i + 1}`, fromNodeId: a, toNodeId: b, bidirectional: true, traversal: "WALK", accessible: true, restricted: !!restricted })),
      { id: "E-LIFT", fromNodeId: "G-LIFT", toNodeId: "F-LIFT", bidirectional: true, traversal: "ELEVATOR", accessible: true, restricted: false },
      { id: "E-STAIRS", fromNodeId: "G-STAIRS", toNodeId: "F-STAIRS", bidirectional: true, traversal: "STAIRS", accessible: false, restricted: false },
    ],
    destinations: DESTS.map(([nodeId, aliases, airgents]) => ({ id: `DST-${nodeId}`, nodeId, name: NODES.find((n) => n[0] === nodeId)[3], aliases, airgents })),
    anchors: [], deletedNodeIds: [], deletedEdgeIds: [], deletedDestinationIds: [],
  };
  must(await api("POST", `/maps/${map.id}/graph/patch`, patch), "graph patch");
  console.log(`graph: ${patch.nodes.length} nodes, ${patch.edges.length} edges, ${patch.destinations.length} destinations`);

  const existing = must(await api("GET", `/anchors?hospitalId=${HOSPITAL}&buildingId=${BUILDING}`), "list anchors").anchors ?? [];
  const qr = {};
  for (const nodeId of ANCHORS) {
    const node = NODES.find((n) => n[0] === nodeId);
    let a = existing.find((x) => x.nodeId === nodeId && x.type === "QR" && x.status === "ACTIVE");
    if (!a) {
      a = must(await api("POST", "/anchors", { hospitalId: HOSPITAL, buildingId: BUILDING, floorId: FLOORS[node[1]], mapId: map.id, nodeId, type: "QR", label: `${node[3]} QR`, transform: { x: node[4], y: node[5], headingDeg: 0 } }), `anchor ${nodeId}`).anchor;
      console.log("created QR anchor", nodeId);
    }
    qr[nodeId] = { label: node[3], payload: `clinova://anchor/${a.qrCode}` };
  }

  const v = must(await api("POST", `/maps/${map.id}/validate`), "validate").validation;
  console.log(`validation: valid=${v.valid} errors=${v.errors} warnings=${v.warnings}`);
  for (const i of v.issues) console.log(`  ${i.severity} ${i.code}: ${i.message}`);
  if (!v.valid) throw new Error("validation failed — not submitting");

  if (OUT) {
    writeFileSync(join(OUT, "navix-qr-anchors.json"), JSON.stringify({ hospitalId: HOSPITAL, buildingId: BUILDING, anchors: qr }, null, 2));
    console.log("QR payloads written to", join(OUT, "navix-qr-anchors.json"));
  }
  if (!PUBLISH) return console.log("Draft validated. Not published.");

  must(await api("POST", `/maps/${map.id}/submit`), "submit");
  must(await api("POST", `/maps/${map.id}/approve`), "approve");
  const pub = must(await api("POST", `/maps/${map.id}/publish`, { note: "Demonstration layout for NAVIX integration", confirmReplace: true }), "publish").version;
  console.log(`published version ${pub.version}`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
