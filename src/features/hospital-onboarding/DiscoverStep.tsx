import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { MapPin, Search, FilePenLine, Loader2, AlertCircle } from "lucide-react";
import { useOnboardingStore } from "../../store/useOnboardingStore";
import { useAppStore } from "../../store/useAppStore";
import { hospitalDiscoveryService, detectDuplicate, type DiscoveryResult } from "../../services/mock/hospitalDiscoveryService";
import { PrimaryButton, TextInput, Card } from "../../components/ui/Form";
import { ProvenanceTag } from "../../components/ui/Badges";

type Mode = "choose" | "location" | "search" | "manual";

export function DiscoverStep() {
  const navigate = useNavigate();
  const updateDraft = useOnboardingStore((s) => s.updateDraft);
  const hospitals = useAppStore((s) => s.hospitals);
  const [mode, setMode] = useState<Mode>("choose");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<DiscoveryResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);

  const selectResult = (r: DiscoveryResult) => {
    const isDup = detectDuplicate(r.name, r.coordinates, hospitals);
    if (isDup) {
      setDuplicateWarning(
        `"${r.name}" looks similar to a hospital already registered in this demonstration dataset. You can still continue — this is a duplicate check, not a hard block.`
      );
    } else {
      setDuplicateWarning(null);
    }
    updateDraft({
      discoverySource: mode === "location" ? "location" : "search",
      name: r.name,
      facilityType: r.facilityType,
      address: r.address,
      coordinates: r.coordinates,
      phone: r.phone ?? "",
      website: r.website ?? "",
      operatingHoursText: r.operatingHoursText,
      departments: r.departments.map((d, i) => ({ id: `disc-dept-${i}`, name: d, provenance: "publicly-discovered" as const })),
      doctors: r.doctors.map((d, i) => ({ id: `disc-doc-${i}`, name: d, specialty: "", departmentId: "", provenance: "publicly-discovered" as const })),
      provenance: "publicly-discovered",
    });
  };

  const handleLocation = () => {
    setMode("location");
    setLocationError(null);
    if (!("geolocation" in navigator)) {
      setLocationError("Location is not available in this browser.");
      return;
    }
    setLoading(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const c = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setCoords(c);
        const res = await hospitalDiscoveryService.searchNearby(c);
        setResults(res);
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        setLocationError(
          err.code === err.PERMISSION_DENIED
            ? "Location permission was denied. Try searching by name or enter details manually."
            : "Could not determine your location. Try searching by name or enter details manually."
        );
      }
    );
  };

  const handleSearch = async () => {
    setLoading(true);
    const res = await hospitalDiscoveryService.searchByName(query);
    setResults(res);
    setLoading(false);
  };

  const handleManual = () => {
    updateDraft({ discoverySource: "manual", provenance: "manually-entered" });
    navigate("/hospital/onboarding/verify");
  };

  const handleContinue = () => navigate("/hospital/onboarding/verify");

  return (
    <div>
      <h1 className="text-2xl font-semibold text-midnight-navy md:text-3xl">
        Let's bring your hospital into CLINOVA.
      </h1>
      <p className="mt-2 max-w-xl text-secondary-text">
        Choose how you'd like to start. Search results come from a demonstration dataset, not a
        live public directory.
      </p>

      {mode === "choose" && (
        <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <OptionCard icon={MapPin} title="Current Location" desc="Use your browser location to find nearby facilities." onClick={handleLocation} />
          <OptionCard icon={Search} title="Search by Name" desc="Look up your hospital or clinic by name." onClick={() => setMode("search")} />
          <OptionCard icon={FilePenLine} title="Manual Registration" desc="Enter your facility's details yourself." onClick={() => setMode("manual")} />
        </div>
      )}

      {mode === "location" && (
        <div className="mt-8">
          <button onClick={() => setMode("choose")} className="mb-4 text-sm text-cobalt-blue">
            ← Back
          </button>
          {loading && (
            <p className="flex items-center gap-2 text-sm text-secondary-text">
              <Loader2 size={16} className="animate-spin" /> Detecting your location…
            </p>
          )}
          {locationError && (
            <p className="flex items-center gap-2 rounded-xl bg-bright-red/10 p-4 text-sm text-bright-red">
              <AlertCircle size={16} /> {locationError}
            </p>
          )}
          {coords && (
            <p className="font-mono-clinova text-xs text-secondary-text">
              Detected: {coords.lat.toFixed(4)}, {coords.lng.toFixed(4)}
            </p>
          )}
          <ResultsList results={results} onSelect={selectResult} />
        </div>
      )}

      {mode === "search" && (
        <div className="mt-8">
          <button onClick={() => setMode("choose")} className="mb-4 text-sm text-cobalt-blue">
            ← Back
          </button>
          <div className="flex gap-3">
            <TextInput
              placeholder="Search hospital or clinic name…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleSearch()}
            />
            <PrimaryButton onClick={handleSearch}>
              {loading ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}
              Search
            </PrimaryButton>
          </div>
          <ResultsList results={results} onSelect={selectResult} />
        </div>
      )}

      {mode === "manual" && (
        <div className="mt-8">
          <button onClick={() => setMode("choose")} className="mb-4 text-sm text-cobalt-blue">
            ← Back
          </button>
          <Card>
            <p className="text-sm text-secondary-text">
              You'll enter all facility details manually on the next step. No existing record will
              be pre-filled.
            </p>
            <PrimaryButton onClick={handleManual} className="mt-4">
              Continue to Manual Registration
            </PrimaryButton>
          </Card>
        </div>
      )}

      {duplicateWarning && (
        <div className="mt-6 flex items-start gap-2 rounded-xl bg-bright-red/10 p-4 text-sm text-bright-red">
          <AlertCircle size={16} className="mt-0.5 shrink-0" />
          {duplicateWarning}
        </div>
      )}

      {(mode === "location" || mode === "search") && results.length > 0 && (
        <div className="mt-8 flex justify-end">
          <PrimaryButton onClick={handleContinue}>Continue to Verification</PrimaryButton>
        </div>
      )}
    </div>
  );
}

