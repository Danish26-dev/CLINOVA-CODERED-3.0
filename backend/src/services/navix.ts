// =====================================================================
// On-site patient journey: ARRIVA -> NAVIX -> CONSULTA -> SERVIX -> CONTINUA
//
// The core backend owns the journey and decides when to ask the spatial
// service (NAVIX engine) for a route. Rules:
//   - A geofence signal only marks the patient NEAR_HOSPITAL. Arrival is
//     CONFIRMED only by scanning a QR anchor at an ARRIVA point (resolved by
//     the spatial service) or by a staff check-in.
//   - Destinations come from the hospital's PUBLISHED spatial map. The
//     spatial service never returns restricted destinations, and a
//     RESTRICTED / NO_ROUTE answer is never shown as a route: it raises a
//     staff escalation instead.
//   - Wheelchair-accessible routing is passed through; the spatial engine
//     excludes stairs and inaccessible edges.
//   - Reaching a destination is confirmed by scanning that destination's
//     QR anchor or by staff, not inferred.
// =====================================================================
import { createHash, randomBytes } from "node:crypto";
import type { AirGent, JourneyStage, NavigationState, PatientJourney } from "../types/domain.js";
import { calculateRoute, listPublishedDestinations, locateAnchor, SpatialError, type SpatialDestination } from "./spatialClient.js";
import { createEscalation, findActiveAppointmentForPatient, getJourney, getJourneyById, patchJourneyOnSite, upsertJourney, writeAuditLog } from "./domainStore.js";
import { broadcast } from "./realtime.js";

export class JourneyError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
  }
}

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Which on-site step a destination serves, and which agent receives the patient there. */
const PURPOSE: Record<NavigationState["purpose"], { agent: AirGent; stage: JourneyStage }> = {
  CONSULTATION: { agent: "CONSULTA", stage: "consultation" },
  DIAGNOSTICS: { agent: "SERVIX", stage: "diagnostics" },
  CHECKOUT: { agent: "CONTINUA", stage: "billing" },
};

function emit(j: PatientJourney, extra: Record<string, unknown> = {}): void {
  broadcast("clinova:journey:updated", j.journeyId, j.hospitalId, {
    patientId: j.patientId,
    journeyId: j.journeyId,
    currentStage: j.currentStage,
    activeAgent: j.activeAgent ?? null,
    arrival: j.arrival ?? null,
    navigation: j.navigation ?? null,
    ...extra,
  });
}

/** Public view of a journey: no token hash. */
export function publicJourney(j: PatientJourney) {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { navigationTokenHash, ...rest } = j;
  return rest;
}

// ---------------------------------------------------------------------
// Patient navigation link (token-based, like the spatial mapping links)
// ---------------------------------------------------------------------
export async function issueNavigationLink(hospitalId: string, patientId: string): Promise<{ token: string; expiresAt: string }> {
  const journey = await getJourney(hospitalId, patientId);
  if (!journey) throw new JourneyError(404, "journey_not_found", "This patient has no journey yet.");
  const secret = randomBytes(32).toString("base64url");
  const token = `${Buffer.from(journey.journeyId).toString("base64url")}.${secret}`;
  const expiresAt = new Date(Date.now() + TOKEN_TTL_MS).toISOString();
  await patchJourneyOnSite(hospitalId, patientId, { navigationTokenHash: sha256(token), navigationTokenExpiresAt: expiresAt });
  await writeAuditLog({ hospitalId, actor: "command-staff", action: "navigation-link-issued", entityType: "journey", entityId: journey.journeyId, metadata: { expiresAt } });
  return { token, expiresAt };
}

/** Same error for unknown journey and wrong secret, so ids can't be probed. */
export async function journeyFromToken(token: string): Promise<PatientJourney> {
  const dot = token.indexOf(".");
  if (dot < 1 || token.length > 300) throw new JourneyError(401, "invalid_link", "This navigation link is not valid.");
  let journeyId: string;
  try {
    journeyId = Buffer.from(token.slice(0, dot), "base64url").toString("utf8");
  } catch {
    throw new JourneyError(401, "invalid_link", "This navigation link is not valid.");
  }
  const j = await getJourneyById(journeyId);
  if (!j || !j.navigationTokenHash || j.navigationTokenHash !== sha256(token)) throw new JourneyError(401, "invalid_link", "This navigation link is not valid.");
  if (!j.navigationTokenExpiresAt || Date.parse(j.navigationTokenExpiresAt) <= Date.now()) throw new JourneyError(410, "link_expired", "This navigation link has expired. Ask reception for a new one.");
  return j;
}

