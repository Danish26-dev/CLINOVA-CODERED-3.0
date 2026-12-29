// Adds a department to a hospital (Firestore hospital doc + the approved
// "Departments" knowledge document Reception grounds its answers on).
// Idempotent.
//
//   GOOGLE_CLOUD_PROJECT=voyagehack-2 node scripts/add-department.mjs CLN-HOSP-0001 Gynaecology
import { Firestore, FieldValue } from "@google-cloud/firestore";

const [hospitalId, name] = process.argv.slice(2);
if (!hospitalId || !name) {
  console.error("usage: node scripts/add-department.mjs <hospitalId> <Department>");
  process.exit(1);
}
const db = new Firestore({ ignoreUndefinedProperties: true });
const ref = db.collection("hospitals").doc(hospitalId);
const snap = await ref.get();
if (!snap.exists) throw new Error(`hospital ${hospitalId} not found`);
const departments = snap.data().departments ?? [];
if (!departments.includes(name)) {
  await ref.set({ departments: [...departments, name], updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  console.log("hospital departments:", [...departments, name].join(", "));
} else console.log("already present:", departments.join(", "));

const docs = await db.collection("knowledge_documents").where("hospitalId", "==", hospitalId).where("category", "==", "departments").get();
const all = (await ref.get()).data().departments;
const text = `Departments available: ${all.slice(0, -1).join(", ")}, and ${all.at(-1)}.`;
for (const d of docs.docs) {
  if (d.data().content === text) continue;
  await d.ref.set({ content: text, version: (d.data().version ?? 1) + 1, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  console.log("knowledge doc updated:", d.id, "→", text);
}
if (docs.empty) console.log("no departments knowledge doc found (collection knowledge_documents)");
