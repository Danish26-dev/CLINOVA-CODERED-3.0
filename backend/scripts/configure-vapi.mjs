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
//   4. Optional (--append-prompt): appends the CLINOVA operating rules to the
//      existing system prompt, once. Off by default.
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
//   node scripts/configure-vapi.mjs [--apply] [--append-prompt]
const API = "https://api.vapi.ai";
const KEY = process.env.VAPI_PRIVATE_API_KEY;
const ASSISTANT_ID = process.env.VAPI_ASSISTANT_ID;
const CREDENTIAL_ID = process.env.VAPI_CREDENTIAL_ID;
const WEBHOOK = process.env.CLINOVA_WEBHOOK_URL;
const APPLY = process.argv.includes("--apply");
const APPEND_PROMPT = process.argv.includes("--append-prompt");

for (const [name, value] of Object.entries({ VAPI_PRIVATE_API_KEY: KEY, VAPI_ASSISTANT_ID: ASSISTANT_ID, VAPI_CREDENTIAL_ID: CREDENTIAL_ID, CLINOVA_WEBHOOK_URL: WEBHOOK })) {
  if (!value) {
    console.error(`Missing ${name}. See the header of this file.`);
    process.exit(1);
  }
}

const REQUIRED_SERVER_MESSAGES = ["status-update", "transcript", "speech-update", "conversation-update", "tool-calls", "end-of-call-report", "hang"];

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

  if (APPEND_PROMPT) {
    const messages = Array.isArray(model.messages) ? [...model.messages] : [];
    const sysIdx = messages.findIndex((m) => m.role === "system");
    if (sysIdx >= 0 && !String(messages[sysIdx].content).includes(PROMPT_MARKER)) {
      messages[sysIdx] = { ...messages[sysIdx], content: `${messages[sysIdx].content}${PROMPT_RULES}` };
      console.log("  system prompt: CLINOVA operating rules will be appended");
    } else if (sysIdx < 0) {
      messages.unshift({ role: "system", content: PROMPT_RULES.trim() });
      console.log("  system prompt: none found — CLINOVA operating rules will be added");
    } else {
      console.log("  system prompt: CLINOVA operating rules already present");
    }
    model.messages = messages;
  }

  const patch = { model, server: { url: WEBHOOK, credentialId: CREDENTIAL_ID }, serverMessages: mergedServerMessages };
  console.log(`\nAssistant patch: server.url -> ${WEBHOOK}; serverMessages -> ${mergedServerMessages.join(", ")}; toolIds -> ${mergedToolIds.length}`);

  if (!APPLY) {
    console.log("\nDry run complete. Nothing was changed.");
    return;
  }
  if (toolIds.length !== TOOLS.length) throw new Error("Not all tools were created — assistant not patched.");
  await vapi("PATCH", `/assistant/${ASSISTANT_ID}`, patch);
  const after = await vapi("GET", `/assistant/${ASSISTANT_ID}`);
  console.log(`\nDone. server.url=${after.server?.url}; toolIds=${after.model?.toolIds?.length}; voice=${after.voice?.provider ?? "unchanged"}; transcriber=${after.transcriber?.provider ?? "unchanged"}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