// ---------------------------------------------------------------------
// ARRIVA
// ---------------------------------------------------------------------
export async function recordGeofence(j: PatientJourney, source: "DEVICE_GEOLOCATION" | "DEMO_SIMULATION"): Promise<PatientJourney> {
  if (j.arrival?.status === "CONFIRMED") return j; // never downgrade a confirmed arrival
  const next = await patchJourneyOnSite(
    j.hospitalId,
    j.patientId,
    { activeAgent: "ARRIVA", arrival: { status: "NEAR_HOSPITAL", geofenceSource: source, geofenceAt: new Date().toISOString(), confirmedBy: null, confirmedAt: null, confirmedNodeId: null } },
    { agent: "ARRIVA", action: "geofence-entry", detail: source === "DEMO_SIMULATION" ? "Simulated geofence entry (demo). Not treated as arrival." : "Device reported entering the hospital geofence. Not treated as arrival." }
  );
  await writeAuditLog({ hospitalId: j.hospitalId, actor: "arriva", action: "geofence-entry", entityType: "journey", entityId: j.journeyId, metadata: { source } });
  emit(next);
  return next;
}

/** Confirms arrival by QR anchor (must be an ARRIVA point of this hospital)
 *  or staff check-in, then hands over to NAVIX for the consultation route. */
export async function confirmArrival(j: PatientJourney, by: { method: "QR_ANCHOR"; qrPayload: string } | { method: "STAFF_CHECKIN"; nodeId?: string }): Promise<PatientJourney> {
  let nodeId: string | null = null;
  if (by.method === "QR_ANCHOR") {
    const destinations = await listPublishedDestinations(j.hospitalId);
    const anchor = await resolveAnchorForHospital(j.hospitalId, by.qrPayload, destinations);
    const point = destinations.find((d) => d.nodeId === anchor.nodeId);
    if (!point || !point.airgents.includes("ARRIVA")) {
      throw new JourneyError(422, "not_an_arrival_point", `This QR code is at ${anchor.label}, which is not a hospital arrival point. Scan the code at the entrance or reception.`);
    }
    nodeId = point.nodeId;
  } else {
    nodeId = by.nodeId ?? null;
  }
  const arrived = await patchJourneyOnSite(
    j.hospitalId,
    j.patientId,
    {
      currentStage: "arrival",
      activeAgent: "NAVIX",
      lastConfirmedNodeId: nodeId,
      arrival: { ...(j.arrival ?? { status: "NOT_ARRIVED" }), status: "CONFIRMED", confirmedBy: by.method, confirmedAt: new Date().toISOString(), confirmedNodeId: nodeId },
    },
    { agent: "ARRIVA", action: "arrival-confirmed", detail: by.method === "QR_ANCHOR" ? "Patient scanned the arrival QR anchor." : "Staff checked the patient in." }
  );
  await writeAuditLog({ hospitalId: j.hospitalId, actor: "arriva", action: "arrival-confirmed", entityType: "journey", entityId: j.journeyId, metadata: { method: by.method } });
  emit(arrived);
  return routeForPurpose(arrived, "CONSULTATION");
}

/** Locates a scanned marker on this hospital's published map. Returns the
 *  waypoint id and a display label for it. */
