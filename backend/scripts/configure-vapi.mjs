// Connects the EXISTING CLINOVA Reception assistant to this backend.
//
// What it changes (and nothing else):
//   1. Creates the 8 CLINOVA Function tools in Vapi (skips any that already
//      exist by name), each pointing at POST <webhook> with your credential.
//   2. Adds those tool IDs to the assistant's model.toolIds — the existing
//      model object (provider, model, messages, temperature...) is read first
//      and sent back unchanged apart from toolIds.
//   3. Sets assistant.server = { url: <webhook>, credentialId } and merges the
//      required serverMessages into the existing list.
//   4. Optional (--update-prompt): replaces the prompt sentences that say no
//      backend integrations are configured (they would stop the model from
//      using the tools) and adds a short tool-usage section. Exact text
//      replacements only; aborts if a target sentence isn't found. If the
//      prompt has none of the targets, the CLINOVA rules are appended once.
//   Before --apply changes anything, the full current assistant JSON is saved
//   to BACKUP_DIR (default: the current directory) so it can be restored.
// Voice, transcriber, language, interruption settings and the phone number
// are never sent, so they are never modified.
//
// Dry run by default — prints the plan. Add --apply to make the changes.
//
//   VAPI_PRIVATE_API_KEY=...            (Vapi dashboard -> API Keys -> private key)
//   VAPI_ASSISTANT_ID=...               (the existing CLINOVA Reception assistant)
//   VAPI_CREDENTIAL_ID=...              (Bearer Token custom credential whose token
//                                         equals the clinova-vapi-webhook-token secret)
//   CLINOVA_WEBHOOK_URL=https://<service>/api/vapi/webhook
//   node scripts/configure-vapi.mjs [--apply] [--update-prompt]
import { writeFileSync } from "node:fs";
import { join } from "node:path";
const API = "https://api.vapi.ai";
const KEY = process.env.VAPI_PRIVATE_API_KEY;
const ASSISTANT_ID = process.env.VAPI_ASSISTANT_ID;
const CREDENTIAL_ID = process.env.VAPI_CREDENTIAL_ID;
const WEBHOOK = process.env.CLINOVA_WEBHOOK_URL;
const APPLY = process.argv.includes("--apply");
const UPDATE_PROMPT = process.argv.includes("--update-prompt");
const BACKUP_DIR = process.env.BACKUP_DIR || process.cwd();

for (const [name, value] of Object.entries({ VAPI_PRIVATE_API_KEY: KEY, VAPI_ASSISTANT_ID: ASSISTANT_ID, VAPI_CREDENTIAL_ID: CREDENTIAL_ID, CLINOVA_WEBHOOK_URL: WEBHOOK })) {
  if (!value) {
    console.error(`Missing ${name}. See the header of this file.`);
    process.exit(1);
  }
}

const REQUIRED_SERVER_MESSAGES = ["status-update", "transcript", "speech-update", "conversation-update", "tool-calls", "end-of-call-report", "hang", "provider.failed", "language-change-detected"];
// Vapi doesn't retry server messages by default. The backend is idempotent
// (call ID / toolCallId), so retries are safe; auth/validation errors aren't retried.
const BACKOFF_PLAN = { type: "exponential", maxRetries: 2, baseDelaySeconds: 1, excludedStatusCodes: [400, 401, 403, 404] };

const DATE = { type: "string", description: "Date in YYYY-MM-DD format. Convert relative dates like 'tomorrow' to an absolute date first." };
const TIME = { type: "string", description: "Time in 24-hour HH:mm format, e.g. 09:30 or 14:00." };

