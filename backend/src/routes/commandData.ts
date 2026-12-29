// =====================================================================
// CLINOVA Command data: the hospital dashboard pages read and change the
// real system through these staff endpoints (same staff gate and hospital
// scope as /api/calls). Phone numbers are always masked.
// =====================================================================
import { Router, type Response } from "express";
import { randomUUID } from "node:crypto";
import { Firestore, FieldValue } from "@google-cloud/firestore";
import { z } from "zod";
import { requireStaff, requireFirestore, hospitalScope } from "./calls.js";
import {
  cancelAppointmentIfActive,
  getHospital,
  listAppointments,
  listAuditLogs,
  listEscalations,
  listJourneys,
  listPatients,
  updateHospitalConfig,
  writeAuditLog,
} from "../services/domainStore.js";
import { listActiveCallSessions, listCallSessionsPage } from "../services/firestore.js";
import { listDeployments, AGENTS } from "../services/airgents.js";
import { escalationNumber } from "../services/callTransfer.js";
import { broadcast } from "../services/realtime.js";
import type { PatientJourney } from "../types/domain.js";

export const commandDataRouter = Router();
const staff = [requireStaff, requireFirestore];
let db: Firestore | null = null;
const fs = () => (db ??= new Firestore({ ignoreUndefinedProperties: true }));

const maskPhone = (p: string | null | undefined) => {
  const d = (p ?? "").replace(/\D/g, "");
  return d.length >= 8 ? `+${d.slice(0, d.length - 10)} ••••••${d.slice(-4)}` : null;
};
const today = () => new Date().toISOString().slice(0, 10);
const CHECK_IN_TTL_MS = 12 * 60 * 60 * 1000;

