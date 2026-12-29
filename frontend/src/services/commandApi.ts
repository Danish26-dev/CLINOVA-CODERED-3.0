// Real data for the CLINOVA Command pages (backend /api/overview, /api/appointments,
// /api/hospital, /api/staff, /api/reception/status, /api/airgents/activity, /api/escalations).
import { useCallback, useEffect, useState } from "react";
import { getRealtimeSocket } from "./realtimeClient";

const API = import.meta.env.VITE_BACKEND_URL || "";
const staffHeaders = (): Record<string, string> => {
  const t = sessionStorage.getItem("clinova_staff_token");
  return t ? { "x-clinova-staff-token": t } : {};
};

export class CommandApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function commandRequest<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${API}${path}`, {
    method,
    headers: { ...staffHeaders(), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const j = (await r.json().catch(() => ({}))) as { message?: string; error?: string };
  if (!r.ok) throw new CommandApiError(r.status, j.message ?? j.error ?? `Request failed (${r.status})`);
  return j as T;
}

/** Loads `path`, refreshes on the given socket events and every `pollMs`. */
export function useCommandData<T>(path: string, events: string[] = [], pollMs = 30_000) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    try {
      setData(await commandRequest<T>("GET", path));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load data.");
    } finally {
      setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    void reload();
    const socket = getRealtimeSocket();
    const on = () => void reload();
    for (const e of events) socket.on(e, on);
    const id = setInterval(on, pollMs);
    return () => {
      for (const e of events) socket.off(e, on);
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload, pollMs, events.join(",")]);
  return { data, error, loading, reload };
}

// ---------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------
export interface Overview {
  hospital: { hospitalId: string; name: string; departments: string[] };
  calls: { active: number; today: number; recent: Array<{ callId: string; callerNumberMasked: string; status: string; startedAt: string | null; durationSeconds: number | null; escalationStatus: string }> };
  appointments: { upcoming: number; today: number; cancelled: number; next: Array<{ appointmentId: string; department: string; date: string; time: string }> };
  escalations: { open: number; emergency: number };
  journeys: { onSite: number };
  airgents: { activePaths: number; destinations: string[] };
  patients: { total: number };
  activity: Array<{ action: string; actor: string; entityType: string; timestamp: string }>;
}
export interface StaffAppointment {
  appointmentId: string;
  reference: string;
  department: string;
  date: string;
  time: string;
  status: "booked" | "rescheduled" | "cancelled" | "completed";
  upcoming: boolean;
  cancelledBy: string | null;
  patientName: string | null;
  patientPhone: string | null;
}
export interface HospitalSettings {
  hospitalId: string;
  name: string;
  address: string | null;
  departments: string[];
  appointmentSlots: string[];
  workingDays: number[];
  operatingHours: string | null;
  supportedLanguages: string[];
  receptionNumbers: string[];
  escalationContact: string | null;
  escalationContactEffective: string | null;
  escalationContactSource: "settings" | "deployment" | "none";
}
export interface StaffMember {
  staffId: string;
  name: string;
  role: string;
  department: string | null;
  phone: string | null;
  onDuty: boolean;
  escalationResponder: boolean;
}
export interface ReceptionStatus {
  configured: { assistant: boolean; phoneNumber: boolean; webhookAuth: boolean; escalationNumber: boolean };
  assistantId: string | null;
  receptionNumbers: string[];
  escalationNumber: string | null;
  lastCallAt: string | null;
  callsToday: number;
  callsThisWeek: number;
  escalatedCalls: number;
  transferredCalls: number;
  averageDurationSeconds: number;
  toolUsage: Record<string, number>;
  languages: Record<string, number>;
  supportedLanguages: string[];
}
export interface AirgentActivity {
  agents: Array<{ agent: "ARRIVA" | "NAVIX" | "CONSULTA" | "SERVIX" | "CONTINUA"; metToday: number; answersToday: number; lastActivityAt: string | null; withPatientsNow: number; placedOnPaths: number }>;
  paths: Array<{ deploymentId: string; destinationName: string | null; pathLengthM: number; trackingMode: string; demo: boolean }>;
}
export interface StaffEscalation {
  escalationId: string;
  callId: string | null;
  patientId: string | null;
  reason: string;
  urgency: "low" | "medium" | "high" | "emergency";
  summary: string;
  status: "open" | "acknowledged" | "resolved";
  assignedStaffId: string | null;
  createdAt: unknown;
}
export interface Readiness {
  status: string;
  firestore: string;
  vertexAi: string;
  vertexAiModel: string;
  vapiWebhookAuth: string;
  spatialService: unknown;
  spatialEvents: string;
}

/** Firestore timestamps arrive as {_seconds} or ISO strings. */
export function toDate(v: unknown): Date | null {
  if (!v) return null;
  if (typeof v === "string") return new Date(v);
  const s = (v as { _seconds?: number; seconds?: number })._seconds ?? (v as { seconds?: number }).seconds;
  return typeof s === "number" ? new Date(s * 1000) : null;
}
