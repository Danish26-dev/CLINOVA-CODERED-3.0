// Client for the core backend's on-site journey endpoints (NAVIX). The
// browser never talks to the spatial service for patient routing: the core
// backend calls it server-side with the NAVIX key, which never reaches the
// frontend.

export type AirGent = "ARRIVA" | "NAVIX" | "CONSULTA" | "SERVIX" | "CONTINUA";

export interface NavigationState {
  status: "ROUTED" | "COMPLETED" | "UNAVAILABLE";
  purpose: "CONSULTATION" | "DIAGNOSTICS" | "CHECKOUT";
  forAgent: AirGent;
  destinationName: string;
  routeStatus: string;
  reason?: string | null;
  mapVersion?: number | null;
  directions: Array<{ step: number; kind: string; text: string; distanceM: number | null }>;
  floorTransitions: Array<{ fromFloorId: string; toFloorId: string; traversal: string }>;
  knownWalkingDistanceMetres?: number | null;
  distanceMetres?: number | null;
  estimatedWalkingSeconds?: number | null;
  /** False when a segment (e.g. a lift ride) was never measured. */
  estimateComplete?: boolean;
  wheelchairAccessible: boolean;
  calculatedAt: string;
  completedAt?: string | null;
  completedBy?: "QR_ANCHOR" | "STAFF" | null;
}

export interface Journey {
  journeyId: string;
  hospitalId: string;
  patientId: string;
  currentStage: string;
  activeAgent?: AirGent | null;
  arrival?: { status: "NOT_ARRIVED" | "NEAR_HOSPITAL" | "CONFIRMED"; geofenceSource?: string | null; confirmedBy?: string | null; confirmedAt?: string | null };
  navigation?: NavigationState | null;
  accessibility?: { wheelchairAccessible: boolean; avoidStairs: boolean };
  agentTimeline?: Array<{ agent: AirGent; action: string; at: string; detail?: string }>;
  navigationTokenExpiresAt?: string | null;
}

export interface StaffJourneyRow extends Journey {
  patientName: string | null;
  appointment: { departmentId: string; date: string; time: string; status: string } | null;
}

export class JourneyApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly journey?: Journey;
  constructor(status: number, code: string, message: string, journey?: Journey) {
    super(message);
    this.status = status;
    this.code = code;
    this.journey = journey;
  }
}

const API_BASE = import.meta.env.VITE_BACKEND_URL || "";

function staffHeaders(): Record<string, string> {
  const token = typeof window !== "undefined" ? window.sessionStorage.getItem("clinova_staff_token") : null;
  return token ? { "x-clinova-staff-token": token } : {};
}

async function req<T>(method: string, path: string, headers: Record<string, string>, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, { method, headers: { ...headers, ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch {
    throw new JourneyApiError(0, "network", "Can't reach CLINOVA. Check your connection.");
  }
  const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string; journey?: Journey };
  if (!res.ok) throw new JourneyApiError(res.status, json.error ?? "error", json.message ?? `Request failed (${res.status})`, json.journey);
  return json as T;
}

// ---- CLINOVA Command (staff) ----
const enc = encodeURIComponent;
export const staffJourneyApi = {
  status: () => req<{ configured: boolean; spatialService: string }>("GET", "/api/navix/status", staffHeaders()),
  list: () => req<{ journeys: StaffJourneyRow[] }>("GET", "/api/journeys", staffHeaders()),
  issueLink: (patientId: string) => req<{ token: string; path: string; expiresAt: string }>("POST", `/api/journeys/${enc(patientId)}/navigation-link`, staffHeaders()),
  checkIn: (patientId: string) => req<{ journey: Journey }>("POST", `/api/journeys/${enc(patientId)}/check-in`, staffHeaders()),
  destinationReached: (patientId: string) => req<{ journey: Journey }>("POST", `/api/journeys/${enc(patientId)}/destination-reached`, staffHeaders()),
  handOff: (patientId: string, to: "SERVIX" | "CONTINUA" | "COMPLETE", destinationName?: string) =>
    req<{ journey: Journey }>("POST", `/api/journeys/${enc(patientId)}/handoff`, staffHeaders(), { to, destinationName }),
};

// ---- patient phone (navigation link token) ----
export function patientJourneyApi(token: string) {
  const h = { "x-journey-token": token };
  return {
    get: () => req<{ journey: Journey; patientFirstName: string | null; appointment: { departmentId: string; date: string; time: string } | null }>("GET", "/api/patient-journey", h),
    geofence: (source: "DEVICE_GEOLOCATION" | "DEMO_SIMULATION") => req<{ journey: Journey }>("POST", "/api/patient-journey/geofence", h, { source }),
    arrive: (qrPayload: string) => req<{ journey: Journey }>("POST", "/api/patient-journey/arrive", h, { qrPayload }),
    accessibility: (wheelchairAccessible: boolean) => req<{ journey: Journey }>("POST", "/api/patient-journey/accessibility", h, { wheelchairAccessible, avoidStairs: wheelchairAccessible }),
    reached: (qrPayload: string) => req<{ journey: Journey }>("POST", "/api/patient-journey/reached", h, { qrPayload }),
  };
}
