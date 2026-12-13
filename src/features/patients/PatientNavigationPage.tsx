import { useState } from "react";
import { useSpatialStore } from "../../store/useSpatialStore";
import { DemoBadge } from "../../components/ui/Badges";
import { MapPin, Accessibility } from "lucide-react";

export function PatientNavigationPage() {
  const { buildings, nodes } = useSpatialStore();
  const [destinationId, setDestinationId] = useState<string | null>(null);

  const allDestinations = nodes.filter((n) => n.type !== "corridor");
  const destination = allDestinations.find((n) => n.id === destinationId);
  const floor = buildings.flatMap((b) => b.floors).find((f) => f.id === destination?.floorId);

  return (
    <div className="px-4 py-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-midnight-navy">Navigate</h1>
        <DemoBadge />
      </div>
      <p className="mt-2 text-sm text-secondary-text">
        Choose where you need to go. This uses the demonstration hospital spatial map — it does
        not provide live indoor positioning.
      </p>

      <div className="mt-5 grid grid-cols-2 gap-2">
        {allDestinations.map((n) => (
          <button
            key={n.id}
            onClick={() => setDestinationId(n.id)}
            className={`rounded-xl border p-3 text-left text-xs font-semibold transition-colors ${
              destinationId === n.id ? "border-cobalt-blue bg-cobalt-blue/10 text-cobalt-blue" : "border-cool-grey text-body-text"
            }`}
          >
            {n.label}
          </button>
        ))}
      </div>

      {destination && (
        <div className="mt-6 rounded-2xl border border-cool-grey bg-pure-white p-5">
          <div className="flex items-center gap-2">
            <MapPin size={16} className="text-cobalt-blue" />
            <p className="text-sm font-semibold text-body-text">{destination.label}</p>
          </div>
          <p className="mt-1 text-xs text-secondary-text">{floor?.name}</p>
          <div className="mt-3 flex items-center gap-2 text-xs text-secondary-text">
            <Accessibility size={14} />
            {destination.accessible ? "Accessible route available" : "Standard route"}
          </div>
          <p className="mt-3 text-xs text-secondary-text">
            Follow signage toward {floor?.name}, then to {destination.label}. Ask any CLINOVA
            kiosk or staff member for directions if needed.
          </p>
        </div>
      )}
    </div>
  );
}