async function resolveAnchorForHospital(hospitalId: string, qrPayload: string, destinations?: SpatialDestination[]): Promise<{ nodeId: string; label: string }> {
  const all = destinations ?? (await listPublishedDestinations(hospitalId));
  const arrivalPoints = all.filter((d) => d.airgents.includes("ARRIVA"));
  if (arrivalPoints.length === 0) throw new JourneyError(503, "not_published", "The hospital map has no arrival point yet. Please ask reception.");
  const located = await locateAnchor(hospitalId, qrPayload, arrivalPoints).catch((err: unknown) => {
    // 404 = unknown code or another hospital's code (indistinguishable by design).
    if (err instanceof SpatialError && (err.status === 404 || err.status === 400)) throw new JourneyError(404, "anchor_not_found", "This QR code isn't recognised for this hospital.");
    throw err;
  });
  if (located.status !== "FOUND") {
    if (located.status === "NOT_FOUND") throw new JourneyError(410, "anchor_unavailable", "This QR marker is no longer in use. Please scan another marker or ask staff.");
    if (located.status === "RESTRICTED") throw new JourneyError(403, "anchor_restricted", "This marker is in a staff-only area.");
    throw new JourneyError(422, "anchor_unverified", "We couldn't confirm where this marker is. Please ask staff.");
  }
  const label = all.find((d) => d.nodeId === located.nodeId)?.name ?? "this location";
  return { nodeId: located.nodeId, label };
}

// ---------------------------------------------------------------------
// NAVIX
// ---------------------------------------------------------------------
function matchDestination(destinations: SpatialDestination[], wanted: string, agent: AirGent): SpatialDestination | null {
  const n = wanted.trim().toLowerCase();
  const candidates = destinations.filter((d) => d.airgents.includes(agent));
  return (
    candidates.find((d) => d.name.toLowerCase() === n) ??
    candidates.find((d) => d.aliases.some((a) => a.toLowerCase() === n)) ??
    candidates.find((d) => d.name.toLowerCase().includes(n) || n.includes(d.name.toLowerCase())) ??
    null
  );
}

async function destinationNameFor(j: PatientJourney, purpose: NavigationState["purpose"], requested?: string): Promise<string> {
  if (requested) return requested;
  if (purpose === "CONSULTATION") {
    const appt = await findActiveAppointmentForPatient(j.hospitalId, j.patientId);
    if (!appt) throw new JourneyError(409, "no_appointment", "The patient has no active appointment to navigate to.");
    return appt.departmentId;
  }
  if (purpose === "DIAGNOSTICS") return "Diagnostics";
  return "Billing";
}

