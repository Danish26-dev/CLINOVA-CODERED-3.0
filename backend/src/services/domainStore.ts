// =====================================================================
// Firestore access for the operational domain: hospitals, patients,
// appointments, patient journeys, escalations, knowledge documents, and
// audit logs. Separate from services/firestore.ts (call sessions/events,
// Round 2) to keep the Round 2 surface untouched and this surface additive.
// =====================================================================
import { Firestore, FieldValue } from "@google-cloud/firestore";
import { randomUUID } from "node:crypto";
import type {
  Hospital,
  Patient,
  Appointment,
  AppointmentStatus,
  PatientJourney,
  JourneyStage,
  Escalation,
  EscalationUrgency,
  KnowledgeDocument,
  AuditLog,
} from "../types/domain.js";

const HOSPITALS = "hospitals";
const PATIENTS = "patients";
const APPOINTMENTS = "appointments";
const JOURNEYS = "patient_journeys";
const ESCALATIONS = "escalations";
const KNOWLEDGE = "knowledge_documents";
const AUDIT = "audit_logs";

let db: Firestore | null = null;
function fs(): Firestore {
  if (!db) db = new Firestore({ ignoreUndefinedProperties: true });
  return db;
}

// ---------------------------------------------------------------------
// Hospitals
// ---------------------------------------------------------------------
export async function getHospital(hospitalId: string): Promise<Hospital | null> {
  const snap = await fs().collection(HOSPITALS).doc(hospitalId).get();
  if (!snap.exists) return null;
  return snap.data() as Hospital;
}

/** Idempotent — only writes if the hospital doc doesn't already exist, so
 *  redeploying never clobbers real operational data (department edits,
 *  updated hours) with the seed defaults. */
export async function ensureHospitalSeed(hospitalId: string): Promise<void> {
  const ref = fs().collection(HOSPITALS).doc(hospitalId);
  const snap = await ref.get();
  if (snap.exists) return;
  const seed: Hospital = {
    hospitalId,
    name: "CLINOVA Demo Hospital",
    phoneNumbers: [],
    address: null,
    departments: ["General Medicine", "Cardiology", "Orthopaedics", "Gynaecology", "Paediatrics", "Diagnostics"],
    operatingHours: "Mon-Sat 08:00-20:00",
    supportedLanguages: ["en", "hi", "kn"],
    appointmentSlots: ["09:00", "09:30", "10:00", "10:30", "11:00", "11:30", "12:00", "14:00", "14:30", "15:00", "15:30", "16:00", "16:30"],
    workingDays: [1, 2, 3, 4, 5, 6],
    escalationContact: process.env.HOSPITAL_ESCALATION_CONTACT || null,
    configurationStatus: "active",
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };
  await ref.set(seed);
}

// ---------------------------------------------------------------------
// Patients — identity anchored on verified phone number, never on a
// caller-supplied name. One patient per (hospitalId, verifiedPhone).
// ---------------------------------------------------------------------
function patientDocId(hospitalId: string, verifiedPhone: string): string {
  const digits = verifiedPhone.replace(/\D/g, "");
  return `${hospitalId}_${digits}`;
}

export async function findPatientByPhone(hospitalId: string, verifiedPhone: string): Promise<Patient | null> {
  const ref = fs().collection(PATIENTS).doc(patientDocId(hospitalId, verifiedPhone));
  const snap = await ref.get();
  if (!snap.exists) return null;
  return snap.data() as Patient;
}

export async function findOrCreatePatient(hospitalId: string, verifiedPhone: string, name?: string | null): Promise<Patient> {
  const id = patientDocId(hospitalId, verifiedPhone);
  const ref = fs().collection(PATIENTS).doc(id);
  const result = await fs().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists) {
      const existing = snap.data() as Patient;
      if (name && !existing.name) {
        tx.set(ref, { name, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        return { ...existing, name };
      }
      return existing;
    }
    const fresh: Patient = {
      patientId: id,
      hospitalId,
      name: name ?? null,
      verifiedPhone,
      contactPreferences: {},
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    tx.set(ref, fresh);
    return fresh;
  });
  return result;
}