function OptionCard({
  icon: Icon,
  title,
  desc,
  onClick,
}: {
  icon: typeof MapPin;
  title: string;
  desc: string;
  onClick: () => void;
}) {
  return (
    <motion.button
      onClick={onClick}
      whileHover={{ y: -2 }}
      whileTap={{ scale: 0.98 }}
      className="rounded-2xl border border-cool-grey bg-pure-white p-6 text-left transition-colors hover:border-cobalt-blue"
    >
      <Icon size={22} className="text-cobalt-blue" />
      <p className="mt-3 text-sm font-semibold text-body-text">{title}</p>
      <p className="mt-1 text-xs leading-relaxed text-secondary-text">{desc}</p>
    </motion.button>
  );
}

function ResultsList({
  results,
  onSelect,
}: {
  results: DiscoveryResult[];
  onSelect: (r: DiscoveryResult) => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  if (results.length === 0) return null;
  return (
    <div className="mt-6 space-y-3">
      {results.map((r) => (
        <button
          key={r.id}
          onClick={() => {
            setSelectedId(r.id);
            onSelect(r);
          }}
          className={`block w-full rounded-2xl border p-5 text-left transition-colors ${
            selectedId === r.id ? "border-cobalt-blue bg-cobalt-blue/5" : "border-cool-grey bg-pure-white hover:border-cobalt-blue/50"
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-body-text">{r.name}</p>
              <p className="text-xs text-secondary-text">{r.address}</p>
            </div>
            <ProvenanceTag provenance={r.provenance} />
          </div>
          <div className="mt-3 flex flex-wrap gap-2 text-xs text-secondary-text">
            {r.phone && <span>{r.phone}</span>}
            <span>·</span>
            <span>{r.operatingHoursText}</span>
            {r.departments.length > 0 && (
              <>
                <span>·</span>
                <span>{r.departments.length} departments</span>
              </>
            )}
          </div>
        </button>
      ))}
    </div>
  );
}
