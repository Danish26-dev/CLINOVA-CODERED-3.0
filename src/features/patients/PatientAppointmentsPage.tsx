import { useAppStore } from "../../store/useAppStore";
import { StatusPill, DemoBadge } from "../../components/ui/Badges";

export function PatientAppointmentsPage() {
  const session = useAppStore((s) => s.session);
  const appointments = useAppStore((s) => s.appointments);
  const hospitals = useAppStore((s) => s.hospitals);

  const patientAppointments = appointments.filter((a) => a.patientId === session.activePatientId);

  return (
    <div className="px-4 py-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-midnight-navy">Appointments</h1>
        <DemoBadge label="Local Demo" />
      </div>

      <div className="mt-5 space-y-3">
        {patientAppointments.map((apt) => {
          const hospital = hospitals.find((h) => h.id === apt.hospitalId);
          const dept = hospital?.departments.find((d) => d.id === apt.departmentId);
          const doctor = hospital?.doctors.find((d) => d.id === apt.doctorId);
          return (
            <div key={apt.id} className="rounded-2xl border border-cool-grey bg-pure-white p-4">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold text-body-text">{doctor?.name ?? "Doctor"}</p>
                <StatusPill status={apt.status === "scheduled" ? "pending" : apt.status === "completed" ? "completed" : "escalated"} labelOverride={apt.status} />
              </div>
              <p className="mt-1 text-xs text-secondary-text">{dept?.name}</p>
              <p className="mt-2 text-sm text-body-text">
                {apt.date} · {apt.time}
              </p>
            </div>
          );
        })}
        {patientAppointments.length === 0 && (
          <p className="text-sm text-secondary-text">No appointments found for this demo patient.</p>
        )}
      </div>
    </div>
  );
}
