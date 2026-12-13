import { useAppStore } from "../../store/useAppStore";
import { AirGentIcon } from "../../components/ui/AirGentIcon";
import { DemoBadge } from "../../components/ui/Badges";
import type { AirGentId } from "../../models";

const STAGE_LABELS: Record<string, string> = {
  registration: "Registration",
  arrival: "Arrival",
  "check-in": "Check-in",
  consultation: "Consultation",
  diagnostics: "Diagnostics",
  billing: "Billing",
  "follow-up": "Follow-up",
};

export function PatientJourneyPage() {
  const session = useAppStore((s) => s.session);
  const journeys = useAppStore((s) => s.journeys);
  const journey = journeys.find((j) => j.patientId === session.activePatientId);

  if (!journey) {
    return (
      <div className="px-4 py-6">
        <h1 className="text-xl font-semibold text-midnight-navy">Your Journey</h1>
        <p className="mt-4 text-sm text-secondary-text">No active journey for this demo patient.</p>
      </div>
    );
  }

  return (
    <div className="px-4 py-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-midnight-navy">Your Journey</h1>
        <DemoBadge />
      </div>

      <div className="mt-6 space-y-3">
        {journey.stages.map((stage) => (
          <div
            key={stage.key}
            className={`flex items-center gap-3 rounded-2xl border p-4 ${
              stage.status === "active" ? "border-midnight-navy bg-midnight-navy/5" : "border-cool-grey bg-pure-white"
            }`}
          >
            <span
              className={`h-3 w-3 shrink-0 rounded-full ${
                stage.status === "completed"
                  ? "bg-cobalt-blue"
                  : stage.status === "active"
                    ? "bg-midnight-navy"
                    : stage.status === "escalated"
                      ? "bg-bright-red"
                      : "bg-cool-grey"
              }`}
            />
            <div className="flex-1">
              <p className="text-sm font-semibold text-body-text">{STAGE_LABELS[stage.key]}</p>
              {stage.pendingAction && <p className="text-xs text-secondary-text">{stage.pendingAction}</p>}
            </div>
            {stage.responsibleAgentId && <AirGentIcon agentId={stage.responsibleAgentId as AirGentId} size={24} />}
          </div>
        ))}
      </div>
    </div>
  );
}
