import { useNavigate } from "react-router-dom";
import { useAppStore } from "../../store/useAppStore";
import { DemoBadge, StatusPill } from "../../components/ui/Badges";
import { PrimaryButton } from "../../components/ui/Form";
import { Building2, CalendarClock, Route as RouteIcon, PhoneCall } from "lucide-react";

export function PatientHomePage() {
  const navigate = useNavigate();
  const session = useAppStore((s) => s.session);
  const hospitals = useAppStore((s) => s.hospitals);
  const patients = useAppStore((s) => s.patients);
  const appointments = useAppStore((s) => s.appointments);
  const journeys = useAppStore((s) => s.journeys);

  const patient = patients.find((p) => p.id === session.activePatientId);
  const hospital = hospitals.find((h) => h.id === patient?.hospitalId);
  const appointment = appointments.find((a) => a.patientId === patient?.id && a.status === "scheduled");
  const journey = journeys.find((j) => j.patientId === patient?.id);
  const currentStage = journey?.stages.find((s) => s.key === journey.currentStageKey);

  return (
    <div className="px-4 py-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-midnight-navy">Hi, {patient?.displayName?.split(" ")[0] ?? "there"}</h1>
        <DemoBadge />
      </div>

      <div className="mt-5 rounded-2xl bg-midnight-navy p-5 text-soft-white">
        <div className="flex items-center gap-2">
          <Building2 size={16} className="text-cobalt-blue" />
          <p className="text-sm font-semibold">{hospital?.name}</p>
        </div>
        <p className="mt-1 text-xs text-cool-grey">{hospital?.address}</p>
      </div>

      {appointment && (
        <div className="mt-4 rounded-2xl border border-cool-grey bg-pure-white p-5">
          <div className="flex items-center gap-2 text-secondary-text">
            <CalendarClock size={16} />
            <p className="text-xs font-semibold uppercase tracking-wide">Upcoming Appointment</p>
          </div>
          <p className="mt-2 text-sm font-semibold text-body-text">
            {appointment.date} at {appointment.time}
          </p>
        </div>
      )}

      {journey && (
        <button
          onClick={() => navigate("/patient/journey")}
          className="mt-4 block w-full rounded-2xl border border-cool-grey bg-pure-white p-5 text-left"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-secondary-text">
              <RouteIcon size={16} />
              <p className="text-xs font-semibold uppercase tracking-wide">Current Journey</p>
            </div>
            <StatusPill status={currentStage?.status ?? "pending"} labelOverride={journey.currentStageKey.replace("-", " ")} />
          </div>
          {currentStage?.pendingAction && (
            <p className="mt-2 text-sm text-body-text">{currentStage.pendingAction}</p>
          )}
        </button>
      )}

      <div className="mt-6 grid grid-cols-2 gap-3">
        <button
          onClick={() => navigate("/patient/navigation")}
          className="rounded-2xl border border-cool-grey bg-pure-white p-4 text-center"
        >
          <RouteIcon size={18} className="mx-auto text-cobalt-blue" />
          <p className="mt-2 text-xs font-semibold text-body-text">Navigate Hospital</p>
        </button>
        <button
          onClick={() => navigate("/patient/reception")}
          className="rounded-2xl border border-cool-grey bg-pure-white p-4 text-center"
        >
          <PhoneCall size={18} className="mx-auto text-cobalt-blue" />
          <p className="mt-2 text-xs font-semibold text-body-text">Contact Reception</p>
        </button>
      </div>

      {!appointment && !journey && (
        <div className="mt-8 text-center">
          <p className="text-sm text-secondary-text">No active appointment or journey found for this demo patient.</p>
          <PrimaryButton onClick={() => navigate("/patient/appointments")} className="mt-4">
            View Appointments
          </PrimaryButton>
        </div>
      )}
    </div>
  );
}