function fail(res: Response, err: unknown) {
  if (err instanceof z.ZodError) return void res.status(400).json({ error: "invalid_body", message: err.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ") });
  console.error("[command-data]", err instanceof Error ? err.message : err);
  res.status(500).json({ error: "internal_error" });
}

function onSite(j: PatientJourney): boolean {
  const t = j.arrival?.confirmedAt ? Date.parse(j.arrival.confirmedAt) : NaN;
  return j.arrival?.status === "CONFIRMED" && Number.isFinite(t) && Date.now() - t < CHECK_IN_TTL_MS;
}

// ---------------------------------------------------------------------
// Overview KPIs
// ---------------------------------------------------------------------
commandDataRouter.get("/overview", ...staff, async (req, res) => {
  const hospitalId = hospitalScope(req, res);
  if (!hospitalId) return;
  try {
    const [hospital, active, page, appts, escalations, journeys, deployments, patients, audit] = await Promise.all([
      getHospital(hospitalId),
      listActiveCallSessions(hospitalId),
      listCallSessionsPage(hospitalId, 100),
      listAppointments(hospitalId),
      listEscalations(hospitalId, 100),
      listJourneys(hospitalId, 200),
      listDeployments(hospitalId),
      listPatients(hospitalId),
      listAuditLogs(hospitalId, 12),
    ]);
    const t = today();
    const fresh = active.filter((s) => Date.now() - Date.parse(String(s.startedAt ?? 0)) < 2 * 3600_000);
    const upcoming = appts.filter((a) => (a.status === "booked" || a.status === "rescheduled") && a.appointmentDate >= t);
    const live = deployments.filter((d) => d.status === "ACTIVE");
    res.json({
      hospital: { hospitalId, name: hospital?.name ?? hospitalId, departments: hospital?.departments ?? [] },
      calls: { active: fresh.length, today: page.sessions.filter((s) => String(s.startedAt ?? "").startsWith(t)).length, recent: page.sessions.slice(0, 6).map((s) => ({ callId: s.callId, callerNumberMasked: s.callerNumberMasked, status: s.status, startedAt: s.startedAt, durationSeconds: s.durationSeconds, escalationStatus: s.escalationStatus ?? "none" })) },
      appointments: { upcoming: upcoming.length, today: upcoming.filter((a) => a.appointmentDate === t).length, cancelled: appts.filter((a) => a.status === "cancelled").length, next: upcoming.sort((a, b) => `${a.appointmentDate}${a.appointmentTime}`.localeCompare(`${b.appointmentDate}${b.appointmentTime}`)).slice(0, 5).map((a) => ({ appointmentId: a.appointmentId, department: a.departmentId, date: a.appointmentDate, time: a.appointmentTime })) },
      escalations: { open: escalations.filter((e) => e.status === "open").length, emergency: escalations.filter((e) => e.status === "open" && e.urgency === "emergency").length },
      journeys: { onSite: journeys.filter(onSite).length },
      airgents: { activePaths: live.length, destinations: live.map((d) => d.destinationName).filter(Boolean) },
      patients: { total: patients.length },
      activity: audit.map((a) => ({ action: a.action, actor: a.actor, entityType: a.entityType, timestamp: a.timestamp })),
    });
  } catch (err) {
    fail(res, err);
  }
});

// ---------------------------------------------------------------------
// Appointments
// ---------------------------------------------------------------------
commandDataRouter.get("/appointments", ...staff, async (req, res) => {
  const hospitalId = hospitalScope(req, res);
  if (!hospitalId) return;
  try {
    const [appts, patients] = await Promise.all([listAppointments(hospitalId), listPatients(hospitalId)]);
    const byId = new Map(patients.map((p) => [p.patientId, p]));
    const t = today();
    res.json({
      appointments: appts.map((a) => {
        const p = byId.get(a.patientId);
        return {
          appointmentId: a.appointmentId,
          reference: a.appointmentId.slice(0, 8).toUpperCase(),
          department: a.departmentId,
          date: a.appointmentDate,
          time: a.appointmentTime,
          status: a.status,
          upcoming: (a.status === "booked" || a.status === "rescheduled") && a.appointmentDate >= t,
          cancelledBy: a.cancelledBy ?? null,
          patientName: p?.name ?? null,
          patientPhone: maskPhone(p?.verifiedPhone),
        };
      }),
    });
  } catch (err) {
    fail(res, err);
  }
});

commandDataRouter.post("/appointments/:appointmentId/cancel", ...staff, async (req, res) => {
  const hospitalId = hospitalScope(req, res);
  if (!hospitalId) return;
  try {
    const id = String(req.params.appointmentId ?? "");
    if (!/^[A-Za-z0-9-]{8,80}$/.test(id)) return void res.status(400).json({ error: "invalid_id" });
    const r = await cancelAppointmentIfActive(id, hospitalId, null, "staff");
    if (!r.ok) return void res.status(r.reason === "appointment_not_found" ? 404 : 409).json({ error: r.reason });
    await writeAuditLog({ hospitalId, actor: "command-staff", action: "appointment-cancelled", entityType: "appointment", entityId: id, metadata: { slot: `${r.appointment.appointmentDate} ${r.appointment.appointmentTime}`, department: r.appointment.departmentId } });
    broadcast("clinova:appointment:updated", id, hospitalId, { appointmentId: id, status: "cancelled" });
    res.json({ ok: true });
  } catch (err) {
    fail(res, err);
  }
});

// ---------------------------------------------------------------------
// Patients
// ---------------------------------------------------------------------
commandDataRouter.get("/patients", ...staff, async (req, res) => {
  const hospitalId = hospitalScope(req, res);
  if (!hospitalId) return;
  try {
    const [patients, appts, journeys] = await Promise.all([listPatients(hospitalId), listAppointments(hospitalId), listJourneys(hospitalId, 200)]);
    const t = today();
    res.json({
      patients: patients.map((p) => {
        const mine = appts.filter((a) => a.patientId === p.patientId);
        const j = journeys.find((x) => x.patientId === p.patientId);
        return { patientId: p.patientId, name: p.name, phone: maskPhone(p.verifiedPhone), upcoming: mine.filter((a) => (a.status === "booked" || a.status === "rescheduled") && a.appointmentDate >= t).length, total: mine.length, onSite: j ? onSite(j) : false, activeAgent: j && onSite(j) ? j.activeAgent ?? null : null };
      }),
    });
  } catch (err) {
    fail(res, err);
  }
});

// ---------------------------------------------------------------------
// Hospital settings (departments, slots, days, hours, escalation number)
// ---------------------------------------------------------------------
commandDataRouter.get("/hospital", ...staff, async (req, res) => {
  const hospitalId = hospitalScope(req, res);
  if (!hospitalId) return;
  try {
    const h = await getHospital(hospitalId);
    if (!h) return void res.status(404).json({ error: "hospital_not_found" });
    const fromEnv = !h.escalationContact && !!process.env.HOSPITAL_ESCALATION_CONTACT;
    res.json({
      hospital: {
        hospitalId,
        name: h.name,
        address: h.address,
        departments: h.departments,
        appointmentSlots: h.appointmentSlots,
        workingDays: h.workingDays,
        operatingHours: h.operatingHours,
        supportedLanguages: h.supportedLanguages,
        receptionNumbers: h.phoneNumbers ?? [],
        // The full number is shown to staff here so it can be edited; it is the hospital's own desk line.
        escalationContact: h.escalationContact ?? null,
        escalationContactEffective: maskPhone(await escalationNumber(hospitalId)),
        escalationContactSource: h.escalationContact ? "settings" : fromEnv ? "deployment" : "none",
      },
    });
  } catch (err) {
    fail(res, err);
  }
});

const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const HospitalPatch = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  address: z.string().trim().max(240).nullable().optional(),
  departments: z.array(z.string().trim().min(2).max(60)).min(1).max(40).optional(),
  appointmentSlots: z.array(HHMM).min(1).max(48).optional(),
  workingDays: z.array(z.number().int().min(1).max(7)).min(1).max(7).optional(),
  operatingHours: z.string().trim().max(120).nullable().optional(),
  supportedLanguages: z.array(z.string().trim().min(2).max(10)).max(10).optional(),
  receptionNumbers: z.array(z.string().regex(/^\+\d{8,15}$/, "use +country code and number")).max(5).optional(),
  escalationContact: z.string().regex(/^\+\d{8,15}$/, "use +country code and number, e.g. +919876543210").nullable().optional(),
});
commandDataRouter.patch("/hospital", ...staff, async (req, res) => {
  const hospitalId = hospitalScope(req, res);
  if (!hospitalId) return;
  try {
    const body = HospitalPatch.parse(req.body);
    const { receptionNumbers, ...rest } = body;
    const patch = {
      ...rest,
      ...(rest.departments ? { departments: [...new Set(rest.departments)] } : {}),
      ...(rest.appointmentSlots ? { appointmentSlots: [...new Set(rest.appointmentSlots)].sort() } : {}),
      ...(rest.workingDays ? { workingDays: [...new Set(rest.workingDays)].sort() } : {}),
      ...(receptionNumbers ? { phoneNumbers: receptionNumbers } : {}),
    };
    await updateHospitalConfig(hospitalId, patch);
    await writeAuditLog({ hospitalId, actor: "command-staff", action: "hospital-settings-updated", entityType: "hospital", entityId: hospitalId, metadata: { fields: Object.keys(body) } });
    res.json({ ok: true });
  } catch (err) {
    fail(res, err);
  }
});

