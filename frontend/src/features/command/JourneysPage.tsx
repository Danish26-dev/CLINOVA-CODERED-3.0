import { useAppStore } from "../../store/useAppStore";
import { StatusPill, DemoBadge } from "../../components/ui/Badges";
import { AirGentIcon } from "../../components/ui/AirGentIcon";
import type { AirGentId } from "../../models";
import { LiveJourneysPanel } from "./LiveJourneysPanel";

const STAGE_LABELS: Record<string, string> = {
  registration: "Registration",
  arrival: "Arrival",
  "check-in": "Check-in",
  consultation: "Consultation",
  diagnostics: "Diagnostics",
  billing: "Billing",
  "follow-up": "Follow-up",
};

export function JourneysPage() {
  const { session, journeys, patients, appointments } = useAppStore();
  const hospitalJourneys = journeys.filter((j) => j.hospitalId === session.activeHospitalId);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold text-midnight-navy">Patient Journeys</h1>
      </div>
      <div className="mt-6">
        <LiveJourneysPanel />
      </div>
      <div className="mt-10 flex flex-wrap items-center gap-2 border-t border-cool-grey pt-8">
        <p className="text-sm font-semibold text-body-text">Demonstration journeys</p>
        <DemoBadge label="Seeded Demo Patients" />
      </div>

      <div className="mt-6 space-y-4">
        {hospitalJourneys.map((journey) => {
          const patient = patients.find((p) => p.id === journey.patientId);
          const appointment = appointments.find((a) => a.id === journey.appointmentId);
          const currentStage = journey.stages.find((s) => s.key === journey.currentStageKey);
          return (
            <div key={journey.id} className="rounded-2xl border border-cool-grey bg-pure-white p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-body-text">{patient?.displayName ?? "Unknown patient"}</p>
                  <p className="text-xs text-secondary-text">
                    {appointment ? `Appointment ${appointment.date} ${appointment.time}` : "No linked appointment"}
                  </p>
                </div>
                <StatusPill status={currentStage?.status ?? "pending"} labelOverride={STAGE_LABELS[journey.currentStageKey]} />
              </div>

              <div className="mt-4 flex items-center gap-1 overflow-x-auto pb-1">
                {journey.stages.map((stage, i) => (
                  <div key={stage.key} className="flex items-center gap-1">
                    <div className="flex flex-col items-center gap-1">
                      <span
                        className={`h-2.5 w-2.5 rounded-full ${
                          stage.status === "completed"
                            ? "bg-cobalt-blue"
                            : stage.status === "active"
                              ? "bg-midnight-navy"
                              : stage.status === "escalated"
                                ? "bg-bright-red"
                                : "bg-cool-grey"
                        }`}
                      />
                      <span className="whitespace-nowrap text-[10px] text-secondary-text">{STAGE_LABELS[stage.key]}</span>
                    </div>
                    {i < journey.stages.length - 1 && <span className="mx-1 h-px w-6 bg-cool-grey" />}
                  </div>
                ))}
              </div>

              {currentStage?.pendingAction && (
                <p className="mt-3 flex items-center gap-2 text-xs text-secondary-text">
                  {currentStage.responsibleAgentId && (
                    <AirGentIcon agentId={currentStage.responsibleAgentId as AirGentId} size={18} />
                  )}
                  {currentStage.pendingAction}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
