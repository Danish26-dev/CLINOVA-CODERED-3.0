import { StatusPill } from "../../components/ui/Badges";
import { usePortal } from "../../app/layouts/PatientLayout";

const prettyDate = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

/** Appointments booked for this phone number (by calling CLINOVA Reception). */
export function PatientAppointmentsPage() {
  const { me, error } = usePortal();
  if (!me) return <div className="px-4 py-6 text-sm text-secondary-text">{error ?? "Loading…"}</div>;

  return (
    <div className="px-4 py-6">
      <h1 className="text-xl font-semibold text-midnight-navy">Appointments</h1>
      <p className="text-xs text-secondary-text">Booked for {me.patient.phone} at {me.hospital.name}</p>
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
          </div>
        ))}
        {me.appointments.length === 0 && <p className="text-sm text-secondary-text">No appointments on this number yet. Call CLINOVA Reception to book.</p>}
      </div>
      <p className="mt-6 text-center text-xs text-secondary-text">To book, change or cancel, call CLINOVA Reception from this number.</p>
    </div>
  );
}