const TOOLS = [
  {
    name: "lookup_patient",
    description: "Verify the caller as a patient using the phone number they are calling from. Call this early when the caller wants to check, change or follow up on something. Never identify a patient by name alone.",
    parameters: { type: "object", properties: { phone: { type: "string", description: "Only if the caller explicitly gives a phone number. Normally omit — the calling number is used." } } },
  },
  {
    name: "check_appointment_availability",
    description: "Check real appointment slots for a department on a date. Always call this before offering times; never guess availability.",
    parameters: { type: "object", properties: { department: { type: "string", description: "Department name, e.g. Cardiology, Orthopaedics, General Medicine, Paediatrics, Diagnostics." }, preferredDate: DATE, preferredTime: TIME }, required: ["department", "preferredDate"] },
  },
  {
    name: "book_appointment",
    description: "Book an appointment after the caller has chosen a department, date and an available time and confirmed it. Only tell the caller it is booked if this returns a booking reference.",
    parameters: { type: "object", properties: { department: { type: "string" }, date: DATE, time: TIME, patientName: { type: "string", description: "Caller's name, required for new patients." }, doctorPreference: { type: "string" } }, required: ["department", "date", "time"] },
  },
  {
    name: "reschedule_appointment",
    description: "Move the verified caller's existing active appointment to a new date and time. Check availability first.",
    parameters: { type: "object", properties: { newDate: DATE, newTime: TIME }, required: ["newDate", "newTime"] },
  },
  {
    name: "get_department_information",
    description: "Answer questions about the hospital (hours, departments, visiting hours, procedures, billing process) from approved hospital documents only.",
    parameters: { type: "object", properties: { question: { type: "string", description: "The caller's question, in English." } }, required: ["question"] },
  },
  {
    name: "get_queue_status",
    description: "Check the live queue. Returns unavailable if the hospital has no live queue feed.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "get_administrative_status",
    description: "Check billing or report-readiness STATUS for the verified caller. Never interpret report contents or give medical conclusions.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "escalate_to_staff",
    description: "Hand the caller to hospital staff. Use immediately for any urgent or emergency situation, when the caller asks for a human, or when you cannot confidently understand or complete the request.",
    parameters: {
      type: "object",
      properties: {
        reason: { type: "string" },
        urgency: { type: "string", enum: ["low", "medium", "high", "emergency"] },
        context: { type: "string", description: "One or two sentences of context for staff." },
        requestedDepartment: { type: "string" },
      },
      required: ["reason", "urgency"],
    },
  },
];

// Exact sentence replacements for prompts written before the backend tools
// existed. Each `from` must appear verbatim; otherwise nothing is changed.
const PROMPT_REPLACEMENTS = [
  {
    from: "- No appointment, patient-record, or hospital backend integrations are currently configured. Therefore, collect the request without claiming completion and explain that human follow-up is needed. Do not invent doctors, slots, appointment IDs, confirmation numbers, fees, policies, or system results.",
    to: "- Verify the caller with lookup_patient (it uses the number they are calling from). Call check_appointment_availability before offering any time, and only offer the times it returns. Call book_appointment or reschedule_appointment only after the caller confirms the details, and say it is booked or changed only when the tool returns a booking reference or a Rescheduled result. For tools, convert dates to YYYY-MM-DD and times to 24-hour HH:mm. Cancellations are not available as a tool: take the request and use escalate_to_staff. Do not invent doctors, slots, appointment IDs, confirmation numbers, fees, policies, or system results.",
  },
  {
    from: "An emergency transfer destination is not currently configured, so never claim you are transferring the caller.",
    to: 'Immediately call escalate_to_staff with urgency "emergency" so hospital staff are alerted. Live call transfer is not available, so never claim you are transferring the caller.',
  },
  {
    from: "A transfer/callback tool and destination are not currently configured, so explain that limitation honestly and provide only verified alternative contact information if available.",
    to: "Use escalate_to_staff to alert hospital staff, who will follow up with the caller; share the hospital contact number only if the tool returns one. Live call transfer is not available, so never claim you are transferring the caller.",
  },
  {
    from: "These backend agents and tools are not currently configured. Do not claim any has performed an operation. Explain the limitation and offer human assistance.",
    to: "Only the reception tools named in this prompt are live. Do not claim any other agent has performed an operation; offer human assistance instead.",
  },
];