// ---------------------------------------------------------------------
// Appointments
// ---------------------------------------------------------------------
export async function listAvailableSlots(
  hospitalId: string,
  departmentId: string,
  date: string,
  candidateSlots: string[]
): Promise<string[]> {
  const snap = await fs()
    .collection(APPOINTMENTS)
    .where("hospitalId", "==", hospitalId)
    .where("departmentId", "==", departmentId)
    .where("appointmentDate", "==", date)
    .where("status", "in", ["booked", "rescheduled"])
    .get();
  const taken = new Set(snap.docs.map((d) => (d.data() as Appointment).appointmentTime));
  return candidateSlots.filter((t) => !taken.has(t));
}

/** Books an appointment transactionally: re-checks the slot is still free
 *  immediately before writing, so two near-simultaneous bookings for the
 *  same department/date/time cannot both succeed (prevents double-booking). */
export async function bookAppointmentIfFree(params: {
  hospitalId: string;
  patientId: string;
  departmentId: string;
  doctorId: string | null;
  appointmentDate: string;
  appointmentTime: string;
}): Promise<{ ok: true; appointment: Appointment } | { ok: false; reason: string }> {
  const { hospitalId, patientId, departmentId, doctorId, appointmentDate, appointmentTime } = params;
  const col = fs().collection(APPOINTMENTS);

  return fs().runTransaction(async (tx) => {
    const conflictSnap = await tx.get(
      col
        .where("hospitalId", "==", hospitalId)
        .where("departmentId", "==", departmentId)
        .where("appointmentDate", "==", appointmentDate)
        .where("appointmentTime", "==", appointmentTime)
        .where("status", "in", ["booked", "rescheduled"])
    );
    if (!conflictSnap.empty) {
      return { ok: false, reason: "slot_no_longer_available" } as const;
    }
    const duplicateSnap = await tx.get(
      col
        .where("hospitalId", "==", hospitalId)
        .where("patientId", "==", patientId)
        .where("appointmentDate", "==", appointmentDate)
        .where("appointmentTime", "==", appointmentTime)
        .where("status", "in", ["booked", "rescheduled"])
    );
    if (!duplicateSnap.empty) {
      return { ok: false, reason: "duplicate_booking" } as const;
    }

    const appointmentId = randomUUID();
    const appointment: Appointment = {
      appointmentId,
      hospitalId,
      patientId,
      departmentId,
      doctorId,
      appointmentDate,
      appointmentTime,
      status: "booked",
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    tx.set(col.doc(appointmentId), appointment);
    return { ok: true, appointment } as const;
  });
}

export async function getAppointment(appointmentId: string): Promise<Appointment | null> {
  const snap = await fs().collection(APPOINTMENTS).doc(appointmentId).get();
  if (!snap.exists) return null;
  return snap.data() as Appointment;
}

export async function findActiveAppointmentForPatient(hospitalId: string, patientId: string): Promise<Appointment | null> {
  const snap = await fs()
    .collection(APPOINTMENTS)
    .where("hospitalId", "==", hospitalId)
    .where("patientId", "==", patientId)
    .where("status", "in", ["booked", "rescheduled"])
    .orderBy("appointmentDate", "desc")
    .limit(1)
    .get();
  if (snap.empty) return null;
  return snap.docs[0].data() as Appointment;
}

/** The booking this visit is about: the one the patient checked in for (journey.appointmentId)
 *  if it's still active, else their latest active booking. */
export async function appointmentForJourney(j: { hospitalId: string; patientId: string; appointmentId?: string | null }): Promise<Appointment | null> {
  if (j.appointmentId) {
    const a = await getAppointment(j.appointmentId);
    if (a && a.patientId === j.patientId && a.hospitalId === j.hospitalId && ["booked", "rescheduled"].includes(a.status)) return a;
  }
  return findActiveAppointmentForPatient(j.hospitalId, j.patientId);
}

/** All active (booked / rescheduled) appointments of one patient, soonest first. */
export async function listActiveAppointmentsForPatient(hospitalId: string, patientId: string): Promise<Appointment[]> {
  const snap = await fs().collection(APPOINTMENTS).where("hospitalId", "==", hospitalId).where("patientId", "==", patientId).get();
  return snap.docs
    .map((d) => d.data() as Appointment)
    .filter((a) => a.status === "booked" || a.status === "rescheduled")
    .sort((a, b) => `${a.appointmentDate} ${a.appointmentTime}`.localeCompare(`${b.appointmentDate} ${b.appointmentTime}`));
}

/** Every appointment of a hospital (staff view), newest date first. */
export async function listAppointments(hospitalId: string): Promise<Appointment[]> {
  const snap = await fs().collection(APPOINTMENTS).where("hospitalId", "==", hospitalId).get();
  return snap.docs.map((d) => d.data() as Appointment).sort((a, b) => `${b.appointmentDate} ${b.appointmentTime}`.localeCompare(`${a.appointmentDate} ${a.appointmentTime}`));
}

export async function listPatients(hospitalId: string): Promise<Patient[]> {
  const snap = await fs().collection(PATIENTS).where("hospitalId", "==", hospitalId).get();
  return snap.docs.map((d) => d.data() as Patient);
}

/** Cancel an active appointment. When `patientId` is given, the appointment must
 *  belong to that patient (patient app / phone); staff pass null. Frees the slot. */
export async function cancelAppointmentIfActive(
  appointmentId: string,
  hospitalId: string,
  patientId: string | null,
  cancelledBy: "patient-app" | "reception-call" | "staff"
): Promise<{ ok: true; appointment: Appointment } | { ok: false; reason: "appointment_not_found" | "appointment_not_active" }> {
  const ref = fs().collection(APPOINTMENTS).doc(appointmentId);
  return fs().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const a = snap.exists ? (snap.data() as Appointment) : null;
    if (!a || a.hospitalId !== hospitalId || (patientId && a.patientId !== patientId)) return { ok: false, reason: "appointment_not_found" } as const;
    if (a.status !== "booked" && a.status !== "rescheduled") return { ok: false, reason: "appointment_not_active" } as const;
    const next = { status: "cancelled" as const, cancelledAt: new Date().toISOString(), cancelledBy, updatedAt: FieldValue.serverTimestamp() };
    tx.set(ref, next, { merge: true });
    return { ok: true, appointment: { ...a, ...next } as Appointment } as const;
  });
}

