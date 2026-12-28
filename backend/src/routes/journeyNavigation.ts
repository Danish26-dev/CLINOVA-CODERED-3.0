import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { requireStaff, requireFirestore, hospitalScope } from "./calls.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { getJourney, getPatient, listJourneys, findActiveAppointmentForPatient } from "../services/domainStore.js";
import {
  JourneyError,
  confirmArrival,
  confirmDestinationReached,
  handOff,
  issueNavigationLink,
  journeyFromToken,
  publicJourney,
  recordGeofence,
  routeForPurpose,
  setAccessibility,
} from "../services/navix.js";
import { SpatialError, isSpatialConfigured, spatialHealth } from "../services/spatialClient.js";
import type { PatientJourney } from "../types/domain.js";

export const journeyNavigationRouter = Router();

function fail(res: Response, err: unknown): void {
  if (err instanceof z.ZodError) {
    res.status(400).json({ error: "invalid_body", issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    return;
  }
  if (err instanceof JourneyError) {
    const journey = (err as JourneyError & { journey?: PatientJourney }).journey;
    res.status(err.status).json({ error: err.code, message: err.message, ...(journey ? { journey: publicJourney(journey) } : {}) });
    return;
  }
  if (err instanceof SpatialError) {
    // Never echo spatial internals beyond the code/message the service returned.
    res.status(err.status >= 500 || err.status === 401 || err.status === 403 ? 503 : err.status).json({ error: err.code, message: err.status === 401 || err.status === 403 ? "Navigation is temporarily unavailable." : err.message });
    if (err.status === 401 || err.status === 403) console.error(`[navix] spatial service rejected the NAVIX key (${err.status}). Check SPATIAL_SERVICE_KEY.`);
    return;
  }
  console.error("[navix] unexpected error:", err instanceof Error ? err.message : err);
  res.status(500).json({ error: "internal_error" });
}

const QrBody = z.object({ qrPayload: z.string().min(8).max(200).regex(/^clinova:\/\/anchor\/[A-Za-z0-9_-]+$/, "not a CLINOVA anchor QR code") });
const AccessBody = z.object({ wheelchairAccessible: z.boolean(), avoidStairs: z.boolean().default(false) });

// =====================================================================
// Staff (CLINOVA Command) — behind the dashboard gate + hospital scope
// =====================================================================
const staff = [requireStaff, requireFirestore];

journeyNavigationRouter.get("/navix/status", ...staff, async (_req, res) => {
  res.json({ configured: isSpatialConfigured(), spatialService: await spatialHealth() });
});

journeyNavigationRouter.get("/journeys", ...staff, async (req, res) => {
  const hospitalId = hospitalScope(req, res);
  if (!hospitalId) return;
  try {
    const journeys = await listJourneys(hospitalId, Number(req.query.limit) || 50);
    const rows = await Promise.all(
      journeys.map(async (j) => {
        const [patient, appointment] = await Promise.all([getPatient(hospitalId, j.patientId), findActiveAppointmentForPatient(hospitalId, j.patientId)]);
        return { ...publicJourney(j), patientName: patient?.name ?? null, appointment: appointment ? { departmentId: appointment.departmentId, date: appointment.appointmentDate, time: appointment.appointmentTime, status: appointment.status } : null };
      })
    );
    res.json({ journeys: rows, count: rows.length });
  } catch (err) {
    fail(res, err);
  }
});

async function staffJourney(req: Request, res: Response): Promise<PatientJourney | null> {
  const hospitalId = hospitalScope(req, res);
  if (!hospitalId) return null;
  const j = await getJourney(hospitalId, String(req.params.patientId));
  if (!j) {
    res.status(404).json({ error: "journey_not_found" });
    return null;
  }
  return j;
}

journeyNavigationRouter.post("/journeys/:patientId/navigation-link", ...staff, async (req, res) => {
  try {
    const j = await staffJourney(req, res);
    if (!j) return;
    const link = await issueNavigationLink(j.hospitalId, j.patientId);
    res.status(201).json({ ...link, path: `/patient/navigate/${link.token}` });
  } catch (err) {
    fail(res, err);
  }
});

journeyNavigationRouter.post("/journeys/:patientId/check-in", ...staff, async (req, res) => {
  try {
    const j = await staffJourney(req, res);
    if (!j) return;
    res.json({ journey: publicJourney(await confirmArrival(j, { method: "STAFF_CHECKIN" })) });
  } catch (err) {
    fail(res, err);
  }
});

journeyNavigationRouter.post("/journeys/:patientId/destination-reached", ...staff, async (req, res) => {
  try {
    const j = await staffJourney(req, res);
    if (!j) return;
    res.json({ journey: publicJourney(await confirmDestinationReached(j, { method: "STAFF" })) });
  } catch (err) {
    fail(res, err);
  }
});

const HandOffBody = z.object({ to: z.enum(["SERVIX", "CONTINUA", "COMPLETE"]), destinationName: z.string().min(2).max(60).optional() });
journeyNavigationRouter.post("/journeys/:patientId/handoff", ...staff, async (req, res) => {
  try {
    const body = HandOffBody.parse(req.body);
    const j = await staffJourney(req, res);
    if (!j) return;
    res.json({ journey: publicJourney(await handOff(j, body.to, body.destinationName)) });
  } catch (err) {
    fail(res, err);
  }
});

const RerouteBody = z.object({ blockedNodeIds: z.array(z.string().min(1).max(120)).max(50).default([]), blockedEdgeIds: z.array(z.string().min(1).max(120)).max(50).default([]) });
journeyNavigationRouter.post("/journeys/:patientId/reroute", ...staff, async (req, res) => {
  try {
    const body = RerouteBody.parse(req.body ?? {});
    const j = await staffJourney(req, res);
    if (!j) return;
    if (!j.navigation) {
      res.status(409).json({ error: "no_active_route" });
      return;
    }
    res.json({ journey: publicJourney(await routeForPurpose(j, j.navigation.purpose, { destinationName: j.navigation.destinationName, ...body })) });
  } catch (err) {
    fail(res, err);
  }
});

// =====================================================================
// Patient (phone) — authenticated by the navigation link token
// =====================================================================
const patientLimiter = rateLimit({ windowMs: 60_000, max: 30 });

async function patientJourney(req: Request, res: Response): Promise<PatientJourney | null> {
  const token = req.header("x-journey-token") || "";
  try {
    return await journeyFromToken(token);
  } catch (err) {
    fail(res, err);
    return null;
  }
}

journeyNavigationRouter.get("/patient-journey", patientLimiter, requireFirestore, async (req, res) => {
  const j = await patientJourney(req, res);
  if (!j) return;
  const [patient, appointment] = await Promise.all([getPatient(j.hospitalId, j.patientId), findActiveAppointmentForPatient(j.hospitalId, j.patientId)]);
  res.json({
    journey: publicJourney(j),
    patientFirstName: patient?.name?.split(" ")[0] ?? null,
    appointment: appointment ? { departmentId: appointment.departmentId, date: appointment.appointmentDate, time: appointment.appointmentTime } : null,
  });
});

const GeofenceBody = z.object({ source: z.enum(["DEVICE_GEOLOCATION", "DEMO_SIMULATION"]) });
journeyNavigationRouter.post("/patient-journey/geofence", patientLimiter, requireFirestore, async (req, res) => {
  try {
    const body = GeofenceBody.parse(req.body);
    const j = await patientJourney(req, res);
    if (!j) return;
    res.json({ journey: publicJourney(await recordGeofence(j, body.source)) });
  } catch (err) {
    fail(res, err);
  }
});

journeyNavigationRouter.post("/patient-journey/arrive", patientLimiter, requireFirestore, async (req, res) => {
  try {
    const body = QrBody.parse(req.body);
    const j = await patientJourney(req, res);
    if (!j) return;
    res.json({ journey: publicJourney(await confirmArrival(j, { method: "QR_ANCHOR", qrPayload: body.qrPayload })) });
  } catch (err) {
    fail(res, err);
  }
});

journeyNavigationRouter.post("/patient-journey/accessibility", patientLimiter, requireFirestore, async (req, res) => {
  try {
    const body = AccessBody.parse(req.body);
    const j = await patientJourney(req, res);
    if (!j) return;
    res.json({ journey: publicJourney(await setAccessibility(j, body)) });
  } catch (err) {
    fail(res, err);
  }
});

journeyNavigationRouter.post("/patient-journey/reached", patientLimiter, requireFirestore, async (req, res) => {
  try {
    const body = QrBody.parse(req.body);
    const j = await patientJourney(req, res);
    if (!j) return;
    res.json({ journey: publicJourney(await confirmDestinationReached(j, { method: "QR_ANCHOR", qrPayload: body.qrPayload })) });
  } catch (err) {
    fail(res, err);
  }
});
