// =====================================================================
// CLINOVA Reception — backend tool handlers for Vapi function tools.
//
// Trust model:
//   - hospitalId comes from the trusted call context (resolved from Vapi's
//     assistantId/phoneNumberId), NEVER from model-supplied arguments.
//   - The caller's identity anchor is the telephony caller number Vapi
//     reports for the call (call.customer.number), stored server-side as
//     callerNumberProtected. A name alone never identifies a patient.
//   - Every argument is validated with Zod before any read/write.
//   - Results report what Firestore actually confirmed. A tool never
//     claims a booking succeeded unless the transaction committed.
// =====================================================================
import { z } from "zod";
import {
  getHospital,
  findPatientByPhone,
  findOrCreatePatient,
  listAvailableSlots,
  bookAppointmentIfFree,
  findActiveAppointmentForPatient,
  listActiveAppointmentsForPatient,
  cancelAppointmentIfActive,
  rescheduleAppointmentIfFree,
  upsertJourney,
  createEscalation,
  listApprovedKnowledge,
  getAdministrativeStatus,
  writeAuditLog,
} from "./domainStore.js";
import { answerFromHospitalKnowledge, isVertexAiAvailable } from "./vertexAi.js";
import { broadcast } from "./realtime.js";

export interface ToolContext {
  callId: string;
  hospitalId: string;
  callerNumber: string | null; // trusted, from telephony
}

export interface ToolOutcome {
  ok: boolean;
  /** Flat string returned to Vapi as `result` (ok) or `error` (!ok). */
  message: string;
  /** Structured data for the dashboard/audit — never sent to Vapi as-is. */
  data?: Record<string, unknown>;
  patientId?: string | null;
}

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD");
const TIME = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "time must be HH:mm (24h)");

// Common spoken names / spellings → the hospital's department name stem.
const DEPARTMENT_ALIASES: Array<[RegExp, string]> = [
  [/gyn|gynec|gynaec|obstet|ob-?gyn|women/, "gynaec"],
  [/ortho|bone|joint|fracture/, "ortho"],
  [/p(a)?ediatr|child|kids?\b|paed/, "paed"],
  [/cardi|heart/, "cardio"],
  [/general|physician|gp\b/, "general"],
  [/diagnos|lab|scan|x-?ray|test/, "diagnos"],
];

function normaliseDepartment(input: string, departments: string[]): string | null {
  const needle = input.trim().toLowerCase();
  const exact = departments.find((d) => d.toLowerCase() === needle) ?? departments.find((d) => d.toLowerCase().includes(needle) || needle.includes(d.toLowerCase()));
  if (exact) return exact;
  for (const [re, stem] of DEPARTMENT_ALIASES) {
    if (!re.test(needle)) continue;
    const hit = departments.find((d) => d.toLowerCase().replace("gynec", "gynaec").includes(stem));
    if (hit) return hit;
  }
  return null;
}

function isoWeekday(date: string): number {
  const d = new Date(`${date}T00:00:00Z`);
  const js = d.getUTCDay(); // 0 = Sunday
  return js === 0 ? 7 : js;
}

/** "Tuesday, 29 December 2026 (2026-12-29)" — spoken results carry the
 *  weekday so the model never has to work it out (it got this wrong on a
 *  real call). */
