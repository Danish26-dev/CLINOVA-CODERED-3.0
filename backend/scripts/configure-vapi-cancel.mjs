// Adds appointment cancellation to the CLINOVA Reception assistant:
//   1. Creates the `cancel_appointment` function tool (same server URL and
//      credential as the existing reschedule_appointment tool), or reuses it.
//   2. Updates reschedule_appointment's parameters so the model can say WHICH
//      booking (department / date / time / reference) when there are several.
//   3. Adds the tool to the assistant's model.toolIds (existing ids kept).
//   4. Prompt: "Cancellations are not available as a tool ..." is replaced by
//      instructions to confirm and then use cancel_appointment, and asks which
//      booking first when the caller has several.
// Backs up the assistant JSON first. Dry run by default; --apply to change.
//
//   VAPI_PRIVATE_API_KEY=... VAPI_ASSISTANT_ID=... BACKUP_DIR=... node scripts/configure-vapi-cancel.mjs [--apply]
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const KEY = process.env.VAPI_PRIVATE_API_KEY;
const ID = process.env.VAPI_ASSISTANT_ID;
const APPLY = process.argv.includes("--apply");
if (!KEY || !ID) {
  console.error("Set VAPI_PRIVATE_API_KEY and VAPI_ASSISTANT_ID.");
  process.exit(1);
}
const api = async (method, path, body) => {
  const r = await fetch(`https://api.vapi.ai${path}`, { method, headers: { Authorization: `Bearer ${KEY}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Vapi ${method} ${path} ${r.status}: ${JSON.stringify(j).slice(0, 300)}`);
  return j;
};

const DATE = { type: "string", description: "Date in YYYY-MM-DD format." };
const TIME = { type: "string", description: "Time in 24-hour HH:mm format, e.g. 09:30." };
const SELECTOR = {
  department: { type: "string", description: "Department of the booking the caller means, if they have several." },
  date: { ...DATE, description: "Date (YYYY-MM-DD) of the booking the caller means, if they have several." },
  time: { ...TIME, description: "Time (HH:mm) of the booking the caller means, if they have several." },
  reference: { type: "string", description: "Booking reference, if the caller gives it." },
};
const CANCEL = {
  name: "cancel_appointment",
  description:
    "Cancel the verified caller's appointment. First confirm with the caller which booking and that they want to cancel it. If they have several bookings and it isn't clear which one, call this without details: it returns their bookings so you can ask. Only say it is cancelled when this tool returns 'Cancelled'.",
  parameters: { type: "object", properties: SELECTOR },
};
const RESCHEDULE_PARAMS = { type: "object", properties: { newDate: DATE, newTime: TIME, ...SELECTOR }, required: ["newDate", "newTime"] };

const OLD = "Cancellations are not available as a tool: take the request and use escalate_to_staff.";
const NEW = "To cancel, confirm which booking and that the caller wants to cancel it, then use cancel_appointment. If the caller has several bookings, ask which one (department, date and time) before cancelling or rescheduling.";

const assistant = await api("GET", `/assistant/${ID}`);
const file = join(process.env.BACKUP_DIR || process.cwd(), `vapi-assistant-backup-${Date.now()}.json`);
writeFileSync(file, JSON.stringify(assistant, null, 1));
console.log("backup:", file);

const tools = await api("GET", "/tool?limit=100");
const byName = (n) => tools.find((t) => t.function?.name === n);
const reschedule = byName("reschedule_appointment");
if (!reschedule?.server?.url) throw new Error("reschedule_appointment tool not found: run configure-vapi.mjs first.");
let cancel = byName("cancel_appointment");
console.log(`cancel_appointment tool: ${cancel ? "exists" : "will be created"} | server: same as reschedule_appointment`);
const toolIds = assistant.model?.toolIds ?? [];
const messages = assistant.model?.messages ?? [];
const sys = messages.find((m) => m.role === "system" && typeof m.content === "string");
const hasOld = !!sys?.content.includes(OLD);
const hasNew = !!sys?.content.includes("cancel_appointment");
console.log(`prompt: ${hasOld ? "will replace the 'not available' sentence" : hasNew ? "already mentions cancel_appointment" : "sentence not found: a rule will be appended"}`);
if (!APPLY) {
  console.log("DRY RUN. Add --apply to update.");
  process.exit(0);
}

if (!cancel) cancel = await api("POST", "/tool", { type: "function", function: CANCEL, server: { ...reschedule.server } });
await api("PATCH", `/tool/${reschedule.id}`, { function: { ...reschedule.function, parameters: RESCHEDULE_PARAMS } });
let content = sys?.content ?? "";
if (hasOld) content = content.split(OLD).join(NEW);
else if (!hasNew) content += `\n\n${NEW}`;
if (!content.includes("- cancel_appointment:")) content = content.replace(/(- reschedule_appointment:[^\n]*\n)/, "$1- cancel_appointment: cancel one of the verified caller's bookings (confirm first; ask which if several).\n");
const nextMessages = messages.map((m) => (m === sys ? { ...m, content } : m));
const nextIds = [...new Set([...toolIds, cancel.id])];
const after = await api("PATCH", `/assistant/${ID}`, { model: { ...assistant.model, toolIds: nextIds, messages: nextMessages } });
const p = after.model?.messages?.find((m) => m.role === "system")?.content ?? "";
console.log(`applied. toolIds ${toolIds.length} -> ${after.model?.toolIds?.length} | has cancel tool: ${after.model?.toolIds?.includes(cancel.id)} | prompt mentions cancel_appointment: ${p.includes("cancel_appointment")} | still says not available: ${p.includes(OLD)}`);