// ---------------------------------------------------------------------
// Staff directory (Firestore `staff`)
// ---------------------------------------------------------------------
interface StaffMember {
  staffId: string;
  hospitalId: string;
  name: string;
  role: string;
  department: string | null;
  phone: string | null;
  onDuty: boolean;
  escalationResponder: boolean;
}
const StaffBody = z.object({
  name: z.string().trim().min(2).max(80),
  role: z.string().trim().min(2).max(60),
  department: z.string().trim().max(60).nullable().optional(),
  phone: z.string().regex(/^\+\d{8,15}$/, "use +country code and number").nullable().optional(),
  onDuty: z.boolean().default(true),
  escalationResponder: z.boolean().default(false),
});
commandDataRouter.get("/staff", ...staff, async (req, res) => {
  const hospitalId = hospitalScope(req, res);
  if (!hospitalId) return;
  try {
    const snap = await fs().collection("staff").where("hospitalId", "==", hospitalId).get();
    res.json({ staff: snap.docs.map((d) => d.data() as StaffMember).sort((a, b) => a.name.localeCompare(b.name)) });
  } catch (err) {
    fail(res, err);
  }
});
commandDataRouter.post("/staff", ...staff, async (req, res) => {
  const hospitalId = hospitalScope(req, res);
  if (!hospitalId) return;
  try {
    const b = StaffBody.parse(req.body);
    const m: StaffMember = { staffId: `stf_${randomUUID().slice(0, 12)}`, hospitalId, name: b.name, role: b.role, department: b.department ?? null, phone: b.phone ?? null, onDuty: b.onDuty, escalationResponder: b.escalationResponder };
    await fs().collection("staff").doc(m.staffId).set({ ...m, createdAt: FieldValue.serverTimestamp() });
    await writeAuditLog({ hospitalId, actor: "command-staff", action: "staff-added", entityType: "staff", entityId: m.staffId, metadata: { role: m.role } });
    res.status(201).json({ staff: m });
  } catch (err) {
    fail(res, err);
  }
});
commandDataRouter.patch("/staff/:staffId", ...staff, async (req, res) => {
  const hospitalId = hospitalScope(req, res);
  if (!hospitalId) return;
  try {
    const b = StaffBody.partial().parse(req.body);
    const ref = fs().collection("staff").doc(String(req.params.staffId));
    const snap = await ref.get();
    if (!snap.exists || (snap.data() as StaffMember).hospitalId !== hospitalId) return void res.status(404).json({ error: "staff_not_found" });
    await ref.set({ ...b, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    res.json({ ok: true });
  } catch (err) {
    fail(res, err);
  }
});
commandDataRouter.delete("/staff/:staffId", ...staff, async (req, res) => {
  const hospitalId = hospitalScope(req, res);
  if (!hospitalId) return;
  try {
    const ref = fs().collection("staff").doc(String(req.params.staffId));
    const snap = await ref.get();
    if (!snap.exists || (snap.data() as StaffMember).hospitalId !== hospitalId) return void res.status(404).json({ error: "staff_not_found" });
    await ref.delete();
    await writeAuditLog({ hospitalId, actor: "command-staff", action: "staff-removed", entityType: "staff", entityId: String(req.params.staffId), metadata: {} });
    res.json({ ok: true });
  } catch (err) {
    fail(res, err);
  }
});

// ---------------------------------------------------------------------
// Reception (voice agent) status, from real call data
// ---------------------------------------------------------------------
commandDataRouter.get("/reception/status", ...staff, async (req, res) => {
  const hospitalId = hospitalScope(req, res);
  if (!hospitalId) return;
  try {
    const [hospital, page] = await Promise.all([getHospital(hospitalId), listCallSessionsPage(hospitalId, 100)]);
    const sessions = page.sessions;
    const t = today();
    const weekAgo = new Date(Date.now() - 7 * 86400_000).toISOString();
    const toolCounts: Record<string, number> = {};
    for (const s of sessions) for (const a of s.toolActivity ?? []) if (a.status === "completed") toolCounts[a.toolName] = (toolCounts[a.toolName] ?? 0) + 1;
    const langs: Record<string, number> = {};
    for (const s of sessions) if (s.language) for (const l of s.language.split("+")) langs[l] = (langs[l] ?? 0) + 1;
    const assistant = process.env.VAPI_ASSISTANT_ID ?? "";
    res.json({
      configured: { assistant: !!assistant, phoneNumber: !!process.env.VAPI_PHONE_NUMBER_ID, webhookAuth: !!process.env.VAPI_WEBHOOK_BEARER_TOKEN, escalationNumber: !!(await escalationNumber(hospitalId)) },
      assistantId: assistant ? `${assistant.slice(0, 8)}…` : null,
      receptionNumbers: (hospital?.phoneNumbers ?? []).map((n) => n),
      escalationNumber: maskPhone(await escalationNumber(hospitalId)),
      lastCallAt: sessions[0]?.startedAt ?? null,
      callsToday: sessions.filter((s) => String(s.startedAt ?? "").startsWith(t)).length,
      callsThisWeek: sessions.filter((s) => String(s.startedAt ?? "") >= weekAgo).length,
      escalatedCalls: sessions.filter((s) => (s.escalationStatus ?? "none") !== "none").length,
      transferredCalls: sessions.filter((s) => s.transferStatus === "requested").length,
      averageDurationSeconds: Math.round(sessions.filter((s) => s.durationSeconds).reduce((n, s) => n + (s.durationSeconds ?? 0), 0) / Math.max(1, sessions.filter((s) => s.durationSeconds).length)),
      toolUsage: toolCounts,
      languages: langs,
      supportedLanguages: hospital?.supportedLanguages ?? [],
    });
  } catch (err) {
    fail(res, err);
  }
});

// ---------------------------------------------------------------------
// AirGents: real activity per agent
// ---------------------------------------------------------------------
commandDataRouter.get("/airgents/activity", ...staff, async (req, res) => {
  const hospitalId = hospitalScope(req, res);
  if (!hospitalId) return;
  try {
    const [journeys, deployments] = await Promise.all([listJourneys(hospitalId, 200), listDeployments(hospitalId)]);
    const t = today();
    const live = deployments.filter((d) => d.status === "ACTIVE");
    const agents = AGENTS.map((agent) => {
      let metToday = 0;
      let answersToday = 0;
      let last: string | null = null;
      for (const j of journeys) {
        const entries = (j.agentTimeline ?? []).filter((e) => e.agent === agent);
        if (entries.some((e) => e.at.startsWith(t) && (e.action === "patient-within-radius" || (agent === "ARRIVA" && e.action === "checked-in")))) metToday++;
        answersToday += entries.filter((e) => e.at.startsWith(t) && e.action === "patient-answered").length;
        const l = entries.at(-1)?.at ?? null;
        if (l && (!last || l > last)) last = l;
      }
      return { agent, metToday, answersToday, lastActivityAt: last, withPatientsNow: journeys.filter((j) => onSite(j) && j.activeAgent === agent).length, placedOnPaths: live.filter((d) => d.agents.some((a) => a.agent === agent && a.position)).length };
    });
    res.json({ agents, paths: live.map((d) => ({ deploymentId: d.deploymentId, destinationName: d.destinationName, pathLengthM: d.pathLengthM, trackingMode: d.trackingMode ?? "ar", demo: !!d.demo })) });
  } catch (err) {
    fail(res, err);
  }
});
