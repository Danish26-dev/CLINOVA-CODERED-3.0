import type { Asset, GraphPatch } from "../../models/schemas.js";
import { COL, docKey } from "../../repositories/store.js";
import { forbidden } from "../../utils/errors.js";
import type { Deps } from "../deps.js";
import type { SpatialService } from "../spatial/spatialService.js";

/** Fictional hospital for demonstrations and tests. Isolated by its own hospital id; resetting it never touches any other hospital. */
export const DEMO_HOSPITAL_ID = "SPATIAL-DEMO-HOSPITAL";
export const DEMO_BUILDING_ID = "MAIN-BLOCK";
export const DEMO_FLOORS = { ground: "MAIN-BLOCK-L0", first: "MAIN-BLOCK-L1", second: "MAIN-BLOCK-L2" } as const;
const ACTOR = "demo-seed";

type N = { id: string; f: keyof typeof DEMO_FLOORS; type: GraphPatch["nodes"][number]["type"]; label: string; x: number; y: number; restricted?: boolean };

const NODES: N[] = [
  { id: "G-ENTRANCE", f: "ground", type: "ENTRANCE", label: "Main Entrance", x: 0, y: 0 },
  { id: "G-EXIT", f: "ground", type: "EXIT", label: "Exit", x: 0, y: -6 },
  { id: "G-RECEPTION", f: "ground", type: "RECEPTION", label: "Reception", x: 0, y: 12 },
  { id: "G-WAITING", f: "ground", type: "WAITING_AREA", label: "Waiting Area", x: 8, y: 12 },
  { id: "G-J1", f: "ground", type: "JUNCTION", label: "Main corridor junction", x: 0, y: 20 },
  { id: "G-OPD", f: "ground", type: "OPD", label: "OPD", x: -10, y: 20 },
  { id: "G-PHARMACY", f: "ground", type: "PHARMACY", label: "Pharmacy", x: 10, y: 20 },
  { id: "G-BILLING", f: "ground", type: "BILLING", label: "Billing", x: 10, y: 28 },
  { id: "G-LIFT", f: "ground", type: "ELEVATOR", label: "Lift (Ground Floor)", x: 0, y: 28 },
  { id: "G-STAIRS", f: "ground", type: "STAIRS", label: "Stairs (Ground Floor)", x: -4, y: 28 },
  { id: "F-LIFT", f: "first", type: "ELEVATOR", label: "Lift (First Floor)", x: 0, y: 28 },
  { id: "F-STAIRS", f: "first", type: "STAIRS", label: "Stairs (First Floor)", x: -4, y: 28 },
  { id: "F-J1", f: "first", type: "JUNCTION", label: "First floor junction", x: 0, y: 20 },
  { id: "F-CARDIOLOGY", f: "first", type: "CONSULTATION_ROOM", label: "Cardiology", x: -10, y: 20 },
  { id: "F-DIAGNOSTICS", f: "first", type: "LABORATORY", label: "Diagnostics", x: 10, y: 20 },
  { id: "F-RADIOLOGY", f: "first", type: "RADIOLOGY", label: "Radiology", x: 10, y: 30 },
  { id: "S-LIFT", f: "second", type: "ELEVATOR", label: "Lift (Second Floor)", x: 0, y: 28 },
  { id: "S-J1", f: "second", type: "JUNCTION", label: "Second floor junction", x: 0, y: 20 },
  { id: "S-ORTHO", f: "second", type: "CONSULTATION_ROOM", label: "Orthopaedics", x: -10, y: 20 },
  { id: "S-OT", f: "second", type: "RESTRICTED", label: "Operation Theatre (staff only)", x: 10, y: 20, restricted: true },
];

const WALK: Array<[string, string, boolean?]> = [
  ["G-ENTRANCE", "G-RECEPTION"], ["G-ENTRANCE", "G-EXIT"], ["G-RECEPTION", "G-WAITING"], ["G-RECEPTION", "G-J1"], ["G-J1", "G-OPD"], ["G-J1", "G-PHARMACY"],
  ["G-PHARMACY", "G-BILLING"], ["G-J1", "G-LIFT"], ["G-J1", "G-STAIRS"],
  ["F-LIFT", "F-J1"], ["F-STAIRS", "F-J1"], ["F-J1", "F-CARDIOLOGY"], ["F-J1", "F-DIAGNOSTICS"], ["F-DIAGNOSTICS", "F-RADIOLOGY"],
  ["S-LIFT", "S-J1"], ["S-J1", "S-ORTHO"], ["S-J1", "S-OT", true],
];

const DESTINATIONS: Array<[string, string[], string[]]> = [
  ["G-ENTRANCE", ["Entrance"], ["ARRIVA"]], ["G-RECEPTION", ["Front desk"], ["ARRIVA", "NAVIX"]], ["G-WAITING", [], ["ARRIVA"]], ["G-OPD", ["Outpatient"], ["CONSULTA"]],
  ["G-PHARMACY", ["Chemist"], ["CONTINUA"]], ["G-BILLING", ["Cashier"], ["CONTINUA"]], ["G-EXIT", [], ["CONTINUA"]],
  ["F-CARDIOLOGY", ["Heart clinic"], ["CONSULTA"]], ["F-DIAGNOSTICS", ["Lab", "Pathology"], ["SERVIX"]], ["F-RADIOLOGY", ["X-ray", "Scan"], ["SERVIX"]], ["S-ORTHO", ["Bone clinic"], ["CONSULTA"]],
];

