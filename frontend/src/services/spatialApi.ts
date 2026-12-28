// Client for the CLINOVA Spatial Service (separate Cloud Run service).
// Operators use an API key held in sessionStorage; the phone uses a mapping-session token.
// There is no real login in this app yet, so the key is entered by the operator in Spatial Studio.

const BASE: string = (import.meta.env.VITE_SPATIAL_API_URL as string | undefined)?.replace(/\/$/, "") || "http://localhost:8080";
const KEY_STORAGE = "clinova-spatial-key";

export const spatialBaseUrl = BASE;
export const getSpatialKey = () => sessionStorage.getItem(KEY_STORAGE) ?? "";
export const setSpatialKey = (k: string) => (k ? sessionStorage.setItem(KEY_STORAGE, k) : sessionStorage.removeItem(KEY_STORAGE));

export class SpatialApiError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export type Credential = { kind: "key"; key: string } | { kind: "session"; token: string };

async function request<T>(method: string, path: string, cred: Credential, body?: unknown, raw?: Blob): Promise<T> {
  const headers: Record<string, string> = {};
  if (cred.kind === "key") headers.authorization = `Bearer ${cred.key}`;
  else headers["x-mapping-token"] = cred.token;
  let payload: BodyInit | undefined;
  if (raw) {
    headers["content-type"] = raw.type;
    payload = raw;
  } else if (body !== undefined) {
    headers["content-type"] = "application/json";
    payload = JSON.stringify(body);
  }
  let res: Response;
  try {
    res = await fetch(`${BASE}/api/v1${path}`, { method, headers, body: payload });
  } catch {
    throw new SpatialApiError(0, "network", `Cannot reach the spatial service at ${BASE}. Check your connection and VITE_SPATIAL_API_URL.`);
  }
  const text = await res.text();
  const json = text ? (JSON.parse(text) as { error?: { code: string; message: string; details?: unknown } }) : {};
  if (!res.ok) throw new SpatialApiError(res.status, json.error?.code ?? "error", json.error?.message ?? `Request failed (${res.status})`, json.error?.details);
  return json as T;
}

export const keyCred = (): Credential => ({ kind: "key", key: getSpatialKey() });

// ---------- types (mirror docs/SPATIAL_API_CONTRACT.md) ----------
export type NodeType =
  | "WAYPOINT" | "JUNCTION" | "DOOR" | "TURN" | "CORRIDOR" | "ENTRANCE" | "EXIT" | "RECEPTION" | "WAITING_AREA" | "CONSULTATION_ROOM" | "OPD"
  | "LABORATORY" | "RADIOLOGY" | "PHARMACY" | "BILLING" | "EMERGENCY" | "RESTROOM" | "OTHER" | "ELEVATOR" | "STAIRS" | "RAMP" | "RESTRICTED";
export type Traversal = "WALK" | "ELEVATOR" | "STAIRS" | "RAMP";

export interface Building { id: string; hospitalId: string; name: string }
export interface Floor {
  id: string; buildingId: string; level: number; name: string; elevationM: number;
  plan?: { assetId: string; widthPx: number; heightPx: number; metersPerPixel?: number; orientationDeg: number; calibrated: boolean };
}
export interface MapDoc { id: string; hospitalId: string; buildingId: string; name: string; status: string; draftRevision: number; publishedVersion: number | null; rejectionReason?: string; lastValidation?: ValidationReport; isDemo?: boolean }
export interface GNode { id: string; floorId: string; type: NodeType; label: string; position: { x: number; y: number; z?: number }; positionKnown: boolean; coordinateFrame: string; anchorId?: string; restricted: boolean; verified: boolean }
export interface GEdge { id: string; fromNodeId: string; toNodeId: string; bidirectional: boolean; traversal: Traversal; distanceM: number | null; accessible: boolean; restricted: boolean }
export interface GDestination { id: string; nodeId: string; name: string; category?: string; aliases: string[]; airgents: string[]; photoAssetId?: string }
export interface GAnchor { id: string; floorId: string; type: string; label: string; persistent: boolean; status: string; qrCode?: string; nodeId?: string; transform?: { x: number; y: number; headingDeg: number } }
export interface Graph { map: MapDoc; floors: Floor[]; nodes: GNode[]; edges: GEdge[]; destinations: GDestination[]; anchors: GAnchor[] }
export interface ValidationIssue { severity: "ERROR" | "WARNING"; code: string; message: string; nodeId?: string; edgeId?: string; destinationId?: string }
export interface ValidationReport { valid: boolean; errors: number; warnings: number; issues: ValidationIssue[]; checkedAt: string }
export interface VersionMeta { id: string; version: number; status: string; publishedAt: string; publishedBy: string; note?: string; rolledBackFrom?: number }
export interface SessionSummary { id: string; mode: string; status: string; floorId: string; expiresAt: string; expired: boolean; createdAt: string; draft?: { revision: number; data: GraphPatch; savedAt: string } }
export interface GraphPatch {
  nodes: Array<Partial<GNode> & { id: string; floorId: string; position: { x: number; y: number } }>;
  edges: Array<Partial<GEdge> & { id: string; fromNodeId: string; toNodeId: string }>;
  destinations: Array<Partial<GDestination> & { id: string; nodeId: string; name: string }>;
  anchors?: never[];
  deletedNodeIds?: string[]; deletedEdgeIds?: string[]; deletedDestinationIds?: string[];
}
export interface RouteResult {
  status: "AVAILABLE" | "NO_ROUTE" | "RESTRICTED" | "NOT_PUBLISHED"; reason?: string; mapVersion?: number;
  nodes: Array<{ id: string; label: string; floorId: string; floorName: string | null; position: { x: number; y: number } | null }>;
  directions: Array<{ step: number; kind: string; text: string; distanceM: number | null }>;
  floorTransitions: Array<{ fromFloorId: string; toFloorId: string; traversal: string }>;
  distanceMetres: number | null; knownWalkingDistanceMetres?: number; estimatedWalkingSeconds?: number | null; estimateBasis?: string | null;
}

