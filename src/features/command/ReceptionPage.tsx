import { useAppStore } from "../../store/useAppStore";
import { Card } from "../../components/ui/Form";
import { DemoBadge, ModeIndicator } from "../../components/ui/Badges";

export function ReceptionPage() {
  const { session, receptionConfigs } = useAppStore();
  const config = receptionConfigs.find((r) => r.hospitalId === session.activeHospitalId);

  if (!config) {
    return (
      <div>
        <h1 className="text-2xl font-semibold text-midnight-navy">Reception</h1>
        <p className="mt-2 text-secondary-text">No Reception configuration found for this hospital yet.</p>
      </div>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold text-midnight-navy">Reception</h1>
        <DemoBadge />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card>
          <p className="text-xs font-semibold uppercase tracking-wide text-secondary-text">Assistant Identity</p>
          <p className="mt-1 text-lg font-semibold text-body-text">{config.identityName}</p>
          <p className="mt-2 text-sm text-secondary-text">"{config.greeting}"</p>
        </Card>

        <Card>
          <p className="text-xs font-semibold uppercase tracking-wide text-secondary-text">Phone Number</p>
          <p className="font-mono-clinova mt-1 text-lg font-semibold text-body-text">
            {config.importedPhoneNumber || "NOT YET PROVISIONED"}
          </p>
          <div className="mt-2">
            <ModeIndicator connected={false} />
          </div>
        </Card>

        <Card>
          <p className="text-xs font-semibold uppercase tracking-wide text-secondary-text">Supported Languages</p>
          <div className="mt-2 flex gap-2">
            {config.supportedLanguages.map((l) => (
              <span key={l} className="rounded-full bg-cool-grey px-2.5 py-1 text-xs font-semibold text-body-text">
                {l.toUpperCase()}
              </span>
            ))}
          </div>
        </Card>

        <Card>
          <p className="text-xs font-semibold uppercase tracking-wide text-secondary-text">Integration Status</p>
          <p className="mt-1 text-sm text-body-text">
            {{
              "configured-in-vapi": "Configured in Vapi (frontend record)",
              "frontend-preview": "Frontend preview only",
              "backend-connection-pending": "Backend connection pending",
              "live-events-unavailable": "Live events unavailable",
            }[config.integrationStatus]}
          </p>
          {config.vapiAssistantId && (
            <p className="font-mono-clinova mt-1 text-xs text-secondary-text">{config.vapiAssistantId}</p>
          )}
        </Card>
      </div>

      <Card className="mt-6">
        <p className="text-sm font-semibold text-body-text">Recent Call Activity</p>
        <p className="mt-2 text-xs text-secondary-text">
          No backend event bridge is connected in this build. Visit Call Centre to simulate
          incoming calls and see activity update live.
        </p>
      </Card>
    </div>
  );
}
