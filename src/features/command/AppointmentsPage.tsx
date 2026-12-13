import { useState } from "react";
import { useAppStore } from "../../store/useAppStore";
import { StatusPill, DemoBadge } from "../../components/ui/Badges";
import { SecondaryButton } from "../../components/ui/Form";
import type { Appointment } from "../../models";

export function AppointmentsPage() {
  const session = useAppStore((s) => s.session);
  const appointments = useAppStore((s) => s.appointments);
  const patients = useAppStore((s) => s.patients);
  const hospitals = useAppStore((s) => s.hospitals);
  const hospital = hospitals.find((h) => h.id === session.activeHospitalId);
  const [filter, setFilter] = useState<Appointment["status"] | "all">("all");

  const hospitalAppointments = appointments.filter((a) => a.hospitalId === session.activeHospitalId);
  const filtered = filter === "all" ? hospitalAppointments : hospitalAppointments.filter((a) => a.status === filter);

  const cancelLocally = (id: string) => {
    alert(`Demo operation: appointment ${id} would be cancelled. This is a local demonstration action only.`);
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold text-midnight-navy">Appointments</h1>
        <DemoBadge label="Local Demo Operations" />
      </div>

      <div className="mt-4 flex gap-2">
        {(["all", "scheduled", "rescheduled", "cancelled", "completed"] as const).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`rounded-full border px-3 py-1.5 text-xs font-semibold capitalize transition-colors ${
              filter === f ? "border-midnight-navy bg-midnight-navy text-pure-white" : "border-cool-grey text-secondary-text"
            }`}
          >
            {f}
          </button>
        ))}
      </div>

      <div className="mt-6 overflow-x-auto rounded-2xl border border-cool-grey bg-pure-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-cool-grey bg-soft-white text-xs font-semibold uppercase text-secondary-text">
            <tr>
              <th className="px-4 py-3">Patient</th>
              <th className="px-4 py-3">Department</th>
              <th className="px-4 py-3">Date</th>
              <th className="px-4 py-3">Time</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {filtered.map((apt) => {
              const patient = patients.find((p) => p.id === apt.patientId);
              const dept = hospital?.departments.find((d) => d.id === apt.departmentId);
              return (
                <tr key={apt.id} className="border-b border-cool-grey last:border-0">
                  <td className="px-4 py-3">{patient?.displayName ?? "—"}</td>
                  <td className="px-4 py-3">{dept?.name ?? "—"}</td>
                  <td className="px-4 py-3">{apt.date}</td>
                  <td className="px-4 py-3">{apt.time}</td>
                  <td className="px-4 py-3">
                    <StatusPill status={apt.status === "scheduled" ? "pending" : apt.status === "completed" ? "completed" : "escalated"} labelOverride={apt.status} />
                  </td>
                  <td className="px-4 py-3">
                    {apt.status === "scheduled" && (
                      <SecondaryButton onClick={() => cancelLocally(apt.id)} className="!px-3 !py-1 !text-xs">
                        Cancel
                      </SecondaryButton>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
