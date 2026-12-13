import { useNavigate } from "react-router-dom";
import { CheckCircle2 } from "lucide-react";
import { useOnboardingStore, buildHospitalFromDraft } from "../../store/useOnboardingStore";
import { useAppStore } from "../../store/useAppStore";
import { useSpatialStore } from "../../store/useSpatialStore";
import { AirGentIcon } from "../../components/ui/AirGentIcon";
import { Card, PrimaryButton, SecondaryButton } from "../../components/ui/Form";
import type { AirGentId } from "../../models";

export function ReviewStep() {
  const navigate = useNavigate();
  const { draft, resetDraft } = useOnboardingStore();
  const { upsertHospital, upsertReceptionConfig, upsertAirGentDeployment, setActiveHospital } = useAppStore();
  const { computeReadiness } = useSpatialStore();
  const readiness = computeReadiness();

  const handleFinish = () => {
    const hospital = buildHospitalFromDraft(draft);
    upsertHospital(hospital);
    if (draft.reception) upsertReceptionConfig(draft.reception);
    draft.airGents.forEach((a) => upsertAirGentDeployment(a));
    setActiveHospital(hospital.id);
    resetDraft();
    navigate("/hospital/command");
  };

  return (
    <div>
      <h1 className="text-2xl font-semibold text-midnight-navy md:text-3xl">
        Review and activate CLINOVA.
      </h1>
      <p className="mt-2 max-w-xl text-secondary-text">
        Confirm everything below before entering CLINOVA Command. You can change any of this later.
      </p>

      <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card>
          <p className="text-xs font-semibold uppercase tracking-wide text-secondary-text">Hospital</p>
          <p className="mt-1 text-sm font-semibold text-body-text">{draft.name || "Unnamed facility"}</p>
          <p className="text-xs text-secondary-text">{draft.address}</p>
          <p className="font-mono-clinova mt-2 text-xs text-cobalt-blue">{draft.hospitalId}</p>
          <p className="mt-2 text-xs text-secondary-text">
            {draft.departments.length} departments · {draft.doctors.length} doctors ·{" "}
            {draft.buildingCount} building(s) · {draft.floorCount} floor(s)
          </p>
        </Card>

        <Card>
          <p className="text-xs font-semibold uppercase tracking-wide text-secondary-text">Reception</p>
          {draft.reception ? (
            <>
              <p className="mt-1 text-sm font-semibold text-body-text">{draft.reception.identityName}</p>
              <p className="text-xs text-secondary-text">
                Languages: {draft.reception.supportedLanguages.join(", ").toUpperCase()}
              </p>
              <p className="font-mono-clinova mt-2 text-xs text-secondary-text">
                {draft.reception.importedPhoneNumber || "NOT YET PROVISIONED"}
              </p>
            </>
          ) : (
            <p className="mt-1 text-sm text-secondary-text">Not configured yet.</p>
          )}
        </Card>

        <Card>
          <p className="text-xs font-semibold uppercase tracking-wide text-secondary-text">AirGents</p>
          <div className="mt-2 flex gap-2">
            {draft.airGents.map((a) => (
              <div key={a.agentId} className="flex flex-col items-center gap-1">
                <AirGentIcon agentId={a.agentId as AirGentId} size={28} />
                {a.enabled && <CheckCircle2 size={12} className="text-cobalt-blue" />}
              </div>
            ))}
          </div>
          <p className="mt-2 text-xs text-secondary-text">
            {draft.airGents.filter((a) => a.enabled).length} of 5 enabled
          </p>
        </Card>

        <Card>
          <p className="text-xs font-semibold uppercase tracking-wide text-secondary-text">Spatial Map</p>
          <p className="mt-1 text-sm font-semibold text-body-text">Readiness score: {readiness.score}%</p>
          <ul className="mt-2 space-y-1">
            {readiness.checks.map((c) => (
              <li key={c.label} className="flex items-center gap-2 text-xs text-secondary-text">
                <span className={`h-1.5 w-1.5 rounded-full ${c.passed ? "bg-cobalt-blue" : "bg-bright-red"}`} />
                {c.label}
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <div className="mt-8 flex justify-between">
        <SecondaryButton onClick={() => navigate("/hospital/onboarding/spatial")}>Back</SecondaryButton>
        <PrimaryButton onClick={handleFinish}>Enter CLINOVA Command</PrimaryButton>
      </div>
    </div>
  );
}