export type HospitalConfigPatch = Partial<Pick<Hospital, "name" | "departments" | "appointmentSlots" | "workingDays" | "operatingHours" | "escalationContact" | "supportedLanguages" | "address" | "phoneNumbers">>;
export async function updateHospitalConfig(hospitalId: string, patch: HospitalConfigPatch): Promise<Hospital | null> {
  await fs().collection(HOSPITALS).doc(hospitalId).set({ ...patch, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return getHospital(hospitalId);
}

export async function rescheduleAppointmentIfFree(
  appointmentId: string,
  hospitalId: string,
  newDate: string,
  newTime: string
): Promise<{ ok: true; appointment: Appointment } | { ok: false; reason: string }> {
  const col = fs().collection(APPOINTMENTS);
  const ref = col.doc(appointmentId);

  return fs().runTransaction(async (tx) => {
    const existingSnap = await tx.get(ref);
    if (!existingSnap.exists) return { ok: false, reason: "appointment_not_found" } as const;
    const existing = existingSnap.data() as Appointment;
    if (existing.hospitalId !== hospitalId) return { ok: false, reason: "appointment_not_found" } as const;
    if (existing.status === "cancelled" || existing.status === "completed") {
      return { ok: false, reason: "appointment_not_active" } as const;
    }

    const conflictSnap = await tx.get(
      col
        .where("hospitalId", "==", hospitalId)
        .where("departmentId", "==", existing.departmentId)
        .where("appointmentDate", "==", newDate)
        .where("appointmentTime", "==", newTime)
        .where("status", "in", ["booked", "rescheduled"])
    );
    const conflictsWithOther = conflictSnap.docs.some((d) => d.id !== appointmentId);
    if (conflictsWithOther) return { ok: false, reason: "slot_no_longer_available" } as const;

    const updated: Appointment = {
      ...existing,
      appointmentDate: newDate,
      appointmentTime: newTime,
      status: "rescheduled",
      updatedAt: FieldValue.serverTimestamp(),
    };
    tx.set(ref, updated, { merge: true });
    return { ok: true, appointment: updated } as const;
  });
}

// ---------------------------------------------------------------------
// Patient journeys — one active journey per (hospitalId, patientId).
// Stages only ever advance from a real event/tool confirmation, never
// from unverified model narration.
// ---------------------------------------------------------------------
function journeyDocId(hospitalId: string, patientId: string): string {
  return `${hospitalId}_${patientId}`;
}

export async function upsertJourney(
  hospitalId: string,
  patientId: string,
  patch: Partial<Pick<PatientJourney, "currentStage" | "currentIntent" | "appointmentId" | "pendingTasks" | "journeyStatus">>
): Promise<PatientJourney> {
  const id = journeyDocId(hospitalId, patientId);
  const ref = fs().collection(JOURNEYS).doc(id);
  return fs().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const existing = snap.exists ? (snap.data() as PatientJourney) : null;
    const next: PatientJourney = {
      journeyId: id,
      hospitalId,
      patientId,
      currentStage: patch.currentStage ?? existing?.currentStage ?? "initial-enquiry",
      currentIntent: patch.currentIntent ?? existing?.currentIntent ?? null,
      appointmentId: patch.appointmentId ?? existing?.appointmentId ?? null,
      pendingTasks: patch.pendingTasks ?? existing?.pendingTasks ?? [],
      lastInteractionAt: FieldValue.serverTimestamp(),
      journeyStatus: patch.journeyStatus ?? existing?.journeyStatus ?? "active",
      updatedAt: FieldValue.serverTimestamp(),
    };
    tx.set(ref, next, { merge: true });
    return next;
  });
}

