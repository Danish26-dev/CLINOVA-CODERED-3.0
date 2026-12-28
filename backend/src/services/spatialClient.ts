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

export type RouteStatus = "AVAILABLE" | "NO_ROUTE" | "RESTRICTED" | "NOT_PUBLISHED";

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

export interface ResolvedAnchor {
  anchorId: string;
  floorId: string;
  label: string;
  persistent: boolean;
  nodeId: string | null;
  referenceLevel: "POSE" | "FLOOR";
  hospitalId?: string;
  buildingId?: string;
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
  buildingId: string;
  sourceNodeId?: string;
  sourceDestinationId?: string;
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
    destinationNodeId: input.destinationNodeId,
    destinationId: input.destinationId,
    journeyRef: input.journeyRef,
    accessibility: { wheelchairAccessible: input.wheelchairAccessible, avoidStairs: input.avoidStairs || input.wheelchairAccessible },
    blockedNodeIds: input.blockedNodeIds ?? [],
    blockedEdgeIds: input.blockedEdgeIds ?? [],
    alternatives: 0,
  });
}

/** Resolves a scanned clinova://anchor/... QR payload. The spatial service
 *  returns 404 for an anchor of a hospital the key can't reach. */
export async function resolveAnchor(payload: string): Promise<ResolvedAnchor> {
  const r = await call<{ anchor: ResolvedAnchor }>("POST", "/anchors/resolve", { payload });
  return r.anchor;
}
