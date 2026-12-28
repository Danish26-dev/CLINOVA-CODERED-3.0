// =====================================================================
// On-site AirGents (operator PWA + patient PWA).
//
// Operator: staff create a deployment link; on an Android phone the
// operator photographs each agent's location, records the entrance GPS,
// then walks the path in AR (WebXR) and drops the five AirGents along it.
//
// Patient: a GPS geofence around the recorded entrance raises ARRIVA's
// "you're here" alert (hospital scale: indoor GPS can't do metres). ARRIVA
// checks the patient in with the last 4 digits of their phone number and,
// if needed, which booking. Inside, the patient starts AR at the ARRIVA
// spot (shown by ARRIVA's photo); each agent's 200-inch (5.08 m) radius is
// measured against AR tracking in that same floor frame.
//
// Honest limits: AR positions are relative to the starting spot and drift
// over distance; they are good for a short path, not a surveyed map.
// =====================================================================
import { Firestore, FieldValue } from "@google-cloud/firestore";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { AirGent, AirgentDeployment, FloorPoint, PatientJourney } from "../types/domain.js";
import { getHospital, listJourneys, patchJourneyOnSite, upsertJourney, writeAuditLog } from "./domainStore.js";
import { issueNavigationLink, JourneyError } from "./navix.js";
import { broadcast } from "./realtime.js";

export const AGENTS: AirGent[] = ["ARRIVA", "NAVIX", "CONSULTA", "SERVIX", "CONTINUA"];
/** 200 inches. */
export const AGENT_RADIUS_M = 5.08;
const DEPLOY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const COL = "airgent_deployments";
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

let db: Firestore | null = null;
const fs = () => (db ??= new Firestore({ ignoreUndefinedProperties: true }));

// ---------------------------------------------------------------------
// Deployments
// ---------------------------------------------------------------------
export async function createDeployment(hospitalId: string): Promise<{ deployment: AirgentDeployment; token: string }> {
  const deploymentId = `dep_${randomUUID().slice(0, 12)}`;
  const token = `${deploymentId}.${randomBytes(32).toString("base64url")}`;
  const deployment: AirgentDeployment = {
    deploymentId,
    hospitalId,
    status: "DRAFT",
    destinationName: null,
    gps: null,
    agents: AGENTS.map((agent) => ({ agent, position: null, pointIndex: null, hasPhoto: false })),
    path: [],
    pathLengthM: 0,
    tokenHash: sha256(token),
    tokenExpiresAt: new Date(Date.now() + DEPLOY_TOKEN_TTL_MS).toISOString(),
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    deployedAt: null,
  };
  await fs().collection(COL).doc(deploymentId).set(deployment);
  await writeAuditLog({ hospitalId, actor: "command-staff", action: "airgent-deployment-link-created", entityType: "airgent_deployment", entityId: deploymentId, metadata: {} });
  return { deployment, token };
}

/** Same error for unknown id and wrong secret. */
export async function deploymentFromToken(token: string): Promise<AirgentDeployment> {
  const dot = token.indexOf(".");
  if (dot < 1 || token.length > 200) throw new JourneyError(401, "invalid_link", "This deployment link is not valid.");
  const snap = await fs().collection(COL).doc(token.slice(0, dot)).get();
  const d = snap.exists ? (snap.data() as AirgentDeployment) : null;
  if (!d || !d.tokenHash || d.tokenHash !== sha256(token)) throw new JourneyError(401, "invalid_link", "This deployment link is not valid.");
  if (!d.tokenExpiresAt || Date.parse(d.tokenExpiresAt) <= Date.now()) throw new JourneyError(410, "link_expired", "This deployment link has expired. Create a new one in CLINOVA Command.");
  return d;
}

export async function listDeployments(hospitalId: string): Promise<AirgentDeployment[]> {
  const snap = await fs().collection(COL).where("hospitalId", "==", hospitalId).get();
  return snap.docs.map((d) => d.data() as AirgentDeployment).sort((a, b) => String(b.deployedAt ?? "").localeCompare(String(a.deployedAt ?? "")));
}