/** Merges on-site journey fields (arrival, navigation, agent hand-offs).
 *  Appends at most one timeline entry per call; the timeline is capped. */
export type JourneyOnSitePatch = Partial<Pick<PatientJourney, "currentStage" | "activeAgent" | "appointmentId" | "arrival" | "navigation" | "accessibility" | "lastConfirmedNodeId" | "navigationTokenHash" | "navigationTokenExpiresAt" | "pendingTasks" | "journeyStatus">>;

export async function patchJourneyOnSite(
  hospitalId: string,
  patientId: string,
  patch: JourneyOnSitePatch | ((existing: PatientJourney) => JourneyOnSitePatch | null),
  timeline?: { agent: NonNullable<PatientJourney["activeAgent"]>; action: string; detail?: string }
): Promise<PatientJourney> {
  const ref = fs().collection(JOURNEYS).doc(journeyDocId(hospitalId, patientId));
  return fs().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new Error("journey_not_found");
    const existing = snap.data() as PatientJourney;
    // A function patch is evaluated on the transaction's snapshot; null means "no change".
    const resolved = typeof patch === "function" ? patch(existing) : patch;
    if (resolved === null) return existing;
    const agentTimeline = [...(existing.agentTimeline ?? [])];
    if (timeline) agentTimeline.push({ ...timeline, at: new Date().toISOString() });
    const next: Partial<PatientJourney> = {
      ...resolved,
      agentTimeline: agentTimeline.slice(-50),
      lastInteractionAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    tx.set(ref, next, { merge: true });
    return { ...existing, ...next } as PatientJourney;
  });
}

export async function getJourneyById(journeyId: string): Promise<PatientJourney | null> {
  const snap = await fs().collection(JOURNEYS).doc(journeyId).get();
  return snap.exists ? (snap.data() as PatientJourney) : null;
}

export async function listJourneys(hospitalId: string, limit = 50): Promise<PatientJourney[]> {
  const snap = await fs().collection(JOURNEYS).where("hospitalId", "==", hospitalId).limit(Math.min(200, limit)).get();
  return snap.docs.map((d) => d.data() as PatientJourney);
}