// ---------- operator calls ----------
const k = keyCred;
export const spatialApi = {
  me: () => request<{ kind: "key" | "session"; name: string; role: "admin" | "editor" | "viewer" | "service" | null; hospitalIds: string[] | "*" }>("GET", "/me", k()),
  health: () => fetch(`${BASE}/health`).then((r) => r.json() as Promise<{ status: string; version: string }>),
  buildings: (h: string) => request<{ buildings: Building[] }>("GET", `/hospitals/${h}/buildings`, k()),
  createBuilding: (h: string, name: string) => request<{ building: Building }>("POST", `/hospitals/${h}/buildings`, k(), { name }),
  floors: (b: string) => request<{ floors: Floor[] }>("GET", `/buildings/${b}/floors`, k()),
  createFloor: (b: string, body: { level: number; name: string; elevationM: number; floorHeightM?: number }) => request<{ floor: Floor }>("POST", `/buildings/${b}/floors`, k(), body),
  patchFloor: (id: string, body: Record<string, unknown>) => request<{ floor: Floor }>("PATCH", `/floors/${id}`, k(), body),
  ensureMap: (hospitalId: string, buildingId: string) => request<{ map: MapDoc }>("POST", "/maps", k(), { hospitalId, buildingId }),
  graph: (mapId: string) => request<Graph>("GET", `/maps/${mapId}/graph`, k()),
  patchGraph: (mapId: string, patch: Partial<GraphPatch>) => request<{ map: MapDoc }>("POST", `/maps/${mapId}/graph/patch`, k(), { nodes: [], edges: [], destinations: [], anchors: [], deletedNodeIds: [], deletedEdgeIds: [], deletedDestinationIds: [], ...patch }),
  validate: (mapId: string) => request<{ validation: ValidationReport }>("POST", `/maps/${mapId}/validate`, k()),
  submit: (mapId: string) => request<{ map: MapDoc }>("POST", `/maps/${mapId}/submit`, k()),
  approve: (mapId: string) => request<{ map: MapDoc; report: ValidationReport }>("POST", `/maps/${mapId}/approve`, k()),
  reject: (mapId: string, reason: string) => request<{ map: MapDoc }>("POST", `/maps/${mapId}/reject`, k(), { reason }),
  publish: (mapId: string, confirmReplace: boolean, note?: string) => request<{ version: VersionMeta }>("POST", `/maps/${mapId}/publish`, k(), { confirmReplace, note }),
  rollback: (mapId: string, toVersion: number) => request<{ version: VersionMeta }>("POST", `/maps/${mapId}/rollback`, k(), { toVersion, confirmReplace: true }),
  versions: (mapId: string) => request<{ versions: VersionMeta[] }>("GET", `/maps/${mapId}/versions`, k()),
  sessions: (h: string, b?: string) => request<{ sessions: SessionSummary[] }>("GET", `/mapping-sessions?hospitalId=${h}${b ? `&buildingId=${b}` : ""}`, k()),
  createSession: (body: { hospitalId: string; buildingId: string; floorId: string; mode: "QUICK" | "AR_PENCIL"; ttlMinutes?: number }) =>
    request<{ sessionId: string; token: string; url: string; qrData: string; expiresAt: string }>("POST", "/mapping-sessions", k(), body),
  revokeSession: (id: string) => request<unknown>("POST", `/mapping-sessions/${id}/revoke`, k()),
  uploadAsset: (q: { hospitalId: string; buildingId: string; floorId?: string; kind: "FLOOR_PLAN" | "LOCATION_PHOTO" | "MAPPING_EVIDENCE" }, blob: Blob) =>
    request<{ asset: { id: string } }>("POST", `/assets?${new URLSearchParams(q as Record<string, string>)}`, k(), undefined, blob),
  assetUrl: async (id: string, cred: Credential = k()) => {
    const res = await fetch(`${BASE}/api/v1/assets/${id}`, { headers: cred.kind === "key" ? { authorization: `Bearer ${cred.key}` } : { "x-mapping-token": cred.token } });
    if (!res.ok) throw new SpatialApiError(res.status, "asset", "Could not load image");
    return URL.createObjectURL(await res.blob());
  },
  route: (body: Record<string, unknown>) => request<RouteResult>("POST", "/routes/calculate", k(), body),
  destinations: (h: string, b?: string) => request<{ destinations: Array<GDestination & { floorName: string; buildingId: string }> }>("GET", `/destinations?hospitalId=${h}${b ? `&buildingId=${b}` : ""}`, k()),
  events: (hospitalId: string, since: number) => request<{ events: Array<{ seq: number; type: string; timestamp: string; floorId?: string; payload: Record<string, unknown> }> }>("GET", `/events?hospitalId=${hospitalId}&since=${since}`, k()),
  anchors: (hospitalId: string, buildingId: string) => request<{ anchors: GAnchor[] }>("GET", `/anchors?hospitalId=${hospitalId}&buildingId=${buildingId}`, k()),
  seedDemo: () => request<{ hospitalId: string }>("POST", "/demo/seed", k()),
  resetDemo: () => request<{ deleted: number }>("POST", "/demo/reset", k(), {}),
};

