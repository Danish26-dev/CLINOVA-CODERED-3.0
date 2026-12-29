// =====================================================================
// Patient portal (the CLINOVA patient app reached from the landing page).
//
// Login: the phone number the patient booked with (by calling CLINOVA
// Reception) + the last 4 digits of that number as the PIN. This is a demo
// identity check, not strong authentication: anyone who knows the number
// knows the PIN. Brute force is limited per IP and per number.
//
// A login issues a random session token (only its SHA-256 is stored, in
// `patient_sessions`, 7-day expiry). The portal sends it as x-patient-token.
// =====================================================================
import { Router, type Request, type Response } from "express";
import { createHash, randomBytes } from "node:crypto";
import { Firestore, FieldValue } from "@google-cloud/firestore";
import { z } from "zod";
import { requireFirestore } from "./calls.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { DEMO_HOSPITAL_ID, isKnownHospital } from "../services/hospital.js";
import { cancelAppointmentIfActive, findPatientByPhone, getHospital, getJourney, getPatient, writeAuditLog } from "../services/domainStore.js";
import { broadcast } from "../services/realtime.js";
import { AGENTS } from "../services/airgents.js";
import type { Appointment, Patient, PatientJourney } from "../types/domain.js";

export const patientPortalRouter = Router();

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const CHECK_IN_TTL_MS = 12 * 60 * 60 * 1000;
const SESSIONS = "patient_sessions";
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
let db: Firestore | null = null;
const fs = () => (db ??= new Firestore({ ignoreUndefinedProperties: true }));

/** Digits with country code: 10-digit Indian numbers get 91, a leading 0 is dropped. */
export function normalisePhoneDigits(input: string): string {
  let d = input.replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  if (d.length === 10) d = `91${d}`;
  return d;
}
const mask = (digits: string) => `+${digits.slice(0, digits.length - 10)} ${"•".repeat(6)}${digits.slice(-4)}`;

// Per-number lockout after repeated wrong PINs (in memory, per instance).
const fails = new Map<string, { count: number; until: number }>();

const loginLimiter = rateLimit({ windowMs: 60_000, max: 10 });
const meLimiter = rateLimit({ windowMs: 60_000, max: 120 });

const Login = z.object({ phone: z.string().trim().min(8).max(20), pin: z.string().regex(/^\d{4}$/, "PIN is 4 digits"), hospitalId: z.string().max(40).optional() });

patientPortalRouter.post("/patient/login", loginLimiter, requireFirestore, async (req: Request, res: Response) => {
  const parsed = Login.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: "invalid_body", message: "Enter your phone number and the 4-digit PIN." });
  const hospitalId = parsed.data.hospitalId || DEMO_HOSPITAL_ID;
  if (!(await isKnownHospital(hospitalId))) return void res.status(404).json({ error: "unknown_hospital" });
  const digits = normalisePhoneDigits(parsed.data.phone);
  if (digits.length < 11 || digits.length > 15) return void res.status(400).json({ error: "invalid_phone", message: "Enter the full phone number you booked with." });

  const lock = fails.get(digits);
  if (lock && lock.until > Date.now()) return void res.status(429).json({ error: "locked", message: "Too many wrong PINs. Try again in 15 minutes." });

  const patient = await findPatientByPhone(hospitalId, `+${digits}`);
  if (!patient || parsed.data.pin !== digits.slice(-4)) {
    const f = fails.get(digits) ?? { count: 0, until: 0 };
    f.count += 1;
    if (f.count >= MAX_FAILS) {
      f.until = Date.now() + LOCK_MS;
      f.count = 0;
    }
    fails.set(digits, f);
    // Same answer for "unknown number" and "wrong PIN".
    return void res.status(401).json({ error: "invalid_login", message: "We couldn't find a booking for that number and PIN. Use the number you called CLINOVA Reception from; the PIN is its last 4 digits." });
  }
  fails.delete(digits);

  const token = `pt_${randomBytes(32).toString("base64url")}`;
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  await fs().collection(SESSIONS).doc(sha256(token)).set({ hospitalId, patientId: patient.patientId, expiresAt, createdAt: FieldValue.serverTimestamp() });
  await writeAuditLog({ hospitalId, actor: "patient-portal", action: "patient-login", entityType: "patient", entityId: patient.patientId, metadata: { method: "PHONE_LAST4" } });
  res.json({ token, expiresAt, patient: { name: patient.name, phone: mask(digits) } });
});

async function sessionFrom(req: Request): Promise<{ hospitalId: string; patient: Patient; tokenHash: string } | null> {
  const token = req.header("x-patient-token") || "";
  if (!token.startsWith("pt_") || token.length > 100) return null;
  const hash = sha256(token);
  const snap = await fs().collection(SESSIONS).doc(hash).get();
  if (!snap.exists) return null;
  const s = snap.data() as { hospitalId: string; patientId: string; expiresAt: string };
  if (Date.parse(s.expiresAt) <= Date.now()) return null;
  const patient = await getPatient(s.hospitalId, s.patientId);
  return patient ? { hospitalId: s.hospitalId, patient, tokenHash: hash } : null;
}

patientPortalRouter.post("/patient/logout", meLimiter, requireFirestore, async (req, res) => {
  const s = await sessionFrom(req);
  if (s) await fs().collection(SESSIONS).doc(s.tokenHash).delete();
  res.json({ ok: true });
});