export async function getPatient(hospitalId: string, patientId: string): Promise<Patient | null> {
  const snap = await fs().collection(PATIENTS).doc(patientId).get();
  if (!snap.exists) return null;
  const p = snap.data() as Patient;
  return p.hospitalId === hospitalId ? p : null;
}

export async function getJourney(hospitalId: string, patientId: string): Promise<PatientJourney | null> {
  const snap = await fs().collection(JOURNEYS).doc(journeyDocId(hospitalId, patientId)).get();
  if (!snap.exists) return null;
  return snap.data() as PatientJourney;
}

// ---------------------------------------------------------------------
// Escalations
// ---------------------------------------------------------------------
export async function createEscalation(params: {
  hospitalId: string;
  callId: string | null;
  patientId: string | null;
  reason: string;
  urgency: EscalationUrgency;
  summary: string;
}): Promise<Escalation> {
  const escalationId = randomUUID();
  const escalation: Escalation = {
    escalationId,
    hospitalId: params.hospitalId,
    callId: params.callId,
    patientId: params.patientId,
    reason: params.reason,
    urgency: params.urgency,
    summary: params.summary,
    status: "open",
    assignedStaffId: null,
    createdAt: FieldValue.serverTimestamp(),
    resolvedAt: null,
  };
  await fs().collection(ESCALATIONS).doc(escalationId).set(escalation);
  return escalation;
}

export async function updateEscalationStatus(
  escalationId: string,
  hospitalId: string,
  status: "acknowledged" | "resolved",
  assignedStaffId?: string | null
): Promise<Escalation | null> {
  const ref = fs().collection(ESCALATIONS).doc(escalationId);
  const snap = await ref.get();
  if (!snap.exists) return null;
  const existing = snap.data() as Escalation;
  if (existing.hospitalId !== hospitalId) return null; // hospital isolation — never update across tenants
  const patch: Partial<Escalation> = {
    status,
    ...(assignedStaffId !== undefined ? { assignedStaffId } : {}),
    ...(status === "resolved" ? { resolvedAt: FieldValue.serverTimestamp() } : {}),
  };
  await ref.set(patch, { merge: true });
  return { ...existing, ...patch };
}

export async function listEscalations(hospitalId: string, limit = 50): Promise<Escalation[]> {
  const snap = await fs()
    .collection(ESCALATIONS)
    .where("hospitalId", "==", hospitalId)
    .orderBy("createdAt", "desc")
    .limit(limit)
    .get();
  return snap.docs.map((d) => d.data() as Escalation);
}

// ---------------------------------------------------------------------
// Knowledge documents — approved-only retrieval, source IDs always returned.
// ---------------------------------------------------------------------
export async function listApprovedKnowledge(hospitalId: string, category?: string): Promise<KnowledgeDocument[]> {
  let q = fs().collection(KNOWLEDGE).where("hospitalId", "==", hospitalId).where("approved", "==", true);
  if (category) q = q.where("category", "==", category);
  const snap = await q.get();
  return snap.docs.map((d) => d.data() as KnowledgeDocument);
}

/** Idempotent seed of baseline approved knowledge for the demo hospital, so
 *  grounding has something real (not invented) to retrieve from on a fresh
 *  deployment. Only writes documents that don't already exist by ID. */