// ---------- mobile (mapping session) calls ----------
export function sessionApi(token: string) {
  const c: Credential = { kind: "session", token };
  const id = token.split(".")[0];
  return {
    id,
    context: () => request<{ session: SessionSummary & { hospitalId: string; buildingId: string; mapId: string }; building: { id: string; name: string }; floor: Floor; floors: Floor[]; hospitalId: string }>("GET", `/mapping-sessions/${id}/context`, c),
    connect: (clientCapabilities: Record<string, unknown>) => request<unknown>("POST", `/mapping-sessions/${id}/connect`, c, { clientCapabilities }),
    get: () => request<{ session: SessionSummary }>("GET", `/mapping-sessions/${id}`, c),
    saveDraft: (baseRevision: number, data: GraphPatch) => request<{ revision: number; savedAt: string }>("PUT", `/mapping-sessions/${id}/draft`, c, { baseRevision, data }),
    submit: () => request<{ map: MapDoc; validation: ValidationReport }>("POST", `/mapping-sessions/${id}/submit`, c),
    floorMap: (floorId: string) => request<{ nodes: GNode[]; edges: GEdge[]; destinations: GDestination[]; anchors: GAnchor[] }>("GET", `/floors/${floorId}/map`, c),
    upload: (q: { hospitalId: string; buildingId: string; floorId: string; kind: "LOCATION_PHOTO" | "MAPPING_EVIDENCE" }, blob: Blob) =>
      request<{ asset: { id: string } }>("POST", `/assets?${new URLSearchParams(q)}`, c, undefined, blob),
    /** Upload with byte-level progress (fetch cannot report upload progress). */
    uploadWithProgress: (q: { hospitalId: string; buildingId: string; floorId: string; kind: "LOCATION_PHOTO" | "MAPPING_EVIDENCE" }, blob: Blob, onProgress: (fraction: number) => void) =>
      new Promise<{ asset: { id: string } }>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", `${BASE}/api/v1/assets?${new URLSearchParams(q)}`);
        xhr.setRequestHeader("x-mapping-token", token);
        xhr.setRequestHeader("content-type", blob.type);
        xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
        xhr.onerror = () => reject(new SpatialApiError(0, "network", "Upload failed. Check your connection and try again."));
        xhr.onload = () => {
          let json: { error?: { code: string; message: string } } & { asset?: { id: string } } = {};
          try { json = JSON.parse(xhr.responseText); } catch { /* non-JSON error body */ }
          if (xhr.status >= 200 && xhr.status < 300 && json.asset) resolve(json as { asset: { id: string } });
          else reject(new SpatialApiError(xhr.status, json.error?.code ?? "error", json.error?.message ?? `Upload failed (${xhr.status})`));
        };
        xhr.send(blob);
      }),
    createLocation: (body: Record<string, unknown>) => request<{ nodeId: string; qrPayload: string; positionKnown: boolean }>("POST", "/locations", c, body),
    createAnchor: (body: Record<string, unknown>) => request<{ anchor: GAnchor; qrPayload: string | null }>("POST", "/anchors", c, body),
    resolveAnchor: (payload: string) =>
      request<{ anchor: { anchorId: string; floorId: string; label: string; persistent: boolean; transform: { x: number; y: number; headingDeg: number } | null; referenceLevel: "POSE" | "FLOOR"; nodeId: string | null } }>("POST", "/anchors/resolve", c, { payload }),
  };
}
