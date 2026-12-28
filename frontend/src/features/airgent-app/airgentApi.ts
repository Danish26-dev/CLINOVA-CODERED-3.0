import type { AirGent, Deployment, FloorPoint, TrackingMode } from "./agents";

const API = import.meta.env.VITE_BACKEND_URL || "";

export class AppApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function req<T>(method: string, path: string, headers: Record<string, string> = {}, body?: unknown, raw?: Blob): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      method,
      headers: { ...headers, ...(raw ? { "content-type": raw.type } : body !== undefined ? { "content-type": "application/json" } : {}) },
      body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
    });
  } catch {
    throw new AppApiError(0, "network", "No connection. Check your internet and try again.");
  }
  const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  if (!res.ok) throw new AppApiError(res.status, json.error ?? "error", json.message ?? `Something went wrong (${res.status}).`);
  return json as T;
}

export interface DeploySession {
  deployment: Deployment;
  hospital: { hospitalId: string; name: string; departments: string[] };
  agents: AirGent[];
  radiusM: number;
}

export function operatorApi(token: string) {
  const h = { "x-deploy-token": token };
  return {
    session: () => req<DeploySession>("GET", "/api/deploy-session", h),
    details: (body: { destinationName?: string | null; gps?: Deployment["gps"] }) => req<{ ok: true }>("POST", "/api/deploy-session/details", h, body),
    photo: (agent: AirGent, blob: Blob) => req<{ ok: true }>("PUT", `/api/deploy-session/photos/${agent}`, h, undefined, blob),
    deploy: (body: { path: FloorPoint[]; agents: Array<{ agent: AirGent; pointIndex: number }>; destinationName: string | null; gps: Deployment["gps"]; trackingMode: TrackingMode }) =>
      req<{ deployment: Deployment & { pointCount: number } }>("POST", "/api/deploy-session/deploy", h, body),
  };
}

export interface Booking {
  appointmentId: string;
  reference: string;
  department: string;
  date: string;
  time: string;
  patientInitial: string | null;
}

export interface VisitSummary {
  hospitalId: string;
  name: string;
  geofence: { lat: number; lng: number; accuracyM: number; radiusM: number } | null;
  deployed: boolean;
}

export interface CheckedIn {
  visitToken: string;
  booking: { reference: string; department: string; date: string; time: string };
  firstName: string | null;
  deployment: Deployment | null;
}

export const visitApi = {
  summary: (hospitalId: string) => req<VisitSummary>("GET", `/api/visit/${encodeURIComponent(hospitalId)}`),
  lookup: (hospitalId: string, last4: string) => req<{ bookings: Booking[] }>("POST", `/api/visit/${encodeURIComponent(hospitalId)}/check-in/lookup`, {}, { last4 }),
  confirm: (hospitalId: string, last4: string, appointmentId: string) => req<CheckedIn>("POST", `/api/visit/${encodeURIComponent(hospitalId)}/check-in/confirm`, {}, { last4, appointmentId }),
  resume: (token: string) =>
    req<{ booking: CheckedIn["booking"] | null; deployment: Deployment | null; journey: { activeAgent?: AirGent | null } }>("GET", "/api/visit-session", { "x-journey-token": token }),
  reached: (token: string, agent: AirGent, distanceM: number) =>
    req<{ message: string; duplicate: boolean }>("POST", "/api/visit-session/agent-reached", { "x-journey-token": token }, { agent, distanceM }),
  interaction: (token: string, agent: AirGent, question: string, answer: string) =>
    req<{ ok: true }>("POST", "/api/visit-session/agent-interaction", { "x-journey-token": token }, { agent, question: question.slice(0, 160), answer: answer.slice(0, 120) }),
  photoUrl: (hospitalId: string, deploymentId: string, agent: AirGent) => `${API}/api/visit/${encodeURIComponent(hospitalId)}/photos/${encodeURIComponent(deploymentId)}/${agent}`,
};