export async function ensureKnowledgeSeed(hospitalId: string): Promise<void> {
  const docs: Omit<KnowledgeDocument, "updatedAt">[] = [
    {
      documentId: `${hospitalId}_doc_hours`,
      hospitalId,
      title: "Operating hours",
      category: "operating-hours",
      content: "The hospital is open Monday to Saturday, 08:00 to 20:00. The emergency department operates 24x7.",
      source: "seed:operations-desk",
      approved: true,
      version: 1,
    },
    {
      documentId: `${hospitalId}_doc_departments`,
      hospitalId,
      title: "Departments",
      category: "departments",
      content: "Departments available: General Medicine, Cardiology, Orthopaedics, Gynaecology, Paediatrics, and Diagnostics.",
      source: "seed:operations-desk",
      approved: true,
      version: 1,
    },
    {
      documentId: `${hospitalId}_doc_appointment_procedure`,
      hospitalId,
      title: "Appointment booking procedure",
      category: "appointment-procedures",
      content:
        "New patients are asked for their name and phone number, which is used to verify identity for future calls. Appointments can be booked, checked, or rescheduled by phone through CLINOVA Reception.",
      source: "seed:operations-desk",
      approved: true,
      version: 1,
    },
    {
      documentId: `${hospitalId}_doc_visiting_hours`,
      hospitalId,
      title: "Visiting hours",
      category: "visiting-hours",
      content: "General ward visiting hours are 17:00 to 19:00 daily. ICU visiting is restricted to immediate family, by staff approval only.",
      source: "seed:operations-desk",
      approved: true,
      version: 1,
    },
    {
      documentId: `${hospitalId}_doc_billing`,
      hospitalId,
      title: "Billing procedure",
      category: "billing-procedures",
      content:
        "Billing status for an existing visit can be checked by phone with a verified patient phone number. Itemised bills and insurance paperwork are issued at the billing desk on site; CLINOVA does not process payments by phone.",
      source: "seed:operations-desk",
      approved: true,
      version: 1,
    },
  ];
  const batch = fs().batch();
  for (const d of docs) {
    const ref = fs().collection(KNOWLEDGE).doc(d.documentId);
    const snap = await ref.get();
    if (!snap.exists) {
      batch.set(ref, { ...d, updatedAt: FieldValue.serverTimestamp() });
    }
  }
  await batch.commit();
}

// ---------------------------------------------------------------------
// Tool execution idempotency — Vapi may retry a tool-calls delivery. The
// toolCallId is the idempotency key: a retried call returns the stored
// result instead of executing (e.g. booking) a second time.
// ---------------------------------------------------------------------
const TOOL_EXECUTIONS = "tool_executions";

export interface StoredToolResult {
  toolCallId: string;
  callId: string;
  hospitalId: string;
  toolName: string;
  ok: boolean;
  output: string;
}

export async function getStoredToolResult(toolCallId: string): Promise<StoredToolResult | null> {
  const snap = await fs().collection(TOOL_EXECUTIONS).doc(toolCallId).get();
  if (!snap.exists) return null;
  return snap.data() as StoredToolResult;
}

export async function storeToolResult(result: StoredToolResult): Promise<void> {
  await fs()
    .collection(TOOL_EXECUTIONS)
    .doc(result.toolCallId)
    .set({ ...result, executedAt: FieldValue.serverTimestamp() });
}

/** Billing/report *status metadata* only (e.g. "report ready for collection").
 *  Returns null when the hospital has no such record configured — callers
 *  must then report "unavailable", never invent a status. */
export async function getAdministrativeStatus(
  hospitalId: string,
  patientId: string
): Promise<{ billingStatus: string | null; reportStatus: string | null } | null> {
  const snap = await fs().collection("administrative_status").doc(`${hospitalId}_${patientId}`).get();
  if (!snap.exists) return null;
  const data = snap.data() as { billingStatus?: string; reportStatus?: string };
  return { billingStatus: data.billingStatus ?? null, reportStatus: data.reportStatus ?? null };
}

// ---------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------
export async function writeAuditLog(entry: Omit<AuditLog, "auditId" | "timestamp">): Promise<void> {
  const auditId = randomUUID();
  await fs()
    .collection(AUDIT)
    .doc(auditId)
    .set({ ...entry, auditId, timestamp: FieldValue.serverTimestamp() });
}

export async function listAuditLogs(hospitalId: string, limit = 50): Promise<AuditLog[]> {
  const snap = await fs()
    .collection(AUDIT)
    .where("hospitalId", "==", hospitalId)
    .orderBy("timestamp", "desc")
    .limit(Math.min(200, limit))
    .get();
  return snap.docs.map((d) => d.data() as AuditLog);
}