export async function seedDemo(d: Deps, spatial: SpatialService): Promise<{ mapId: string; version: number }> {
  await spatial.createBuilding({ hospitalId: DEMO_HOSPITAL_ID, buildingId: DEMO_BUILDING_ID, name: "Main Block (DEMO)" }, ACTOR);
  const levels: Array<[keyof typeof DEMO_FLOORS, number, string, number]> = [["ground", 0, "Ground Floor", 0], ["first", 1, "First Floor", 4.2], ["second", 2, "Second Floor", 8.4]];
  for (const [k, level, name, elevationM] of levels) {
    await spatial.createFloor({ hospitalId: DEMO_HOSPITAL_ID, buildingId: DEMO_BUILDING_ID, floorId: DEMO_FLOORS[k], level, name, elevationM, floorHeightM: 4.2 }, ACTOR);
  }
  const map = await spatial.ensureMap(DEMO_HOSPITAL_ID, DEMO_BUILDING_ID);
  const qrEntrance = await spatial.anchors.create({ id: "ANCHOR-DEMO-ENTRANCE", hospitalId: DEMO_HOSPITAL_ID, buildingId: DEMO_BUILDING_ID, floorId: DEMO_FLOORS.ground, mapId: map.id, nodeId: "G-ENTRANCE", type: "QR", label: "Entrance QR marker", transform: { x: 0, y: 0, headingDeg: 0 } }, ACTOR);
  const qrReception = await spatial.anchors.create({ id: "ANCHOR-DEMO-RECEPTION", hospitalId: DEMO_HOSPITAL_ID, buildingId: DEMO_BUILDING_ID, floorId: DEMO_FLOORS.ground, mapId: map.id, nodeId: "G-RECEPTION", type: "QR", label: "Reception QR marker", transform: { x: 0, y: 12, headingDeg: 0 } }, ACTOR);
  const anchorFor: Record<string, string> = { "G-ENTRANCE": qrEntrance.id, "G-RECEPTION": qrReception.id };

  const patch: GraphPatch = {
    nodes: NODES.map((n) => ({
      id: n.id, floorId: DEMO_FLOORS[n.f], type: n.type, label: n.label, position: { x: n.x, y: n.y }, positionKnown: true, coordinateFrame: "FLOOR" as const,
      anchorId: anchorFor[n.id], restricted: !!n.restricted, verified: true,
    })),
    edges: [
      ...WALK.map(([a, b, restricted], i) => ({ id: `E-${i + 1}`, fromNodeId: a, toNodeId: b, bidirectional: true, traversal: "WALK" as const, accessible: true, restricted: !!restricted })),
      { id: "E-LIFT-01", fromNodeId: "G-LIFT", toNodeId: "F-LIFT", bidirectional: true, traversal: "ELEVATOR" as const, accessible: true, restricted: false },
      { id: "E-LIFT-12", fromNodeId: "F-LIFT", toNodeId: "S-LIFT", bidirectional: true, traversal: "ELEVATOR" as const, accessible: true, restricted: false },
      { id: "E-STAIRS-01", fromNodeId: "G-STAIRS", toNodeId: "F-STAIRS", bidirectional: true, traversal: "STAIRS" as const, accessible: false, restricted: false },
    ],
    destinations: DESTINATIONS.map(([nodeId, aliases, airgents], i) => ({
      id: `DST-${nodeId}`, nodeId, name: NODES.find((n) => n.id === nodeId)!.label, category: NODES.find((n) => n.id === nodeId)!.type as never, aliases, airgents: airgents as never, description: i === 0 ? "Demonstration data" : undefined,
    })),
    anchors: [], deletedNodeIds: [], deletedEdgeIds: [], deletedDestinationIds: [],
  };
  await spatial.applyPatch(map.id, patch, ACTOR);
  await d.store.set(COL.maps, map.id, { ...(await spatial.getMap(map.id)), isDemo: true, name: "Main Block map (DEMO DATA)" });
  await spatial.submit(map.id, ACTOR);
  await spatial.approve(map.id, ACTOR);
  const v = await spatial.publish(map.id, { note: "Seeded demonstration data", confirmReplace: true }, ACTOR);
  return { mapId: map.id, version: v.version };
}

/** Deletes everything owned by the demo hospital id. Refuses any other hospital id. */
export async function resetDemo(d: Deps, hospitalId: string): Promise<{ deleted: number }> {
  if (hospitalId !== DEMO_HOSPITAL_ID) throw forbidden("Only the demonstration hospital can be reset.");
  let deleted = 0;
  for (const col of Object.values(COL)) {
    if (col === COL.audit) continue; // the audit trail is append-only
    for (const row of await d.store.list<{ id: string; objectPath?: string }>(col, { hospitalId })) {
      if (col === COL.assets) await d.objects.delete((row as Asset).objectPath);
      const graphDoc = col === COL.nodes || col === COL.edges || col === COL.destinations;
      await d.store.delete(col, graphDoc ? docKey((row as { mapId: string }).mapId, row.id) : row.id);
      deleted++;
    }
  }
  return { deleted };
}