const PROMPT_TOOLS_SECTION = `

AVAILABLE HOSPITAL TOOLS
Today is {{"now" | date: "%A, %Y-%m-%d", "Asia/Kolkata"}} (India time). Use it to turn "today", "tomorrow" or a weekday into a YYYY-MM-DD date for the tools.
- lookup_patient: verify the caller by their calling number; tells you new vs returning and any active appointment.
- check_appointment_availability, book_appointment, reschedule_appointment: real slots and bookings.
- get_department_information: hospital hours, departments, visiting hours, procedures and billing process, from approved hospital documents. If it cannot confirm something, say so.
- get_queue_status: live queue, if the hospital provides it.
- get_administrative_status: billing or report-readiness status only; never interpret results.
- escalate_to_staff: alert hospital staff (use urgency "emergency" for anything potentially life-threatening).`;

// Added after a real call where the assistant ended the call in the same
// turn as a successful reschedule, so the caller never heard the result.
const ENDING_ANCHOR = "Use the native end-call tool when the conversation is clearly complete.";
const ENDING_RULE =
  "After any tool returns, tell the caller the result in your next reply. Never use the end-call tool in the same turn as another tool. End the call only after the caller has heard the outcome and said they need nothing else.";

const PROMPT_MARKER = "[CLINOVA OPERATING RULES]";
const PROMPT_RULES = `

${PROMPT_MARKER}
You are an administrative hospital receptionist. You never diagnose, recommend treatment, prescribe medication, interpret lab reports, or decide that a patient is safe to wait.
- Use the hospital tools for any fact about patients, appointments, availability or hospital policy. Never invent availability, doctors, policies or booking confirmations.
- Only confirm a booking or reschedule when the tool returns a reference or a "Rescheduled" result.
- If the caller describes an urgent or emergency situation (for example chest pain, difficulty breathing, heavy bleeding, unconsciousness, stroke signs, thoughts of self-harm): stop routine booking, tell them calmly to contact emergency services or go to the nearest emergency department now, and call escalate_to_staff with urgency "emergency".
- Reply in the caller's language (English, Hindi or Kannada; Hindi-English mixing is fine). If you cannot confidently understand a critical request, ask them to repeat it, or escalate to staff.`;

async function vapi(method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
}