/** Calculates (or recalculates) the route for the next step and stores it on the journey. */
export async function routeForPurpose(
  j: PatientJourney,
  purpose: NavigationState["purpose"],
  opts: { destinationName?: string; blockedNodeIds?: string[]; blockedEdgeIds?: string[] } = {}
): Promise<PatientJourney> {
  const { agent } = PURPOSE[purpose];
  const wheelchairAccessible = !!j.accessibility?.wheelchairAccessible;
  const avoidStairs = !!j.accessibility?.avoidStairs;
  const wanted = await destinationNameFor(j, purpose, opts.destinationName);
  const base: Omit<NavigationState, "status" | "routeStatus"> = {
    purpose,
    forAgent: agent,
    buildingId: null,
    destinationId: null,
    destinationNodeId: null,
    destinationName: wanted,
    sourceNodeId: j.lastConfirmedNodeId ?? null,
    directions: [],
    floorTransitions: [],
    wheelchairAccessible,
    calculatedAt: new Date().toISOString(),
  };

  const destinations = await listPublishedDestinations(j.hospitalId);
  const dest = matchDestination(destinations, wanted, agent);
  if (!dest) {
    return failNavigation(j, { ...base, status: "UNAVAILABLE", routeStatus: destinations.length ? "DESTINATION_NOT_MAPPED" : "NOT_PUBLISHED", reason: destinations.length ? `"${wanted}" is not on the hospital's published map.` : "The hospital has no published map yet." }, "medium");
  }
  const source = j.lastConfirmedNodeId
    ? { sourceNodeId: j.lastConfirmedNodeId }
    : { sourceDestinationId: destinations.find((d) => d.buildingId === dest.buildingId && d.airgents.includes("ARRIVA"))?.id };
  if (!source.sourceNodeId && !source.sourceDestinationId) {
    return failNavigation(j, { ...base, status: "UNAVAILABLE", routeStatus: "NO_START_POINT", reason: "No arrival point is mapped in this building." }, "medium");
  }

  const route = await calculateRoute({
    hospitalId: j.hospitalId,
    buildingId: dest.buildingId,
    ...source,
    destinationId: dest.id,
    journeyRef: j.journeyId,
    wheelchairAccessible,
    avoidStairs,
    blockedNodeIds: opts.blockedNodeIds,
    blockedEdgeIds: opts.blockedEdgeIds,
  });

  const nav: NavigationState = {
    ...base,
    buildingId: dest.buildingId,
    destinationId: dest.id,
    destinationNodeId: dest.nodeId,
    destinationName: dest.name,
    sourceNodeId: route.nodes?.[0]?.id ?? base.sourceNodeId,
    status: route.status === "AVAILABLE" ? "ROUTED" : "UNAVAILABLE",
    routeStatus: route.status,
    reason: route.reason ?? null,
    routeId: route.routeId ?? null,
    mapVersion: route.mapVersion ?? null,
    directions: (route.directions ?? []).map((d) => ({ step: d.step, kind: d.kind, text: d.text, distanceM: d.distanceM })),
    floorTransitions: route.floorTransitions ?? [],
    knownWalkingDistanceMetres: route.knownWalkingDistanceMetres ?? null,
    distanceMetres: route.distanceMetres ?? null,
    estimatedWalkingSeconds: route.estimatedWalkingSeconds ?? null,
    estimateComplete: route.estimateComplete ?? (route.distanceMetres != null),
  };
  // Never present anything but AVAILABLE as a route. RESTRICTED, NO_ROUTE,
  // NOT_PUBLISHED, NOT_FOUND, AMBIGUOUS and BUILDING_REQUIRED all go to staff.
  if (route.status !== "AVAILABLE") return failNavigation(j, nav, route.status === "RESTRICTED" ? "high" : "medium");

  const next = await patchJourneyOnSite(
    j.hospitalId,
    j.patientId,
    { activeAgent: "NAVIX", navigation: nav },
    { agent: "NAVIX", action: "route-calculated", detail: `${dest.name} (${nav.directions.length} steps${wheelchairAccessible ? ", wheelchair accessible" : ""})` }
  );
  await writeAuditLog({ hospitalId: j.hospitalId, actor: "navix", action: "route-calculated", entityType: "journey", entityId: j.journeyId, metadata: { destinationId: dest.id, mapVersion: nav.mapVersion, routeId: nav.routeId, wheelchairAccessible } });
  broadcast("clinova:navix:route", j.journeyId, j.hospitalId, { patientId: j.patientId, destinationName: dest.name, routeStatus: nav.routeStatus, steps: nav.directions.length, wheelchairAccessible });
  emit(next);
  return next;
}

async function failNavigation(j: PatientJourney, nav: NavigationState, urgency: "medium" | "high"): Promise<PatientJourney> {
  const next = await patchJourneyOnSite(j.hospitalId, j.patientId, { navigation: nav }, { agent: "NAVIX", action: "route-unavailable", detail: `${nav.routeStatus}: ${nav.reason ?? ""}` });
  const escalation = await createEscalation({
    hospitalId: j.hospitalId,
    callId: null,
    patientId: j.patientId,
    reason: `navix:${nav.routeStatus.toLowerCase()}`,
    urgency,
    summary: `NAVIX could not provide a patient route to ${nav.destinationName}: ${nav.reason ?? nav.routeStatus}. Please guide the patient in person.`,
  });
  broadcast("clinova:escalation:created", j.journeyId, j.hospitalId, { escalationId: escalation.escalationId, urgency, reason: escalation.reason, summary: escalation.summary });
  await writeAuditLog({ hospitalId: j.hospitalId, actor: "navix", action: "route-unavailable", entityType: "journey", entityId: j.journeyId, metadata: { routeStatus: nav.routeStatus, escalationId: escalation.escalationId } });
  emit(next);
  return next;
}

