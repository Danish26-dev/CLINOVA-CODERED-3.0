import { useNavigate } from "react-router-dom";
import { useAppStore } from "../../store/useAppStore";
import { DemoBadge, ModeIndicator } from "../../components/ui/Badges";
import { Card, SecondaryButton } from "../../components/ui/Form";

export function SettingsPage() {
  const navigate = useNavigate();
  const session = useAppStore((s) => s.session);
  const hospitals = useAppStore((s) => s.hospitals);
  const resetDemoData = useAppStore((s) => s.resetDemoData);
  const hospital = hospitals.find((h) => h.id === session.activeHospitalId);

  const handleReset = () => {
    if (confirm("Reset all demonstration data? This cannot be undone.")) {
      resetDemoData();
      navigate("/hospital/command");
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold text-midnight-navy">Settings</h1>
        <DemoBadge />
      </div>

      <div className="mt-6 space-y-4">
        <Card>
          <p className="text-sm font-semibold text-body-text">Hospital Settings</p>
          <p className="mt-1 text-xs text-secondary-text">
            {hospital?.name} — {hospital?.id}
          </p>
        </Card>

        <Card>
          <p className="text-sm font-semibold text-body-text">Integration Status</p>
          <div className="mt-2">
            <ModeIndicator connected={false} />
          </div>
          <p className="mt-2 text-xs text-secondary-text">
            No backend is connected in this frontend-only build. Vapi and Twilio integrations are
            represented through configuration previews and the call simulator only.
          </p>
        </Card>

        <Card>
          <p className="text-sm font-semibold text-body-text">Demo Mode Controls</p>
          <p className="mt-1 text-xs text-secondary-text">
            Reset restores the seeded demonstration hospital, AirGents, journeys, appointments and
            staff directory.
          </p>
          <SecondaryButton onClick={handleReset} className="mt-3 !border-bright-red !text-bright-red">
            Reset Demonstration Data
          </SecondaryButton>
        </Card>
      </div>
    </div>
  );
}
