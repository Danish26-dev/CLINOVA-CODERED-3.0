// Enables emergency call transfer on the CLINOVA Reception assistant:
//   1. monitorPlan.controlEnabled = true, so every call has a controlUrl the
//      CLINOVA server uses to transfer urgent calls to the hospital's
//      escalation number (see backend/src/services/callTransfer.ts).
//   2. Prompt: the sentences saying live transfer isn't available are
//      replaced with "the system connects the caller; say so briefly".
// Everything else on the assistant is sent back unchanged. The full current
// assistant JSON is backed up first. Dry run by default; --apply to change.
//
//   VAPI_PRIVATE_API_KEY=... VAPI_ASSISTANT_ID=... BACKUP_DIR=... node scripts/configure-vapi-transfer.mjs [--apply]
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const KEY = process.env.VAPI_PRIVATE_API_KEY;
const ID = process.env.VAPI_ASSISTANT_ID;
const APPLY = process.argv.includes("--apply");
if (!KEY || !ID) {
  console.error("Set VAPI_PRIVATE_API_KEY and VAPI_ASSISTANT_ID.");
  process.exit(1);
}
const api = (method, body) =>
  fetch(`https://api.vapi.ai/assistant/${ID}`, { method, headers: { Authorization: `Bearer ${KEY}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => {
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Vapi ${method} ${r.status}: ${JSON.stringify(j).slice(0, 300)}`);
    return j;
  });

const NO_TRANSFER = "Live call transfer is not available, so never claim you are transferring the caller.";
const WITH_TRANSFER = "For emergency or high urgency escalations the system then connects the caller to the hospital's emergency desk automatically: tell them briefly to stay on the line, and do not end the call yourself.";

const a = await api("GET");
const file = join(process.env.BACKUP_DIR || process.cwd(), `vapi-assistant-backup-${Date.now()}.json`);
writeFileSync(file, JSON.stringify(a, null, 1));
console.log("backup:", file);

const messages = (a.model?.messages ?? []).map((m) => (m.role === "system" && typeof m.content === "string" ? { ...m, content: m.content.split(NO_TRANSFER).join(WITH_TRANSFER) } : m));
const replaced = (a.model?.messages ?? []).reduce((n, m) => n + (typeof m.content === "string" ? m.content.split(NO_TRANSFER).length - 1 : 0), 0);
const monitorPlan = { ...(a.monitorPlan ?? {}), controlEnabled: true };
console.log(`monitorPlan.controlEnabled: ${a.monitorPlan?.controlEnabled ?? "(default)"} -> true`);
console.log(`prompt sentences replaced: ${replaced}`);
if (!APPLY) {
  console.log("DRY RUN. Add --apply to update the assistant.");
  process.exit(0);
}
const patch = { monitorPlan, ...(replaced ? { model: { ...a.model, messages } } : {}) };
const after = await api("PATCH", patch);
console.log("applied. controlEnabled =", after.monitorPlan?.controlEnabled, "| prompt still says no-transfer:", (after.model?.messages ?? []).some((m) => typeof m.content === "string" && m.content.includes(NO_TRANSFER)));