export async function setAccessibility(j: PatientJourney, prefs: { wheelchairAccessible: boolean; avoidStairs: boolean }): Promise<PatientJourney> {
  const updated = await patchJourneyOnSite(j.hospitalId, j.patientId, { accessibility: prefs });
  // Recalculate an active route so the change takes effect immediately.
  if (updated.navigation && updated.navigation.status !== "COMPLETED") return routeForPurpose(updated, updated.navigation.purpose, { destinationName: updated.navigation.destinationName });
  emit(updated);
  return updated;
}

/** Destination reached: confirmed by scanning that destination's QR anchor, or by staff. */
export async function confirmDestinationReached(j: PatientJourney, by: { method: "QR_ANCHOR"; qrPayload: string } | { method: "STAFF" }): Promise<PatientJourney> {
  const nav = j.navigation;
  if (!nav || nav.status !== "ROUTED") throw new JourneyError(409, "no_active_route", "There is no active route to complete.");
  if (by.method === "QR_ANCHOR") {
    const anchor = await resolveAnchorForHospital(j.hospitalId, by.qrPayload);
    if (anchor.nodeId !== nav.destinationNodeId) {
      // Wrong place: re-route from where the patient actually is.
      const moved = await patchJourneyOnSite(j.hospitalId, j.patientId, { lastConfirmedNodeId: anchor.nodeId }, { agent: "NAVIX", action: "off-route-scan", detail: `Scanned ${anchor.label}; destination is ${nav.destinationName}.` });
      const rerouted = await routeForPurpose(moved, nav.purpose, { destinationName: nav.destinationName });
      throw Object.assign(new JourneyError(409, "wrong_destination", `You're at ${anchor.label}. Your destination is ${nav.destinationName}. Your route has been updated from here.`), { journey: rerouted });
    }
  }
  const { agent, stage } = PURPOSE[nav.purpose];
  const next = await patchJourneyOnSite(
    j.hospitalId,
    j.patientId,
    {
      currentStage: stage,
      activeAgent: agent,
      lastConfirmedNodeId: nav.destinationNodeId,
      navigation: { ...nav, status: "COMPLETED", completedAt: new Date().toISOString(), completedBy: by.method === "QR_ANCHOR" ? "QR_ANCHOR" : "STAFF" },
    },
    { agent, action: "patient-received", detail: `Patient reached ${nav.destinationName} (${by.method === "QR_ANCHOR" ? "QR scan" : "staff confirmed"}). ${agent} takes over.` }
  );
  await writeAuditLog({ hospitalId: j.hospitalId, actor: agent.toLowerCase(), action: "destination-reached", entityType: "journey", entityId: j.journeyId, metadata: { destinationId: nav.destinationId, method: by.method } });
  emit(next);
  return next;
}

/** Staff hand-off after a step is done: CONSULTA -> SERVIX (diagnostics) or
 *  -> CONTINUA (billing / pharmacy), CONTINUA -> follow-up / complete. */
export async function handOff(j: PatientJourney, to: "SERVIX" | "CONTINUA" | "COMPLETE", destinationName?: string): Promise<PatientJourney> {
  if (j.arrival?.status !== "CONFIRMED") throw new JourneyError(409, "not_arrived", "The patient's arrival hasn't been confirmed yet.");
  if (j.navigation?.status === "ROUTED") throw new JourneyError(409, "navigation_in_progress", "The patient is still on the way to their current destination.");
  if (to === "COMPLETE") {
    const done = await patchJourneyOnSite(j.hospitalId, j.patientId, { currentStage: "follow-up", activeAgent: "CONTINUA", navigation: null, journeyStatus: "active" }, { agent: "CONTINUA", action: "visit-complete", detail: "On-site visit complete. Follow-up stays with CONTINUA." });
    emit(done);
    return done;
  }
  const purpose = to === "SERVIX" ? "DIAGNOSTICS" : "CHECKOUT";
  return routeForPurpose(j, purpose, { destinationName });
}

/** Ensures a journey exists for a patient (e.g. walk-in created by staff). */
export async function ensureJourney(hospitalId: string, patientId: string): Promise<PatientJourney> {
  return (await getJourney(hospitalId, patientId)) ?? upsertJourney(hospitalId, patientId, { currentStage: "appointment" });
}