async function main() {
  console.log(APPLY ? "APPLY MODE — changes will be made.\n" : "DRY RUN — no changes. Re-run with --apply.\n");

  const assistant = await vapi("GET", `/assistant/${ASSISTANT_ID}`);
  let backupPath = null;
  if (APPLY) {
    backupPath = join(BACKUP_DIR, `vapi-assistant-backup-${Date.now()}.json`);
    writeFileSync(backupPath, JSON.stringify(assistant, null, 2));
  }
  console.log(`Assistant: ${assistant.name ?? assistant.id}`);
  console.log(`  current server.url: ${assistant.server?.url ?? "(none)"}`);
  console.log(`  current serverMessages: ${(assistant.serverMessages ?? []).join(", ") || "(Vapi default)"}`);
  console.log(`  current model: ${assistant.model?.provider}/${assistant.model?.model}, toolIds: ${(assistant.model?.toolIds ?? []).length}`);

  const existingTools = await vapi("GET", "/tool?limit=1000");
  const byName = new Map(existingTools.filter((t) => t.type === "function").map((t) => [t.function?.name, t]));

  const toolIds = [];
  for (const def of TOOLS) {
    const found = byName.get(def.name);
    if (found) {
      console.log(`  tool ${def.name}: exists (${found.id}) — server ${found.server?.url === WEBHOOK ? "OK" : `points at ${found.server?.url}`}`);
      if (APPLY && found.server?.url !== WEBHOOK) {
        await vapi("PATCH", `/tool/${found.id}`, { server: { url: WEBHOOK, credentialId: CREDENTIAL_ID } });
        console.log(`    -> server url updated`);
      }
      toolIds.push(found.id);
      continue;
    }
    console.log(`  tool ${def.name}: will be created`);
    if (APPLY) {
      const created = await vapi("POST", "/tool", {
        type: "function",
        function: { name: def.name, description: def.description, parameters: def.parameters },
        server: { url: WEBHOOK, credentialId: CREDENTIAL_ID, timeoutSeconds: 20 },
      });
      toolIds.push(created.id);
      console.log(`    -> created ${created.id}`);
    }
  }

  const mergedToolIds = Array.from(new Set([...(assistant.model?.toolIds ?? []), ...toolIds]));
  const mergedServerMessages = Array.from(new Set([...(assistant.serverMessages ?? []), ...REQUIRED_SERVER_MESSAGES]));
  const model = { ...assistant.model, toolIds: mergedToolIds };

  if (UPDATE_PROMPT) {
    const messages = Array.isArray(model.messages) ? [...model.messages] : [];
    const sysIdx = messages.findIndex((m) => m.role === "system");
    const current = sysIdx >= 0 ? String(messages[sysIdx].content) : "";
    let next = current;
    if (current.includes("AVAILABLE HOSPITAL TOOLS") || current.includes(PROMPT_MARKER)) {
      console.log("\n  system prompt: tool sections already present");
    } else {
      const found = PROMPT_REPLACEMENTS.filter((r) => current.includes(r.from));
      if (found.length === PROMPT_REPLACEMENTS.length) {
        for (const r of PROMPT_REPLACEMENTS) next = next.replace(r.from, r.to);
        next += PROMPT_TOOLS_SECTION;
        console.log("\n  system prompt changes:");
        for (const r of PROMPT_REPLACEMENTS) console.log(`    - REMOVE: ${r.from}\n      ADD:    ${r.to}\n`);
        console.log(`    - APPEND:${PROMPT_TOOLS_SECTION.replace(/\n/g, "\n      ")}`);
      } else if (found.length === 0) {
        next = `${current}${PROMPT_RULES}`;
        console.log("\n  system prompt: no known 'not configured' sentences found — CLINOVA operating rules will be appended");
      } else {
        throw new Error(`Only ${found.length}/${PROMPT_REPLACEMENTS.length} expected prompt sentences were found; the prompt was edited since this script was written. Update it by hand instead of partially.`);
      }
    }
    // Ending rule: inserted right after the existing end-call sentence (or
    // appended), once.
    if (!next.includes(ENDING_RULE)) {
      next = next.includes(ENDING_ANCHOR) ? next.replace(ENDING_ANCHOR, `${ENDING_ANCHOR} ${ENDING_RULE}`) : `${next}\n\n${ENDING_RULE}`;
      console.log(`\n  system prompt: ADD ending rule -> ${ENDING_RULE}`);
    } else {
      console.log("  system prompt: ending rule already present");
    }
    if (next !== current) {
      if (sysIdx >= 0) messages[sysIdx] = { ...messages[sysIdx], content: next };
      else messages.unshift({ role: "system", content: next.trim() });
      model.messages = messages;
      console.log(`  system prompt length: ${current.length} -> ${next.length} chars`);
    }
  }

  const patch = { model, server: { url: WEBHOOK, credentialId: CREDENTIAL_ID, timeoutSeconds: 20, backoffPlan: BACKOFF_PLAN }, serverMessages: mergedServerMessages };
  console.log(`\nAssistant patch: server.url -> ${WEBHOOK}; serverMessages -> ${mergedServerMessages.join(", ")}; toolIds -> ${mergedToolIds.length}`);

  if (!APPLY) {
    console.log("\nDry run complete. Nothing was changed.");
    return;
  }
  if (toolIds.length !== TOOLS.length) throw new Error("Not all tools were created — assistant not patched.");
  await vapi("PATCH", `/assistant/${ASSISTANT_ID}`, patch);
  console.log(`(backup of the previous assistant config: ${backupPath})`);
  const after = await vapi("GET", `/assistant/${ASSISTANT_ID}`);
  console.log(`\nDone. server.url=${after.server?.url}; toolIds=${after.model?.toolIds?.length}; voice=${after.voice?.provider ?? "unchanged"}; transcriber=${after.transcriber?.provider ?? "unchanged"}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
