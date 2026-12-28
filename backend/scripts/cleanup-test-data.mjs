// Removes records created by the automated test scripts from Firestore so
// the demo hospital looks clean. Dry run by default; --apply deletes.
// A full JSON backup of everything selected is written first (--backup <dir>).
//
// Selected:
//   - patients named "Navix Test", "Navix Demo", "Test Patient", "Asha Rao" (+ their
//     appointments and patient journeys)
//   - call sessions whose id starts with a test prefix (+ their call events
//     and transcripts)
//   - escalations linked to those calls or patients, or raised by NAVIX tests
//   - AirGent deployments (+ photos): all on CLN-HOSP-TEST, and on other
//     hospitals only those created before --deployments-before <ISO time>
// Never selected: real Vapi calls (UUID ids), other patients, audit logs.
//
//   GOOGLE_CLOUD_PROJECT=voyagehack-2 node scripts/cleanup-test-data.mjs --backup <dir> [--deployments-before <ISO>] [--apply]
import { Firestore } from "@google-cloud/firestore";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const APPLY = process.argv.includes("--apply");
const bIdx = process.argv.indexOf("--backup");
const BACKUP = bIdx > 0 ? process.argv[bIdx + 1] : null;
if (!BACKUP) {
  console.error("Pass --backup <dir> (a backup is always written first).");
  process.exit(1);
}
const db = new Firestore({ ignoreUndefinedProperties: true });
const TEST_NAMES = new Set(["Navix Test", "Navix Demo", "Test Patient", "Asha Rao"]);
const dIdx = process.argv.indexOf("--deployments-before");
const DEPLOY_CUTOFF = dIdx > 0 ? new Date(process.argv[dIdx + 1]) : null;
if (DEPLOY_CUTOFF && Number.isNaN(DEPLOY_CUTOFF.getTime())) {
  console.error("--deployments-before needs an ISO time.");
  process.exit(1);
}
const TEST_CALL = /^(e2e-|navix-|navix-ui-|navix-e2e-|smoke-test-|lifecycle-test-|prod-socket-test-|prod-verify-|socket-test-|auth-|contact-check-|ui-verify-)/;
const HOSPITALS = ["CLN-HOSP-0001", "CLN-HOSP-TEST"];

const selected = {}; // collection -> [{id, data}]
const add = (col, doc) => (selected[col] ??= []).push({ id: doc.id, data: doc.data() });

for (const h of HOSPITALS) {
  const patients = (await db.collection("patients").where("hospitalId", "==", h).get()).docs.filter((d) => TEST_NAMES.has(d.data().name));
  const patientIds = new Set(patients.map((d) => d.id));
  patients.forEach((d) => add("patients", d));
  for (const d of (await db.collection("appointments").where("hospitalId", "==", h).get()).docs) if (patientIds.has(d.data().patientId)) add("appointments", d);
  for (const d of (await db.collection("patient_journeys").where("hospitalId", "==", h).get()).docs) if (patientIds.has(d.data().patientId)) add("patient_journeys", d);

  const calls = (await db.collection("clinova_call_sessions").where("hospitalId", "==", h).get()).docs.filter((d) => TEST_CALL.test(d.id));
  const callIds = new Set(calls.map((d) => d.id));
  calls.forEach((d) => add("clinova_call_sessions", d));
  for (const d of (await db.collection("escalations").where("hospitalId", "==", h).get()).docs) {
    const e = d.data();
    if ((e.callId && callIds.has(e.callId)) || (e.patientId && patientIds.has(e.patientId)) || (e.callId && TEST_CALL.test(e.callId))) add("escalations", d);
  }
  for (const id of callIds) {
    for (const d of (await db.collection("clinova_call_events").where("callId", "==", id).get()).docs) add("clinova_call_events", d);
    for (const d of (await db.collection("transcripts").where("callId", "==", id).get()).docs) add("transcripts", d);
  }

  for (const d of (await db.collection("airgent_deployments").where("hospitalId", "==", h).get()).docs) {
    const created = d.data().createdAt?.toDate?.() ?? null;
    if (h !== "CLN-HOSP-TEST" && !(DEPLOY_CUTOFF && created && created < DEPLOY_CUTOFF)) continue;
    for (const p of (await d.ref.collection("photos").get()).docs) (selected["airgent_photos"] ??= []).push({ id: p.id, path: p.ref.path, data: { bytes: "(omitted)" } });
    add("airgent_deployments", d);
  }
}

const counts = Object.fromEntries(Object.entries(selected).map(([k, v]) => [k, v.length]));
console.log(APPLY ? "APPLY — deleting:" : "DRY RUN — would delete:", JSON.stringify(counts));
const file = join(BACKUP, `clinova-test-data-backup-${Date.now()}.json`);
writeFileSync(file, JSON.stringify(selected, (_k, v) => (v && typeof v === "object" && typeof v.toDate === "function" ? v.toDate().toISOString() : v), 1));
console.log("backup written:", file);
if (!APPLY) process.exit(0);

let deleted = 0;
for (const [col, docs] of Object.entries(selected)) {
  for (let i = 0; i < docs.length; i += 400) {
    const batch = db.batch();
    for (const d of docs.slice(i, i + 400)) batch.delete(d.path ? db.doc(d.path) : db.collection(col).doc(d.id));
    await batch.commit();
    deleted += Math.min(400, docs.length - i);
  }
}
console.log("deleted:", deleted);
