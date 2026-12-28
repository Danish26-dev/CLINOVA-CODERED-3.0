// =====================================================================
// Client for the CLINOVA Spatial Service (separate Cloud Run service,
// contract: docs/SPATIAL_API_CONTRACT.md). Server-to-server only.
//
// SPATIAL_SERVICE_KEY is the NAVIX "service" role key, injected from
// Secret Manager (clinova-navix-service-key). It is never sent to the
// browser, logged, or included in an error message. The hospital scope of
// every call is decided by the key on the spatial side as well as here.
// =====================================================================

const TIMEOUT_MS = 6000;

// Contract v1.1 (docs/SPATIAL_API_CONTRACT.md §8).
export type RouteStatus = "AVAILABLE" | "NO_ROUTE" | "RESTRICTED" | "NOT_PUBLISHED" | "AMBIGUOUS" | "NOT_FOUND" | "BUILDING_REQUIRED";

export interface SpatialDestination {
  id: string;
  nodeId: string;
  name: string;
  aliases: string[];
  airgents: string[];
  buildingId: string;
  floorId?: string;
  floorName?: string;
}

export interface RouteDirection {
  step: number;
  kind: string;
  text: string;
  nodeId?: string;
  floorId?: string;
  distanceM: number | null;
}

export interface RouteResult {
  status: RouteStatus;
  reason?: string;
  needsStaff?: boolean;
  /** Start / destination waypoint ids (v1.1). */
  start?: string;
  destination?: string;
  /** True only when every segment is wheelchair accessible and there are no stairs. */
  accessible?: boolean;
  /** False when any segment was never measured: don't promise a total time or distance. */
  estimateComplete?: boolean;
  candidates?: Array<{ destinationId: string; name: string; floorName: string | null }>;
  routeId?: string;
  mapId?: string;
  mapVersion?: number;
  buildingId?: string;
  nodes?: Array<{ id: string; label: string; type: string; floorId: string; floorName: string | null; position: { x: number; y: number } | null }>;
  edges?: Array<{ id: string; from: string; to: string; traversal: string; distanceM: number | null; accessible: boolean }>;
  directions?: RouteDirection[];
  floorTransitions?: Array<{ fromFloorId: string; toFloorId: string; traversal: string }>;
  distanceMetres?: number | null;
  knownWalkingDistanceMetres?: number;
  estimatedWalkingSeconds?: number | null;
  estimateBasis?: string | null;
}

export class SpatialError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
  }
}

function config(): { base: string; key: string } {
  const base = (process.env.SPATIAL_SERVICE_URL || "").replace(/\/$/, "");
  const key = process.env.SPATIAL_SERVICE_KEY || "";
  if (!base || !key) throw new SpatialError(503, "spatial_not_configured", "Spatial service is not configured (SPATIAL_SERVICE_URL / SPATIAL_SERVICE_KEY).");
  return { base, key };
}

export function isSpatialConfigured(): boolean {
  return !!process.env.SPATIAL_SERVICE_URL && !!process.env.SPATIAL_SERVICE_KEY;
}

async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const { base, key } = config();
  let res: Response;
  try {
    res = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: { Authorization: `Bearer ${key}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new SpatialError(503, "spatial_unreachable", `Spatial service unreachable: ${err instanceof Error ? err.name : "network error"}`);
  }
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON error body */
  }
  if (!res.ok) {
    const e = (json as { error?: { code?: string; message?: string } } | null)?.error;
    throw new SpatialError(res.status, e?.code ?? "spatial_error", e?.message ?? `Spatial service returned ${res.status}`);
  }
  return json as T;
}

export async function spatialHealth(): Promise<"ok" | "unavailable" | "not_configured"> {
  if (!isSpatialConfigured()) return "not_configured";
  try {
    const res = await fetch(`${config().base}/health`, { signal: AbortSignal.timeout(3000) });
    return res.ok ? "ok" : "unavailable";
  } catch {
    return "unavailable";
  }
}

/** Published, non-restricted destinations only (the spatial service filters). */
export async function listPublishedDestinations(hospitalId: string): Promise<SpatialDestination[]> {
  const r = await call<{ destinations: SpatialDestination[] }>("GET", `/destinations?hospitalId=${encodeURIComponent(hospitalId)}`);
  return r.destinations ?? [];
}

export async function calculateRoute(input: {
  hospitalId: string;
  buildingId?: string;
  sourceNodeId?: string;
  sourceDestinationId?: string;
  /** A scanned clinova://anchor/... payload (v1.1). The NAVIX key routes from it directly. */
  sourceAnchorCode?: string;
  destinationNodeId?: string;
  destinationId?: string;
  journeyRef?: string;
  wheelchairAccessible: boolean;
  avoidStairs: boolean;
  blockedNodeIds?: string[];
  blockedEdgeIds?: string[];
}): Promise<RouteResult> {
  return call<RouteResult>("POST", "/routes/calculate", {
    hospitalId: input.hospitalId,
    buildingId: input.buildingId,
    sourceNodeId: input.sourceNodeId,
    sourceDestinationId: input.sourceDestinationId,
    sourceAnchorCode: input.sourceAnchorCode,
    destinationNodeId: input.destinationNodeId,
    destinationId: input.destinationId,
    journeyRef: input.journeyRef,
    accessibility: { wheelchairAccessible: input.wheelchairAccessible, avoidStairs: input.avoidStairs || input.wheelchairAccessible },
    blockedNodeIds: input.blockedNodeIds ?? [],
    blockedEdgeIds: input.blockedEdgeIds ?? [],
    alternatives: 0,
  });
}

/**
 * Where is this QR marker? The NAVIX key may not call /anchors/resolve
 * (v1.1 default-deny), so the marker is located by routing from it
 * (`sourceAnchorCode`) to an arrival point: the response's `start` is the
 * marker's waypoint. A code from another hospital or an unknown code is a
 * 404 from the spatial service; a revoked or unmapped marker is NOT_FOUND;
 * a marker in a restricted area is RESTRICTED. Tries each building's
 * arrival point so a multi-building hospital still works.
 */
export async function locateAnchor(
  hospitalId: string,
  qrPayload: string,
  arrivalPoints: SpatialDestination[]
): Promise<{ status: "FOUND"; nodeId: string; buildingId: string } | { status: "NOT_FOUND" | "RESTRICTED" | "UNVERIFIED"; reason: string }> {
  let last: RouteResult | null = null;
  for (const point of arrivalPoints) {
    // No buildingId: the spatial service takes the building from the anchor.
    const r = await calculateRoute({ hospitalId, sourceAnchorCode: qrPayload, destinationId: point.id, wheelchairAccessible: false, avoidStairs: false });
    last = r;
    const start = r.start ?? r.nodes?.[0]?.id;
    if (r.status === "AVAILABLE" && start) return { status: "FOUND", nodeId: start, buildingId: r.buildingId ?? point.buildingId };
    if (r.status === "RESTRICTED") return { status: "RESTRICTED", reason: r.reason ?? r.status };
    // A marker in another building than this arrival point: try the next one.
    if (r.status === "NOT_FOUND" && !/different building/i.test(r.reason ?? "")) return { status: "NOT_FOUND", reason: r.reason ?? r.status };
  }
  return { status: "UNVERIFIED", reason: last?.reason ?? "The marker's location could not be confirmed." };
}