export function publicDeployment(d: AirgentDeployment) {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { tokenHash, tokenExpiresAt, ...rest } = d;
  return rest;
}

export async function setDeploymentDetails(d: AirgentDeployment, patch: { destinationName?: string | null; gps?: AirgentDeployment["gps"] }): Promise<void> {
  await fs().collection(COL).doc(d.deploymentId).set({ ...patch, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
}

/** Photos are stored as bytes in a sub-document (one per agent, < 900 KB). */
export async function savePhoto(d: AirgentDeployment, agent: AirGent, bytes: Buffer, contentType: string): Promise<void> {
  if (bytes.length > 900_000) throw new JourneyError(413, "photo_too_large", "The photo is too large. Try again; the app resizes it automatically.");
  await fs().collection(COL).doc(d.deploymentId).collection("photos").doc(agent).set({ contentType, bytes, updatedAt: FieldValue.serverTimestamp() });
  const agents = d.agents.map((a) => (a.agent === agent ? { ...a, hasPhoto: true } : a));
  await fs().collection(COL).doc(d.deploymentId).set({ agents, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
}

export async function getPhoto(deploymentId: string, agent: AirGent): Promise<{ contentType: string; bytes: Buffer } | null> {
  const snap = await fs().collection(COL).doc(deploymentId).collection("photos").doc(agent).get();
  if (!snap.exists) return null;
  const data = snap.data() as { contentType: string; bytes: Buffer };
  return { contentType: data.contentType, bytes: Buffer.from(data.bytes) };
}

function pathLength(points: FloorPoint[]): number {
  let m = 0;
  for (let i = 1; i < points.length; i++) m += Math.hypot(points[i][0] - points[i - 1][0], points[i][2] - points[i - 1][2]);
  return Math.round(m * 100) / 100;
}

/** Saves the AR path + agent placements and makes this the hospital's active
 *  deployment for its destination (any previous one is archived). */
export async function deployPath(
  d: AirgentDeployment,
  input: { path: FloorPoint[]; agents: Array<{ agent: AirGent; pointIndex: number }>; destinationName: string | null; gps: AirgentDeployment["gps"]; trackingMode?: "ar" | "compass" }
): Promise<AirgentDeployment> {
  if (input.path.length < 2) throw new JourneyError(400, "path_too_short", "Walk a little further before stopping: the path needs at least two points.");
  const placed = new Map(input.agents.map((a) => [a.agent, a.pointIndex]));
  for (const a of AGENTS) if (!placed.has(a)) throw new JourneyError(400, "agent_missing", `${a} has not been placed on the path yet.`);
  let last = -1;
  for (const a of AGENTS) {
    const i = placed.get(a)!;
    if (i < 0 || i >= input.path.length) throw new JourneyError(400, "agent_out_of_path", `${a} is not on the path.`);
    if (i < last) throw new JourneyError(400, "agent_order", "Agents must be placed in order along the path: ARRIVA, NAVIX, CONSULTA, SERVIX, CONTINUA.");
    last = i;
  }
  const photos = new Map(d.agents.map((a) => [a.agent, a.hasPhoto]));
  const agents = AGENTS.map((agent) => ({ agent, pointIndex: placed.get(agent)!, position: input.path[placed.get(agent)!], hasPhoto: !!photos.get(agent) }));

  // Archive any earlier active deployment for the same destination.
  const previous = (await listDeployments(d.hospitalId)).filter((x) => x.status === "ACTIVE" && x.deploymentId !== d.deploymentId && (x.destinationName ?? null) === (input.destinationName ?? null));
  const batch = fs().batch();
  for (const p of previous) batch.set(fs().collection(COL).doc(p.deploymentId), { status: "ARCHIVED", updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  const deployedAt = new Date().toISOString();
  const next: Partial<AirgentDeployment> = {
    status: "ACTIVE",
    path: input.path,
    pathLengthM: pathLength(input.path),
    // "ar": ARCore frame from ARRIVA's spot. "compass": metres east (x) / south (z) from ARRIVA, by steps + compass.
    trackingMode: input.trackingMode ?? "ar",
    agents,
    destinationName: input.destinationName,
    gps: input.gps ?? d.gps ?? null,
    deployedAt,
    updatedAt: FieldValue.serverTimestamp(),
  };
  batch.set(fs().collection(COL).doc(d.deploymentId), next, { merge: true });
  await batch.commit();
  await writeAuditLog({ hospitalId: d.hospitalId, actor: "operator-pwa", action: "airgents-deployed", entityType: "airgent_deployment", entityId: d.deploymentId, metadata: { points: input.path.length, lengthM: next.pathLengthM, destinationName: input.destinationName, archived: previous.length } });
  broadcast("clinova:airgents:deployed", d.deploymentId, d.hospitalId, { deploymentId: d.deploymentId, destinationName: input.destinationName, pathLengthM: next.pathLengthM, agents: AGENTS });
  return { ...d, ...next } as AirgentDeployment;
}

/** The active deployment whose destination matches the booking, else the most recent active one. */
export async function deploymentForBooking(hospitalId: string, departmentId: string | null): Promise<AirgentDeployment | null> {
  const active = (await listDeployments(hospitalId)).filter((d) => d.status === "ACTIVE");
  if (!active.length) return null;
  const n = (departmentId ?? "").toLowerCase();
  return active.find((d) => (d.destinationName ?? "").toLowerCase() === n) ?? active[0];
}

export async function hospitalSummary(hospitalId: string) {
  const [hospital, active] = await Promise.all([getHospital(hospitalId), listDeployments(hospitalId)]);
  const live = active.filter((d) => d.status === "ACTIVE");
  return {
    hospitalId,
    name: hospital?.name ?? hospitalId,
    // Geofence centre: the entrance GPS recorded by the operator (most recent deployment with GPS).
    geofence: live.find((d) => d.gps)?.gps ? { ...live.find((d) => d.gps)!.gps!, radiusM: 150 } : null,
    deployed: live.length > 0,
  };
}

// ---------------------------------------------------------------------
// ARRIVA check-in: last 4 digits of the phone number, then which booking
// ---------------------------------------------------------------------
export interface BookingCandidate {
  appointmentId: string;
  reference: string;
  department: string;
  date: string;
  time: string;
  patientInitial: string | null;
}

async function bookingsForLast4(hospitalId: string, last4: string): Promise<Array<BookingCandidate & { patientId: string; patientName: string | null }>> {
  const patients = (await fs().collection("patients").where("hospitalId", "==", hospitalId).get()).docs
    .map((d) => d.data() as { patientId: string; name: string | null; verifiedPhone: string })
    .filter((p) => (p.verifiedPhone ?? "").replace(/\D/g, "").endsWith(last4));
  const today = new Date().toISOString().slice(0, 10);
  const out: Array<BookingCandidate & { patientId: string; patientName: string | null }> = [];
  for (const p of patients) {
    const appts = await fs().collection("appointments").where("hospitalId", "==", hospitalId).where("patientId", "==", p.patientId).get();
    for (const a of appts.docs) {
      const x = a.data() as { appointmentId: string; departmentId: string; appointmentDate: string; appointmentTime: string; status: string };
      if (!["booked", "rescheduled"].includes(x.status) || x.appointmentDate < today) continue;
      out.push({ appointmentId: x.appointmentId, reference: x.appointmentId.slice(0, 8).toUpperCase(), department: x.departmentId, date: x.appointmentDate, time: x.appointmentTime, patientInitial: p.name ? p.name.trim().charAt(0) : null, patientId: p.patientId, patientName: p.name });
    }
  }
  return out.sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
}

/** Step 1: which bookings match these 4 digits? Returns no patient names. */
export async function lookupBookings(hospitalId: string, last4: string): Promise<BookingCandidate[]> {
  const found = await bookingsForLast4(hospitalId, last4);
  if (found.length > 6) throw new JourneyError(409, "too_many_matches", "Several patients match those digits. Please check in at the reception desk.");
  return found.map(({ appointmentId, reference, department, date, time, patientInitial }) => ({ appointmentId, reference, department, date, time, patientInitial }));
}

/** Step 2: confirm one booking. The appointment must belong to a patient whose
 *  number ends in the same 4 digits. Confirms arrival and returns a visit token. */
export async function confirmCheckIn(hospitalId: string, last4: string, appointmentId: string) {
  const match = (await bookingsForLast4(hospitalId, last4)).find((b) => b.appointmentId === appointmentId);
  if (!match) throw new JourneyError(404, "booking_not_found", "That booking doesn't match those digits.");
  const existing = (await listJourneys(hospitalId, 200)).find((j) => j.patientId === match.patientId);
  if (!existing) await upsertJourney(hospitalId, match.patientId, { currentStage: "appointment", appointmentId: match.appointmentId });
  const journey = await patchJourneyOnSite(
    hospitalId,
    match.patientId,
    {
      currentStage: "arrival",
      activeAgent: "ARRIVA",
      appointmentId: match.appointmentId,
      navigation: null,
      arrival: { status: "CONFIRMED", geofenceSource: null, confirmedBy: "LAST4_BOOKING", confirmedAt: new Date().toISOString(), confirmedNodeId: null },
      pendingTasks: [`Booking ${match.reference}: ${match.department} ${match.date} ${match.time}`],
    },
    { agent: "ARRIVA", action: "checked-in", detail: `Checked in with phone digits and booking ${match.reference} (${match.department}).` }
  );
  await writeAuditLog({ hospitalId, actor: "arriva", action: "patient-checked-in", entityType: "journey", entityId: journey.journeyId, metadata: { method: "LAST4_BOOKING", appointmentId } });
  const link = await issueNavigationLink(hospitalId, match.patientId);
  const deployment = await deploymentForBooking(hospitalId, match.department);
  broadcast("clinova:journey:updated", journey.journeyId, hospitalId, { patientId: match.patientId, journeyId: journey.journeyId, currentStage: journey.currentStage, activeAgent: "ARRIVA" });
  return {
    visitToken: link.token,
    booking: { reference: match.reference, department: match.department, date: match.date, time: match.time },
    firstName: match.patientName?.split(" ")[0] ?? null,
    deployment: deployment ? publicDeployment(deployment) : null,
  };
}

// ---------------------------------------------------------------------
// Agent proximity (AR-tracked, 5.08 m) reported by the patient PWA
// ---------------------------------------------------------------------
const STAGE_FOR: Record<AirGent, PatientJourney["currentStage"]> = {
  ARRIVA: "arrival",
  NAVIX: "arrival",
  CONSULTA: "consultation",
  SERVIX: "diagnostics",
  CONTINUA: "billing",
};
const SAYS: Record<AirGent, string> = {
  ARRIVA: "You're checked in. Follow the line; I'll pass you to NAVIX.",
  NAVIX: "I'm NAVIX. Keep following the line to your department.",
  CONSULTA: "I'm CONSULTA. You've reached your consultation area. Please take a seat.",
  SERVIX: "I'm SERVIX. I handle tests and services if your doctor sends you for them.",
  CONTINUA: "I'm CONTINUA. I'll help with billing and your follow-up.",
};

/** Only this visit counts: timeline entries after the most recent check-in. */
function metThisVisit(j: PatientJourney, agent: AirGent): boolean {
  const timeline = j.agentTimeline ?? [];
  const lastCheckIn = timeline.map((t) => t.action).lastIndexOf("checked-in");
  return timeline.slice(lastCheckIn + 1).some((t) => t.agent === agent && t.action === "patient-within-radius");
}

export async function agentReached(j: PatientJourney, agent: AirGent, distanceM: number) {
  if (metThisVisit(j, agent)) return { journey: j, message: SAYS[agent], duplicate: true };
  let duplicate = false;
  // Decide on the transaction's snapshot: the phone can report several agents at once.
  const next = await patchJourneyOnSite(
    j.hospitalId,
    j.patientId,
    (existing) => {
      if (metThisVisit(existing, agent)) {
        duplicate = true;
        return null;
      }
      const currentOrder = existing.activeAgent ? AGENTS.indexOf(existing.activeAgent) : -1;
      return AGENTS.indexOf(agent) >= currentOrder ? { activeAgent: agent, currentStage: STAGE_FOR[agent] } : {};
    },
    { agent, action: "patient-within-radius", detail: `Patient came within ${distanceM.toFixed(1)} m of ${agent} (AR-tracked, 5.08 m radius).` }
  );
  if (duplicate) return { journey: next, message: SAYS[agent], duplicate: true };
  broadcast("clinova:journey:updated", next.journeyId, next.hospitalId, { patientId: next.patientId, journeyId: next.journeyId, currentStage: next.currentStage, activeAgent: next.activeAgent, reachedAgent: agent });
  return { journey: next, message: SAYS[agent], duplicate: false };
}

// ---------------------------------------------------------------------
// Demo paths: a ready-made compass-mode path for a department, so the
// patient side can be shown with the joystick without walking the building.
// Shape: 8 m straight from ARRIVA to NAVIX, then a turn (right or left)
// and three 8 m legs to CONSULTA, SERVIX and CONTINUA. 8 m spacing keeps
// each agent's 5.08 m radius separate, so they greet one at a time.
// ---------------------------------------------------------------------
const DEMO_SPACING_M = 8;
const DEMO_STEP_M = 0.5;

export async function createDemoPath(hospitalId: string, destinationName: string, turn: "right" | "left"): Promise<AirgentDeployment> {
  const hospital = await getHospital(hospitalId);
  if (!hospital?.departments.includes(destinationName)) throw new JourneyError(400, "unknown_department", `${destinationName} is not a department of this hospital.`);
  const path: FloorPoint[] = [];
  const n = DEMO_SPACING_M / DEMO_STEP_M;
  for (let i = 0; i <= n; i++) path.push([0, 0, -i * DEMO_STEP_M]); // north
  const dir = turn === "right" ? 1 : -1; // east or west
  for (let i = 1; i <= 3 * n; i++) path.push([dir * i * DEMO_STEP_M, 0, -DEMO_SPACING_M]);
  const agents = AGENTS.map((agent, k) => ({ agent, pointIndex: k * n }));

  const { deployment } = await createDeployment(hospitalId);
  // Reuse the entrance photo and GPS from the latest real deployment, if any.
  const previous = (await listDeployments(hospitalId)).filter((d) => d.deploymentId !== deployment.deploymentId);
  const withPhoto = previous.find((d) => d.agents.find((a) => a.agent === "ARRIVA")?.hasPhoto);
  if (withPhoto) {
    const photo = await getPhoto(withPhoto.deploymentId, "ARRIVA");
    if (photo) await savePhoto(deployment, "ARRIVA", photo.bytes, photo.contentType);
  }
  const fresh = (await fs().collection(COL).doc(deployment.deploymentId).get()).data() as AirgentDeployment;
  const gps = previous.find((d) => d.gps)?.gps ?? null;
  const saved = await deployPath(fresh, { path, agents, destinationName, gps, trackingMode: "compass" });
  await fs().collection(COL).doc(deployment.deploymentId).set({ demo: true, tokenHash: null }, { merge: true });
  return { ...saved, demo: true, tokenHash: null } as AirgentDeployment;
}

// ---------------------------------------------------------------------
// Conversations: what the patient answered when an AirGent asked them
// something (shown live in CLINOVA Command → Patient Journeys).
// ---------------------------------------------------------------------
export async function agentInteraction(j: PatientJourney, agent: AirGent, question: string, answer: string) {
  const next = await patchJourneyOnSite(j.hospitalId, j.patientId, {}, { agent, action: "patient-answered", detail: `${question} → ${answer}` });
  broadcast("clinova:journey:updated", next.journeyId, next.hospitalId, { patientId: next.patientId, journeyId: next.journeyId, currentStage: next.currentStage, activeAgent: next.activeAgent });
  return next;
}
