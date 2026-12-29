import { useCallback, useEffect, useState } from "react";
import type { AirGent } from "../features/airgent-app/agents";

const API = import.meta.env.VITE_BACKEND_URL || "";
const TOKEN_KEY = "clinova:patientToken";

export interface PortalAppointment {
  appointmentId: string;
  reference: string;
  department: string;
  date: string;
  time: string;
  status: "booked" | "rescheduled" | "cancelled" | "completed";
  upcoming: boolean;
}
export interface PortalMe {
  hospital: { hospitalId: string; name: string; receptionNumbers: string[]; openingHours: string | null };
  patient: { name: string | null; firstName: string | null; phone: string; last4: string };
  appointments: PortalAppointment[];
  visitBookings: Array<{ appointmentId: string; reference: string; department: string; date: string; time: string; patientInitial: string | null }>;
  journey: {
    checkedIn: boolean;
    appointmentId: string | null;
    currentStage: string;
    activeAgent: AirGent | null;
    agentsMet: AirGent[];
    recent: Array<{ agent: AirGent; action: string; detail: string | null; at: string }>;
  } | null;
}

export class PortalError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const patientToken = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (t: string) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const t = patientToken.get();
  const r = await fetch(`${API}${path}`, {
    method,
    headers: { ...(body ? { "content-type": "application/json" } : {}), ...(t ? { "x-patient-token": t } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = (await r.json().catch(() => ({}))) as { message?: string };
  if (!r.ok) throw new PortalError(r.status, j.message ?? `Request failed (${r.status})`);
  return j as T;
}

export const patientPortalApi = {
  login: (phone: string, pin: string) => call<{ token: string; expiresAt: string; patient: { name: string | null; phone: string } }>("POST", "/api/patient/login", { phone, pin }),
  me: () => call<PortalMe>("GET", "/api/patient/me"),
  cancel: (appointmentId: string) => call<{ ok: true }>("POST", `/api/patient/appointments/${encodeURIComponent(appointmentId)}/cancel`, {}),
  logout: () => call<{ ok: true }>("POST", "/api/patient/logout").catch(() => undefined),
};

/** Live patient data for the portal pages (refreshes every 10 s while open). */
export function usePatientPortal(onExpired: () => void) {
  const [me, setMe] = useState<PortalMe | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setMe(await patientPortalApi.me());
      setError(null);
    } catch (e) {
      if (e instanceof PortalError && e.status === 401) return onExpired();
      setError(e instanceof Error ? e.message : "Could not load your details.");
    }
  }, [onExpired]);
  useEffect(() => {
    void load();
    const id = setInterval(load, 10_000);
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(id);
      window.removeEventListener("focus", onFocus);
    };
  }, [load]);
  return { me, error, reload: load };
}

/** Hand the patient over to the AirGent visit app: ARRIVA opens straight on
 *  "which booking are you here for?" with this patient's bookings. */
export function startHospitalVisit(me: PortalMe, opts: { resume?: boolean } = {}): string {
  const h = me.hospital.hospitalId;
  const key = `clinova-visit-${h}`;
  // Always the latest bookings, so ARRIVA lists every one on this number.
  localStorage.setItem(`${key}-bookings`, JSON.stringify({ last4: me.patient.last4, bookings: me.visitBookings }));
  localStorage.setItem(`${key}-from-portal`, "1");
  if (opts.resume && me.journey?.checkedIn) {
    localStorage.removeItem(`${key}-autostart`);
  } else {
    // A new visit: ARRIVA asks which booking, even if an older check-in exists on this phone.
    localStorage.removeItem(key);
    localStorage.setItem(`${key}-autostart`, "1");
  }
  return `/app/visit/${encodeURIComponent(h)}`;
}
