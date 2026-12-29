import { useState } from "react";
import { StatusPill } from "../../components/ui/Badges";
import { usePortal } from "../../app/layouts/PatientLayout";
import { patientPortalApi, type PortalAppointment } from "../../services/patientPortalApi";

const prettyDate = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

/** Appointments booked for this phone number (by calling CLINOVA Reception). Upcoming ones can be cancelled. */
export function PatientAppointmentsPage() {
  const { me, error, reload } = usePortal();
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  if (!me) return <div className="px-4 py-6 text-sm text-secondary-text">{error ?? "Loading…"}</div>;

  const cancel = async (a: PortalAppointment) => {
    setBusy(true);
    setNotice(null);
    try {
      await patientPortalApi.cancel(a.appointmentId);
      setNotice({ ok: true, text: `Cancelled your ${a.department} appointment on ${prettyDate(a.date)} at ${a.time}.` });
      setConfirming(null);
      await reload();
    } catch (e) {
      setNotice({ ok: false, text: e instanceof Error ? e.message : "Could not cancel. Try again or call Reception." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="px-4 py-6">
      <h1 className="text-xl font-semibold text-midnight-navy">Appointments</h1>
      <p className="text-xs text-secondary-text">Booked for {me.patient.phone} at {me.hospital.name}</p>
      {notice && <p className={`mt-4 rounded-xl p-3 text-sm ${notice.ok ? "bg-cobalt-blue/10 text-body-text" : "bg-bright-red/10 text-bright-red"}`}>{notice.text}</p>}
      <div className="mt-5 space-y-3">
        {me.appointments.map((a) => (
          <div key={a.appointmentId} className={`rounded-2xl border bg-pure-white p-4 ${a.upcoming ? "border-cobalt-blue/40" : "border-cool-grey opacity-70"}`}>
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold text-body-text">{a.department}</p>
              <StatusPill
                status={a.status === "cancelled" ? "escalated" : a.upcoming ? "pending" : "completed"}
                labelOverride={a.status === "cancelled" ? "cancelled" : a.upcoming ? (a.status === "rescheduled" ? "rescheduled" : "upcoming") : "past"}
              />
            </div>
            <p className="mt-2 text-sm text-body-text">{prettyDate(a.date)} · {a.time}</p>
            <p className="mt-1 text-xs text-secondary-text">Booking reference {a.reference}</p>
            {a.upcoming &&
              (confirming === a.appointmentId ? (
                <div className="mt-3 rounded-xl bg-bright-red/5 p-3">
                  <p className="text-xs text-body-text">Cancel this appointment? The slot will be released.</p>
                  <div className="mt-2 flex gap-2">
                    <button disabled={busy} onClick={() => cancel(a)} className="rounded-lg bg-bright-red px-3 py-1.5 text-xs font-semibold text-pure-white disabled:opacity-50">{busy ? "Cancelling…" : "Yes, cancel it"}</button>
                    <button disabled={busy} onClick={() => setConfirming(null)} className="rounded-lg border border-cool-grey px-3 py-1.5 text-xs font-semibold text-body-text">Keep it</button>
                  </div>
                </div>
              ) : (
                <button onClick={() => setConfirming(a.appointmentId)} className="mt-3 rounded-lg border border-bright-red/40 px-3 py-1.5 text-xs font-semibold text-bright-red">Cancel appointment</button>
              ))}
          </div>
        ))}
        {me.appointments.length === 0 && <p className="text-sm text-secondary-text">No appointments on this number yet. Call CLINOVA Reception to book.</p>}
      </div>
      <p className="mt-6 text-center text-xs text-secondary-text">To book or change an appointment, call CLINOVA Reception from this number. You can also cancel by phone.</p>
    </div>
  );
}
