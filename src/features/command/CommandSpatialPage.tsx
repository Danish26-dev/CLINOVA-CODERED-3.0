import { useState } from "react";
import { Plus } from "lucide-react";
import { useSpatialStore } from "../../store/useSpatialStore";
import { FloorPlanEditor } from "../../components/spatial/FloorPlanEditor";
import { DemoBadge } from "../../components/ui/Badges";
import { PrimaryButton, SecondaryButton } from "../../components/ui/Form";

export function CommandSpatialPage() {
  const { buildings, activeFloorId, setActiveFloor, addFloor, computeReadiness, publishMap, publishedVersion } = useSpatialStore();
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const building = buildings[0];
  const readiness = computeReadiness();

  const handlePublish = () => {
    if (confirm(`Publish this map as version ${publishedVersion + 1}? This replaces the previously published version (v${publishedVersion}).`)) {
      publishMap();
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold text-midnight-navy">Spatial Studio</h1>
        <DemoBadge />
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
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
        <div className="flex items-center gap-2">
          <SecondaryButton onClick={() => setMode(mode === "edit" ? "preview" : "edit")}>
            {mode === "edit" ? "Preview" : "Back to Edit"}
          </SecondaryButton>
          <PrimaryButton onClick={handlePublish}>Publish Map (v{publishedVersion})</PrimaryButton>
        </div>
      </div>

      <div className="mt-6">
        {activeFloorId && <FloorPlanEditor floorId={activeFloorId} />}
      </div>

      <div className="mt-6 flex items-center gap-4 rounded-2xl border border-cool-grey bg-pure-white p-5">
        <span
          className={`text-2xl font-bold ${
            readiness.score >= 80 ? "text-cobalt-blue" : readiness.score >= 50 ? "text-midnight-navy" : "text-bright-red"
          }`}
        >
          {readiness.score}%
        </span>
        <div>
          <p className="text-sm font-semibold text-body-text">Spatial map readiness</p>
          <p className="text-xs text-secondary-text">
            {readiness.checks.filter((c) => c.passed).length} of {readiness.checks.length} checks passed
          </p>
        </div>
      </div>
    </div>
  );
}
