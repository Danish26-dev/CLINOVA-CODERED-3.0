import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { requireStaff, requireFirestore, hospitalScope } from "./calls.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { isKnownHospital } from "../services/hospital.js";
import { getHospital, findActiveAppointmentForPatient } from "../services/domainStore.js";
import { JourneyError, journeyFromToken, publicJourney } from "../services/navix.js";
import {
  AGENTS,
  AGENT_RADIUS_M,
  agentInteraction,
  agentReached,
  createDemoPath,
  confirmCheckIn,
  createDeployment,
  deployPath,
  deploymentForBooking,
  deploymentFromToken,
  getPhoto,
  hospitalSummary,
  listDeployments,
  lookupBookings,
  publicDeployment,
  savePhoto,
  setDeploymentDetails,
} from "../services/airgents.js";
import type { AirGent } from "../types/domain.js";

export const airgentAppRouter = Router();

const Agent = z.enum(["ARRIVA", "NAVIX", "CONSULTA", "SERVIX", "CONTINUA"]);
const coord = z.number().finite().min(-500).max(500);
const Point = z.tuple([coord, coord, coord]);
const Gps = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracyM: z.number().min(0).max(10_000) });

function fail(res: Response, err: unknown): void {
  if (err instanceof z.ZodError) {
    res.status(400).json({ error: "invalid_body", message: err.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ") });
    return;
  }
  if (err instanceof JourneyError) {
    res.status(err.status).json({ error: err.code, message: err.message });
    return;
  }
  console.error("[airgents] unexpected error:", err instanceof Error ? err.message : err);
  res.status(500).json({ error: "internal_error", message: "Something went wrong. Please try again." });
}

// =====================================================================
// Staff (CLINOVA Command)
// =====================================================================
const staff = [requireStaff, requireFirestore];

airgentAppRouter.post("/airgent-deployments", ...staff, async (req, res) => {
  const hospitalId = hospitalScope(req, res);
  if (!hospitalId) return;
  try {
    const { deployment, token } = await createDeployment(hospitalId);
    res.status(201).json({ deploymentId: deployment.deploymentId, token, path: `/app/deploy/${token}`, expiresAt: deployment.tokenExpiresAt });
  } catch (err) {
    fail(res, err);
  }
});

airgentAppRouter.get("/airgent-deployments", ...staff, async (req, res) => {
  const hospitalId = hospitalScope(req, res);
  if (!hospitalId) return;
  try {
    const [all, hospital] = await Promise.all([listDeployments(hospitalId), getHospital(hospitalId)]);
    res.json({ departments: hospital?.departments ?? [], deployments: all.filter((d) => d.status !== "DRAFT" || d.path.length === 0).slice(0, 20).map((d) => ({ ...publicDeployment(d), path: undefined, pointCount: d.path.length })) });
  } catch (err) {
    fail(res, err);
  }
});

const DemoPath = z.object({ destinationName: z.string().min(2).max(60), turn: z.enum(["right", "left"]).default("right") });
airgentAppRouter.post("/airgent-deployments/demo-path", ...staff, async (req, res) => {
  const hospitalId = hospitalScope(req, res);
  if (!hospitalId) return;
  try {
    const body = DemoPath.parse(req.body);
    const d = await createDemoPath(hospitalId, body.destinationName, body.turn);
    res.status(201).json({ deployment: { ...publicDeployment(d), path: undefined, pointCount: d.path.length } });
  } catch (err) {
    fail(res, err);
  }
});

// =====================================================================
// Operator PWA — authenticated by the deployment link token
// =====================================================================
const operatorLimiter = rateLimit({ windowMs: 60_000, max: 60 });

async function operatorDeployment(req: Request, res: Response) {
  try {
    return await deploymentFromToken(req.header("x-deploy-token") || "");
  } catch (err) {
    fail(res, err);
    return null;
  }
}

airgentAppRouter.get("/deploy-session", operatorLimiter, requireFirestore, async (req, res) => {
  const d = await operatorDeployment(req, res);
  if (!d) return;
  const hospital = await getHospital(d.hospitalId);
  res.json({ deployment: publicDeployment(d), hospital: { hospitalId: d.hospitalId, name: hospital?.name ?? d.hospitalId, departments: hospital?.departments ?? [] }, agents: AGENTS, radiusM: AGENT_RADIUS_M });
});

const Details = z.object({ destinationName: z.string().min(2).max(60).nullable().optional(), gps: Gps.nullable().optional() });
airgentAppRouter.post("/deploy-session/details", operatorLimiter, requireFirestore, async (req, res) => {
  try {
    const body = Details.parse(req.body);
    const d = await operatorDeployment(req, res);
    if (!d) return;
    await setDeploymentDetails(d, body);
    res.json({ ok: true });
  } catch (err) {
    fail(res, err);
  }
});

const SavePath = z.object({
  path: z.array(Point).min(2).max(5000),
  agents: z.array(z.object({ agent: Agent, pointIndex: z.number().int().min(0) })).length(5),
  destinationName: z.string().min(2).max(60).nullable(),
  gps: Gps.nullable(),
  trackingMode: z.enum(["ar", "compass"]).optional(),
});
airgentAppRouter.post("/deploy-session/deploy", operatorLimiter, requireFirestore, async (req, res) => {
  try {
    const body = SavePath.parse(req.body);
    const d = await operatorDeployment(req, res);
    if (!d) return;
    const saved = await deployPath(d, body);
    res.json({ deployment: { ...publicDeployment(saved), path: undefined, pointCount: saved.path.length } });
  } catch (err) {
    fail(res, err);
  }
});

/** Raw image upload (mounted before express.json in index.ts). */
export async function uploadAgentPhoto(req: Request, res: Response): Promise<void> {
  try {
    const agent = Agent.parse(req.params.agent);
    const d = await deploymentFromToken(req.header("x-deploy-token") || "");
    const type = (req.header("content-type") || "").split(";")[0];
    if (!["image/jpeg", "image/webp", "image/png"].includes(type)) throw new JourneyError(415, "unsupported_media_type", "Upload a JPEG, PNG or WebP photo.");
    const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    // Check the bytes really are the declared image type.
    const sig = bytes.subarray(0, 12);
    const ok = (type === "image/jpeg" && sig[0] === 0xff && sig[1] === 0xd8) || (type === "image/png" && sig[0] === 0x89 && sig[1] === 0x50) || (type === "image/webp" && sig.subarray(8, 12).toString() === "WEBP");
    if (!ok) throw new JourneyError(415, "unsupported_media_type", "That file isn't a valid image.");
    await savePhoto(d, agent, bytes, type);
    res.status(201).json({ ok: true, agent });
  } catch (err) {
    fail(res, err);
  }
}

// =====================================================================
// Patient PWA (public, per hospital) — rate limited; no patient data
// without the last-4 + booking step.
// =====================================================================
const visitLimiter = rateLimit({ windowMs: 60_000, max: 60 });
const checkInLimiter = rateLimit({ windowMs: 60_000, max: 10 });

function visitHospital(req: Request, res: Response): string | null {
  const h = String(req.params.hospitalId);
  if (!isKnownHospital(h)) {
    res.status(404).json({ error: "unknown_hospital", message: "This hospital isn't available." });
    return null;
  }
  return h;
}

airgentAppRouter.get("/visit/:hospitalId", visitLimiter, requireFirestore, async (req, res) => {
  const h = visitHospital(req, res);
  if (!h) return;
  try {
    res.json(await hospitalSummary(h));
  } catch (err) {
    fail(res, err);
  }
});

airgentAppRouter.get("/visit/:hospitalId/photos/:deploymentId/:agent", visitLimiter, requireFirestore, async (req, res) => {
  const h = visitHospital(req, res);
  if (!h) return;
  try {
    const agent = Agent.parse(req.params.agent);
    const deployment = (await listDeployments(h)).find((d) => d.deploymentId === req.params.deploymentId && d.status !== "DRAFT");
    const photo = deployment ? await getPhoto(deployment.deploymentId, agent) : null;
    if (!photo) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.setHeader("Content-Type", photo.contentType);
    res.setHeader("Cache-Control", "private, max-age=300");
    res.send(photo.bytes);
  } catch (err) {
    fail(res, err);
  }
});

const Last4 = z.object({ last4: z.string().regex(/^\d{4}$/, "enter exactly 4 digits") });
airgentAppRouter.post("/visit/:hospitalId/check-in/lookup", checkInLimiter, requireFirestore, async (req, res) => {
  const h = visitHospital(req, res);
  if (!h) return;
  try {
    const { last4 } = Last4.parse(req.body);
    res.json({ bookings: await lookupBookings(h, last4) });
  } catch (err) {
    fail(res, err);
  }
});

const Confirm = Last4.extend({ appointmentId: z.string().min(8).max(80) });
airgentAppRouter.post("/visit/:hospitalId/check-in/confirm", checkInLimiter, requireFirestore, async (req, res) => {
  const h = visitHospital(req, res);
  if (!h) return;
  try {
    const { last4, appointmentId } = Confirm.parse(req.body);
    res.json(await confirmCheckIn(h, last4, appointmentId));
  } catch (err) {
    fail(res, err);
  }
});

/** Resume a visit (e.g. after reloading the PWA) with the visit token. */
airgentAppRouter.get("/visit-session", visitLimiter, requireFirestore, async (req, res) => {
  try {
    const j = await journeyFromToken(req.header("x-journey-token") || "");
    const appt = await findActiveAppointmentForPatient(j.hospitalId, j.patientId);
    const deployment = await deploymentForBooking(j.hospitalId, appt?.departmentId ?? null);
    res.json({ journey: publicJourney(j), booking: appt ? { reference: appt.appointmentId.slice(0, 8).toUpperCase(), department: appt.departmentId, date: appt.appointmentDate, time: appt.appointmentTime } : null, deployment: deployment ? publicDeployment(deployment) : null });
  } catch (err) {
    fail(res, err);
  }
});

const Reached = z.object({ agent: Agent, distanceM: z.number().min(0).max(AGENT_RADIUS_M + 1) });
airgentAppRouter.post("/visit-session/agent-reached", visitLimiter, requireFirestore, async (req, res) => {
  try {
    const body = Reached.parse(req.body);
    const j = await journeyFromToken(req.header("x-journey-token") || "");
    if (j.arrival?.status !== "CONFIRMED") throw new JourneyError(409, "not_checked_in", "Please check in with ARRIVA first.");
    const r = await agentReached(j, body.agent as AirGent, body.distanceM);
    res.json({ journey: publicJourney(r.journey), message: r.message, duplicate: r.duplicate });
  } catch (err) {
    fail(res, err);
  }
});

const Interaction = z.object({ agent: Agent, question: z.string().trim().min(1).max(160), answer: z.string().trim().min(1).max(120) });
airgentAppRouter.post("/visit-session/agent-interaction", visitLimiter, requireFirestore, async (req, res) => {
  try {
    const body = Interaction.parse(req.body);
    const j = await journeyFromToken(req.header("x-journey-token") || "");
    if (j.arrival?.status !== "CONFIRMED") throw new JourneyError(409, "not_checked_in", "Please check in with ARRIVA first.");
    await agentInteraction(j, body.agent as AirGent, body.question, body.answer);
    res.json({ ok: true });
  } catch (err) {
    fail(res, err);
  }
});
