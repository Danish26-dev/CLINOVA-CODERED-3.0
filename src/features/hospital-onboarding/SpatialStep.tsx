import { useNavigate } from "react-router-dom";
import { Plus } from "lucide-react";
import { useSpatialStore } from "../../store/useSpatialStore";
import { FloorPlanEditor } from "../../components/spatial/FloorPlanEditor";
import { PrimaryButton, SecondaryButton } from "../../components/ui/Form";

export function SpatialStep() {
  const navigate = useNavigate();
  const { buildings, activeFloorId, setActiveFloor, addFloor, computeReadiness } = useSpatialStore();

  const building = buildings[0];
  const readiness = computeReadiness();

  return (
    <div>
      <h1 className="text-2xl font-semibold text-midnight-navy md:text-3xl">
        Map your hospital. Give your AirGents spatial context.
      </h1>
      <p className="mt-2 max-w-xl text-secondary-text">
        This demonstration uses a single building with three floors. Upload a floor plan image,
        place waypoints and connect routes between them.
      </p>

      <div className="mt-6 flex flex-wrap items-center gap-2">
        {building?.floors.map((f) => (
          <button
            key={f.id}
            onClick={() => setActiveFloor(f.id)}
            className={`rounded-full border px-4 py-1.5 text-xs font-semibold transition-colors ${
              activeFloorId === f.id ? "border-midnight-navy bg-midnight-navy text-pure-white" : "border-cool-grey text-secondary-text"
            }`}
          >
            {f.name}
          </button>
        ))}
        <button
          onClick={() => building && addFloor(building.id, `Floor ${building.floors.length}`, building.floors.length)}
          className="inline-flex items-center gap-1 rounded-full border border-dashed border-cool-grey px-3 py-1.5 text-xs text-secondary-text"
        >
          <Plus size={12} /> Add floor
        </button>
      </div>

      <div className="mt-6">{activeFloorId && <FloorPlanEditor floorId={activeFloorId} />}</div>

      <div className="mt-6 rounded-2xl border border-cool-grey bg-pure-white p-5">
        <div className="flex items-center justify-between">
          <p className="text-sm font-semibold text-body-text">Spatial map readiness</p>
          <span
            className={`text-lg font-bold ${
              readiness.score >= 80 ? "text-cobalt-blue" : readiness.score >= 50 ? "text-midnight-navy" : "text-bright-red"
            }`}
          >
            {readiness.score}%
          </span>
        </div>
        <ul className="mt-3 space-y-1.5">
          {readiness.checks.map((c) => (
            <li key={c.label} className="flex items-center gap-2 text-xs">
              <span className={`h-1.5 w-1.5 rounded-full ${c.passed ? "bg-cobalt-blue" : "bg-bright-red"}`} />
              <span className={c.passed ? "text-body-text" : "text-secondary-text"}>{c.label}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="mt-8 flex justify-between">
        <SecondaryButton onClick={() => navigate("/hospital/onboarding/airgents")}>Back</SecondaryButton>
        <PrimaryButton onClick={() => navigate("/hospital/onboarding/review")}>
          Continue to Review
        </PrimaryButton>
      </div>
    </div>
  );
}