function spokenDate(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const label = d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  return `${label} (${date})`;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

async function requireHospital(ctx: ToolContext) {
  const hospital = await getHospital(ctx.hospitalId);
  if (!hospital) throw new Error("hospital_not_configured");
  return hospital;
}

/** Resolves the verified patient for this call from the telephony number. */
async function verifiedPatient(ctx: ToolContext) {
  if (!ctx.callerNumber) return null;
  return findPatientByPhone(ctx.hospitalId, ctx.callerNumber);
}

// ---------------------------------------------------------------------
// 1. lookup_patient
// ---------------------------------------------------------------------
const LookupPatientArgs = z.object({
  phone: z.string().min(6).max(20).optional(),
});

async function lookupPatient(ctx: ToolContext, raw: unknown): Promise<ToolOutcome> {
  const args = LookupPatientArgs.parse(raw ?? {});
  if (!ctx.callerNumber) {
    return { ok: true, message: "The caller's number is withheld, so identity cannot be verified by phone. Ask a staff member to verify this caller.", data: { verificationRequired: true } };
  }
  // A number spoken by the caller that differs from the line they're
  // calling on is not treated as verified.
  if (args.phone) {
    const spoken = args.phone.replace(/\D/g, "");
    const line = ctx.callerNumber.replace(/\D/g, "");
    if (!line.endsWith(spoken.slice(-10))) {
      return {
        ok: true,
        message: "That number does not match the number you are calling from, so I can't verify it by phone. I can still help with general questions, or connect you to staff.",
        data: { verificationRequired: true },
      };
    }
  }
  const patient = await verifiedPatient(ctx);
  if (!patient) {
    return { ok: true, message: "No existing patient record for this phone number. This looks like a new patient — ask for their name to register them when booking.", data: { found: false, verificationRequired: false } };
  }
  const appointment = await findActiveAppointmentForPatient(ctx.hospitalId, patient.patientId);
  await upsertJourney(ctx.hospitalId, patient.patientId, { currentStage: "identification" });
  return {
    ok: true,
    patientId: patient.patientId,
    message: appointment
      ? `Returning patient verified by phone${patient.name ? `: ${patient.name}` : ""}. Active appointment: ${appointment.departmentId} on ${spokenDate(appointment.appointmentDate)} at ${appointment.appointmentTime} (reference ${appointment.appointmentId.slice(0, 8)}).`
      : `Returning patient verified by phone${patient.name ? `: ${patient.name}` : ""}. No active appointment on record.`,
    data: { found: true, patientId: patient.patientId, hasActiveAppointment: !!appointment },
  };
}

// ---------------------------------------------------------------------
// 2. check_appointment_availability
// ---------------------------------------------------------------------
const AvailabilityArgs = z.object({
  department: z.string().min(2).max(60),
  preferredDate: DATE,
  preferredTime: TIME.optional(),
});

async function checkAvailability(ctx: ToolContext, raw: unknown): Promise<ToolOutcome> {
  const args = AvailabilityArgs.parse(raw);
  const hospital = await requireHospital(ctx);
  const department = normaliseDepartment(args.department, hospital.departments);
  if (!department) {
    return { ok: false, message: `"${args.department}" is not a department at this hospital. Available departments: ${hospital.departments.join(", ")}.` };
  }
  if (args.preferredDate < today()) {
    return { ok: false, message: "That date is in the past. Please choose a future date." };
  }
  if (!hospital.workingDays.includes(isoWeekday(args.preferredDate))) {
    return { ok: true, message: `${department} has no appointment slots on ${spokenDate(args.preferredDate)} (the hospital is closed for appointments that day).`, data: { department, date: args.preferredDate, slots: [] } };
  }
  const free = await listAvailableSlots(ctx.hospitalId, department, args.preferredDate, hospital.appointmentSlots);
  if (free.length === 0) {
    return { ok: true, message: `No ${department} slots are left on ${spokenDate(args.preferredDate)}.`, data: { department, date: args.preferredDate, slots: [] } };
  }
  const preferredFree = args.preferredTime ? free.includes(args.preferredTime) : null;
  const message =
    preferredFree === true
      ? `${args.preferredTime} on ${spokenDate(args.preferredDate)} is available in ${department}.`
      : preferredFree === false
        ? `${args.preferredTime} is taken. Available ${department} times on ${spokenDate(args.preferredDate)}: ${free.slice(0, 6).join(", ")}.`
        : `Available ${department} times on ${spokenDate(args.preferredDate)}: ${free.slice(0, 6).join(", ")}.`;
  return { ok: true, message, data: { department, date: args.preferredDate, slots: free } };
}

// ---------------------------------------------------------------------
// 3. book_appointment
// ---------------------------------------------------------------------
const BookArgs = z.object({
  department: z.string().min(2).max(60),
  date: DATE,
  time: TIME,
  patientName: z.string().min(1).max(80).optional(),
  doctorPreference: z.string().max(80).optional(),
});

async function bookAppointment(ctx: ToolContext, raw: unknown): Promise<ToolOutcome> {
  const args = BookArgs.parse(raw);
  if (!ctx.callerNumber) {
    return { ok: false, message: "I can't book without a verifiable phone number for this call. I'll connect you to staff to complete the booking." };
  }
  const hospital = await requireHospital(ctx);
  const department = normaliseDepartment(args.department, hospital.departments);
  if (!department) return { ok: false, message: `"${args.department}" is not a department here. Available: ${hospital.departments.join(", ")}.` };
  if (args.date < today()) return { ok: false, message: "That date is in the past." };
  if (!hospital.workingDays.includes(isoWeekday(args.date))) return { ok: false, message: `No appointments are offered on ${spokenDate(args.date)}.` };
  if (!hospital.appointmentSlots.includes(args.time)) {
    return { ok: false, message: `${args.time} is not a bookable slot. Bookable times: ${hospital.appointmentSlots.join(", ")}.` };
  }

  const patient = await findOrCreatePatient(ctx.hospitalId, ctx.callerNumber, args.patientName ?? null);
  const result = await bookAppointmentIfFree({
    hospitalId: ctx.hospitalId,
    patientId: patient.patientId,
    departmentId: department,
    doctorId: null, // no doctor roster is configured — preference is recorded in the audit log, not invented as an assignment
    appointmentDate: args.date,
    appointmentTime: args.time,
  });

  if (!result.ok) {
    const msg = result.reason === "duplicate_booking" ? "You already have an appointment at that exact time." : "That slot was just taken. Please choose another time.";
    return { ok: false, message: msg, patientId: patient.patientId, data: { reason: result.reason } };
  }

  const journey = await upsertJourney(ctx.hospitalId, patient.patientId, {
    currentStage: "appointment",
    currentIntent: "book-appointment",
    appointmentId: result.appointment.appointmentId,
    pendingTasks: ["arrival"],
  });
  await writeAuditLog({
    hospitalId: ctx.hospitalId,
    actor: "vapi-tool:book_appointment",
    action: "appointment-booked",
    entityType: "appointment",
    entityId: result.appointment.appointmentId,
    metadata: { callId: ctx.callId, department, date: args.date, time: args.time, doctorPreference: args.doctorPreference ?? null },
  });
  broadcast("clinova:journey:updated", ctx.callId, ctx.hospitalId, {
    patientId: patient.patientId,
    currentStage: journey.currentStage,
    appointmentId: journey.appointmentId,
  });

  const ref = result.appointment.appointmentId.slice(0, 8).toUpperCase();
  return {
    ok: true,
    patientId: patient.patientId,
    message: `Booked: ${department} on ${spokenDate(args.date)} at ${args.time}. Booking reference ${ref}.`,
    data: { appointmentId: result.appointment.appointmentId, reference: ref, department, date: args.date, time: args.time },
  };
}

// ---------------------------------------------------------------------
// 4. reschedule_appointment
// ---------------------------------------------------------------------
// Which booking, when a patient has several (all optional; any combination narrows it down).
const BookingSelector = {
  department: z.string().min(2).max(60).optional(),
  date: DATE.optional(),
  time: TIME.optional(),
  reference: z.string().min(4).max(12).optional(),
};

const describe = (a: { departmentId: string; appointmentDate: string; appointmentTime: string; appointmentId: string }) =>
  `${a.departmentId} on ${spokenDate(a.appointmentDate)} at ${a.appointmentTime} (reference ${a.appointmentId.slice(0, 8).toUpperCase()})`;

/** Finds the one active booking the caller means. With several and no way to
 *  tell them apart, it returns the list so the assistant can ask. */
async function pickAppointment(
  ctx: ToolContext,
  patientId: string,
  sel: { department?: string; date?: string; time?: string; reference?: string },
  action: "cancel" | "reschedule"
): Promise<{ ok: true; appointment: Awaited<ReturnType<typeof listActiveAppointmentsForPatient>>[number] } | { ok: false; message: string }> {
  const all = await listActiveAppointmentsForPatient(ctx.hospitalId, patientId);
  if (all.length === 0) return { ok: false, message: `There is no active appointment on record to ${action}.` };
  const hospital = await requireHospital(ctx);
  const dept = sel.department ? normaliseDepartment(sel.department, hospital.departments) : null;
  const ref = sel.reference?.replace(/[^a-z0-9]/gi, "").toUpperCase();
  const matches = all.filter(
    (a) =>
      (!ref || a.appointmentId.replace(/-/g, "").toUpperCase().startsWith(ref)) &&
      (!dept || a.departmentId === dept) &&
      (!sel.date || a.appointmentDate === sel.date) &&
      (!sel.time || a.appointmentTime === sel.time)
  );
  const anyFilter = !!(ref || sel.department || sel.date || sel.time);
  if (matches.length === 1) return { ok: true, appointment: matches[0] };
  if (matches.length === 0 && anyFilter) return { ok: false, message: `I couldn't find a booking matching that. This number's active bookings are: ${all.map(describe).join("; ")}. Ask which one to ${action}.` };
  const list = (matches.length ? matches : all).map(describe).join("; ");
  return { ok: false, message: `This number has ${matches.length || all.length} active bookings: ${list}. Ask the caller which one to ${action} (department, date and time), then call this tool again with those details. Nothing has been changed yet.` };
}

const RescheduleArgs = z.object({
  newDate: DATE,
  newTime: TIME,
  ...BookingSelector,
});

async function rescheduleAppointment(ctx: ToolContext, raw: unknown): Promise<ToolOutcome> {
  const args = RescheduleArgs.parse(raw);
  const patient = await verifiedPatient(ctx);
  if (!patient) return { ok: false, message: "I couldn't verify a patient record for this phone number, so I can't change an appointment. I'll connect you to staff." };
  const hospital = await requireHospital(ctx);
  if (args.newDate < today()) return { ok: false, message: "That date is in the past." };
  if (!hospital.workingDays.includes(isoWeekday(args.newDate))) return { ok: false, message: `No appointments are offered on ${spokenDate(args.newDate)}.` };
  if (!hospital.appointmentSlots.includes(args.newTime)) return { ok: false, message: `${args.newTime} is not a bookable slot.` };

  const picked = await pickAppointment(ctx, patient.patientId, args, "reschedule");
  if (!picked.ok) return { ok: false, message: picked.message, patientId: patient.patientId };
  const existing = picked.appointment;

  const result = await rescheduleAppointmentIfFree(existing.appointmentId, ctx.hospitalId, args.newDate, args.newTime);
  if (!result.ok) {
    return { ok: false, message: result.reason === "slot_no_longer_available" ? "That new slot is not available. Please choose another time." : "That appointment can't be changed.", patientId: patient.patientId };
  }

  await upsertJourney(ctx.hospitalId, patient.patientId, { currentStage: "appointment", currentIntent: "reschedule-appointment", appointmentId: existing.appointmentId });
  await writeAuditLog({
    hospitalId: ctx.hospitalId,
    actor: "vapi-tool:reschedule_appointment",
    action: "appointment-rescheduled",
    entityType: "appointment",
    entityId: existing.appointmentId,
    metadata: { callId: ctx.callId, from: `${existing.appointmentDate} ${existing.appointmentTime}`, to: `${args.newDate} ${args.newTime}` },
  });
  broadcast("clinova:journey:updated", ctx.callId, ctx.hospitalId, { patientId: patient.patientId, currentStage: "appointment", appointmentId: existing.appointmentId });

  return {
    ok: true,
    patientId: patient.patientId,
    message: `Rescheduled your ${existing.departmentId} appointment from ${spokenDate(existing.appointmentDate)} at ${existing.appointmentTime} to ${spokenDate(args.newDate)} at ${args.newTime}.`,
    data: { appointmentId: existing.appointmentId, newDate: args.newDate, newTime: args.newTime },
  };
}

// ---------------------------------------------------------------------
// 4b. cancel_appointment
// ---------------------------------------------------------------------
const CancelArgs = z.object({ ...BookingSelector });

async function cancelAppointment(ctx: ToolContext, raw: unknown): Promise<ToolOutcome> {
  const args = CancelArgs.parse(raw);
  const patient = await verifiedPatient(ctx);
  if (!patient) return { ok: false, message: "I couldn't verify a patient record for this phone number, so I can't cancel an appointment. I'll connect you to staff." };
  const picked = await pickAppointment(ctx, patient.patientId, args, "cancel");
  if (!picked.ok) return { ok: false, message: picked.message, patientId: patient.patientId };
  const a = picked.appointment;
  const result = await cancelAppointmentIfActive(a.appointmentId, ctx.hospitalId, patient.patientId, "reception-call");
  if (!result.ok) return { ok: false, message: "That appointment can't be cancelled (it may already be cancelled or completed).", patientId: patient.patientId };
  await writeAuditLog({ hospitalId: ctx.hospitalId, actor: "vapi-tool:cancel_appointment", action: "appointment-cancelled", entityType: "appointment", entityId: a.appointmentId, metadata: { callId: ctx.callId, slot: `${a.appointmentDate} ${a.appointmentTime}`, department: a.departmentId } });
  broadcast("clinova:appointment:updated", ctx.callId, ctx.hospitalId, { appointmentId: a.appointmentId, status: "cancelled", patientId: patient.patientId });
  const remaining = await listActiveAppointmentsForPatient(ctx.hospitalId, patient.patientId);
  return {
    ok: true,
    patientId: patient.patientId,
    message: `Cancelled: ${describe(a)}.${remaining.length ? ` Still booked: ${remaining.map(describe).join("; ")}.` : " There are no other active bookings on this number."}`,
    data: { appointmentId: a.appointmentId },
  };
}

// ---------------------------------------------------------------------
// 5. get_department_information (approved knowledge only, grounded)
// ---------------------------------------------------------------------
const DepartmentInfoArgs = z.object({
  question: z.string().min(2).max(300),
});

async function getDepartmentInformation(ctx: ToolContext, raw: unknown): Promise<ToolOutcome> {
  const args = DepartmentInfoArgs.parse(raw);
  if (isVertexAiAvailable()) {
    const grounded = await answerFromHospitalKnowledge(ctx.hospitalId, args.question);
    return { ok: true, message: grounded.answer, data: { sourceDocumentIds: grounded.sourceDocumentIds, confident: grounded.confident, grounding: "vertex-ai" } };
  }
  // Vertex AI unavailable: return the approved documents' text verbatim
  // rather than nothing, and say so in the data — never a fabricated answer.
  const docs = await listApprovedKnowledge(ctx.hospitalId);
  if (docs.length === 0) return { ok: true, message: "I don't have approved information on that. I can connect you to staff." };
  return {
    ok: true,
    message: docs.map((d) => `${d.title}: ${d.content}`).join(" "),
    data: { sourceDocumentIds: docs.map((d) => d.documentId), grounding: "verbatim-documents" },
  };
}

// ---------------------------------------------------------------------
// 6. get_queue_status — no live queue source is configured.
// ---------------------------------------------------------------------
async function getQueueStatus(): Promise<ToolOutcome> {
  return { ok: true, message: "Live queue information is not available by phone yet. The reception desk can tell you your queue position when you arrive.", data: { available: false } };
}

// ---------------------------------------------------------------------
// 7. get_administrative_status — status metadata only, never clinical.
// ---------------------------------------------------------------------
async function getAdministrativeStatusTool(ctx: ToolContext): Promise<ToolOutcome> {
  const patient = await verifiedPatient(ctx);
  if (!patient) return { ok: false, message: "I couldn't verify a patient record for this phone number, so I can't share billing or report status." };
  const status = await getAdministrativeStatus(ctx.hospitalId, patient.patientId);
  if (!status) return { ok: true, patientId: patient.patientId, message: "There is no billing or report status on record for you yet.", data: { available: false } };
  const parts = [status.billingStatus ? `Billing: ${status.billingStatus}.` : null, status.reportStatus ? `Report: ${status.reportStatus}. I can't interpret report contents — please discuss results with your doctor.` : null].filter(Boolean);
  return { ok: true, patientId: patient.patientId, message: parts.join(" ") || "No status on record.", data: { available: true } };
}

// ---------------------------------------------------------------------
// 8. escalate_to_staff
// ---------------------------------------------------------------------
const EscalateArgs = z.object({
  reason: z.string().min(2).max(200),
  urgency: z.enum(["low", "medium", "high", "emergency"]).default("medium"),
  context: z.string().max(600).optional(),
  requestedDepartment: z.string().max(60).optional(),
});

async function escalateToStaff(ctx: ToolContext, raw: unknown): Promise<ToolOutcome> {
  const args = EscalateArgs.parse(raw);
  const patient = await verifiedPatient(ctx);
  const escalation = await createEscalation({
    hospitalId: ctx.hospitalId,
    callId: ctx.callId,
    patientId: patient?.patientId ?? null,
    reason: args.reason,
    urgency: args.urgency,
    summary: [args.context, args.requestedDepartment ? `Requested department: ${args.requestedDepartment}` : null].filter(Boolean).join(" — ") || args.reason,
  });
  await writeAuditLog({
    hospitalId: ctx.hospitalId,
    actor: "vapi-tool:escalate_to_staff",
    action: "escalation-created",
    entityType: "escalation",
    entityId: escalation.escalationId,
    metadata: { callId: ctx.callId, urgency: args.urgency },
  });
  broadcast("clinova:escalation:created", ctx.callId, ctx.hospitalId, {
    escalationId: escalation.escalationId,
    urgency: escalation.urgency,
    reason: escalation.reason,
    summary: escalation.summary,
  });
  const hospital = await getHospital(ctx.hospitalId);
  // The hospital record may predate the configured contact (seed data is
  // never overwritten), so the deployment's verified contact is a fallback.
  const contact = hospital?.escalationContact || process.env.HOSPITAL_ESCALATION_CONTACT || null;
  const contactLine = contact ? ` If it's urgent, you can also reach the hospital directly at ${contact}.` : "";
  const transferring = !!contact && (args.urgency === "emergency" || args.urgency === "high");
  return {
    ok: true,
    patientId: patient?.patientId ?? null,
    // For urgent escalations the server transfers the live call to the hospital's escalation number.
    message: transferring
      ? `Hospital staff have been alerted (${args.urgency} priority). The call is now being connected to the hospital's emergency desk: tell the caller in one short sentence to stay on the line, and say nothing else.`
      : `I've alerted the hospital staff (${args.urgency} priority) and they have your details.${contactLine}`,
    data: { escalationId: escalation.escalationId },
  };
}

// ---------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------
type Handler = (ctx: ToolContext, args: unknown) => Promise<ToolOutcome>;

export const TOOL_HANDLERS: Record<string, Handler> = {
  lookup_patient: lookupPatient,
  check_appointment_availability: checkAvailability,
  book_appointment: bookAppointment,
  reschedule_appointment: rescheduleAppointment,
  get_department_information: getDepartmentInformation,
  get_queue_status: () => getQueueStatus(),
  get_administrative_status: (ctx) => getAdministrativeStatusTool(ctx),
  escalate_to_staff: escalateToStaff,
  cancel_appointment: cancelAppointment,
};

/** Executes one tool, converting validation and runtime errors into a
 *  structured failure instead of throwing (Vapi expects HTTP 200 always). */
export async function executeTool(name: string, ctx: ToolContext, args: unknown): Promise<ToolOutcome> {
  const handler = TOOL_HANDLERS[name];
  if (!handler) return { ok: false, message: `Unknown tool "${name}".` };
  try {
    return await handler(ctx, args);
  } catch (err) {
    if (err instanceof z.ZodError) {
      const issues = err.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ");
      return { ok: false, message: `Invalid input — ${issues}` };
    }
    console.error(`[tools] ${name} failed for call ${ctx.callId}:`, err instanceof Error ? err.message : err);
    return { ok: false, message: "That action couldn't be completed right now. I can connect you to staff." };
  }
}
