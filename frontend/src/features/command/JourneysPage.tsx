import { LiveJourneysPanel } from "./LiveJourneysPanel";

export function JourneysPage() {
  return (
    <div>
      <h1 className="text-2xl font-semibold text-midnight-navy">Patient Journeys</h1>
      <p className="mt-1 text-sm text-secondary-text">Patients on site and the AirGents they've met. Updates live.</p>
      <div className="mt-6">
        <LiveJourneysPanel />
      </div>
    </div>
  );
}