/** Everything the patient app shows: bookings (made by phone), and the live AirGent visit. */
patientPortalRouter.get("/patient/me", meLimiter, requireFirestore, async (req, res) => {
  try {
    const s = await sessionFrom(req);
    if (!s) return void res.status(401).json({ error: "session_expired", message: "Please log in again." });
    const { hospitalId, patient } = s;
    const [hospital, journey, apptSnap] = await Promise.all([
      getHospital(hospitalId),
      getJourney(hospitalId, patient.patientId),
      fs().collection("appointments").where("hospitalId", "==", hospitalId).where("patientId", "==", patient.patientId).get(),
    ]);
    const today = new Date().toISOString().slice(0, 10);
    const appointments = apptSnap.docs
      .map((d) => d.data() as Appointment)
      .map((a) => ({
        appointmentId: a.appointmentId,
        reference: a.appointmentId.slice(0, 8).toUpperCase(),
        department: a.departmentId,
        date: a.appointmentDate,
        time: a.appointmentTime,
        status: a.status,
        upcoming: ["booked", "rescheduled"].includes(a.status) && a.appointmentDate >= today,
      }))
      .sort((a, b) => (a.upcoming === b.upcoming ? (a.upcoming ? `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`) : `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`)) : a.upcoming ? -1 : 1));
    const digits = patient.verifiedPhone.replace(/\D/g, "");
    res.json({
      hospital: { hospitalId, name: hospital?.name ?? hospitalId, receptionNumbers: hospital?.phoneNumbers ?? [], openingHours: hospital?.operatingHours ?? null },
      patient: { name: patient.name, firstName: patient.name?.trim().split(/\s+/)[0] ?? null, phone: mask(digits), last4: digits.slice(-4) },
      appointments,
      // In the shape the AirGent check-in (ARRIVA) uses, so the app can hand over directly.
      visitBookings: appointments
        .filter((a) => a.upcoming)
        .map((a) => ({ appointmentId: a.appointmentId, reference: a.reference, department: a.department, date: a.date, time: a.time, patientInitial: patient.name ? patient.name.trim().charAt(0) : null })),
      journey: journey ? visitView(journey) : null,
    });
  } catch (err) {
    console.error("[patient-portal] me failed:", err instanceof Error ? err.message : err);
    res.status(500).json({ error: "internal_error" });
  }
});

/** Patient cancels one of their own upcoming appointments. */
patientPortalRouter.post("/patient/appointments/:appointmentId/cancel", meLimiter, requireFirestore, async (req, res) => {
  try {
    const s = await sessionFrom(req);
    if (!s) return void res.status(401).json({ error: "session_expired", message: "Please log in again." });
    const id = String(req.params.appointmentId ?? "");
    if (!/^[A-Za-z0-9-]{8,80}$/.test(id)) return void res.status(400).json({ error: "invalid_id" });
    const r = await cancelAppointmentIfActive(id, s.hospitalId, s.patient.patientId, "patient-app");
    if (!r.ok) return void res.status(r.reason === "appointment_not_found" ? 404 : 409).json({ error: r.reason, message: r.reason === "appointment_not_found" ? "That booking wasn't found on your number." : "That booking is already cancelled or completed." });
    const a = r.appointment;
    await writeAuditLog({ hospitalId: s.hospitalId, actor: "patient-portal", action: "appointment-cancelled", entityType: "appointment", entityId: a.appointmentId, metadata: { slot: `${a.appointmentDate} ${a.appointmentTime}`, department: a.departmentId } });
    broadcast("clinova:appointment:updated", a.appointmentId, s.hospitalId, { appointmentId: a.appointmentId, status: "cancelled", patientId: s.patient.patientId });
    res.json({ ok: true, appointment: { appointmentId: a.appointmentId, department: a.departmentId, date: a.appointmentDate, time: a.appointmentTime, status: a.status } });
  } catch (err) {
    console.error("[patient-portal] cancel failed:", err instanceof Error ? err.message : err);
    res.status(500).json({ error: "internal_error" });
  }
});

function visitView(j: PatientJourney) {
  const timeline = j.agentTimeline ?? [];
  const lastCheckIn = timeline.map((t) => t.action).lastIndexOf("checked-in");
  const thisVisit = lastCheckIn >= 0 ? timeline.slice(lastCheckIn) : [];
  const met = AGENTS.filter((a) => thisVisit.some((t) => t.agent === a && (t.action === "patient-within-radius" || t.action === "checked-in")));
  return {
    // A check-in belongs to one visit: older than 12 hours (yesterday's, a rehearsal) doesn't count.
    checkedIn: j.arrival?.status === "CONFIRMED" && lastCheckIn >= 0 && Date.now() - Date.parse(j.arrival?.confirmedAt ?? timeline[lastCheckIn]?.at ?? "") < CHECK_IN_TTL_MS,
    appointmentId: j.appointmentId ?? null,
    currentStage: j.currentStage,
    activeAgent: j.activeAgent ?? null,
    agentsMet: met,
    recent: thisVisit
      .slice(-8)
      .reverse()
      .map((t) => ({ agent: t.agent, action: t.action, detail: t.detail ?? null, at: t.at })),
  };
}
