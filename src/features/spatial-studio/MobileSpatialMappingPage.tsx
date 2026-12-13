import { useParams } from "react-router-dom";
import { useEffect, useRef, useState } from "react";
import { Camera, MapPin, Check, AlertTriangle } from "lucide-react";
import { DemoBadge } from "../../components/ui/Badges";
import { PrimaryButton, SecondaryButton, TextInput } from "../../components/ui/Form";

interface ManualWaypoint {
  id: string;
  label: string;
}

/**
 * Mobile mapping PWA screen, opened via a shared /spatial-map/:mappingToken link
 * from the desktop Spatial Studio. This is a FRONTEND-ONLY demonstration:
 * - Camera preview uses the browser's getUserMedia API directly.
 * - Waypoints are placed and named manually — there is no AR tracking, no
 *   persistent spatial anchors and no real indoor positioning here.
 * - "Submission" writes to local state only; there is no backend to receive it.
 */
export function MobileSpatialMappingPage() {
  const { mappingToken } = useParams();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [cameraState, setCameraState] = useState<"idle" | "requesting" | "granted" | "denied" | "unavailable">("idle");
  const [waypoints, setWaypoints] = useState<ManualWaypoint[]>([]);
  const [newLabel, setNewLabel] = useState("");
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    return () => {
      const stream = videoRef.current?.srcObject as MediaStream | null;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const requestCamera = async () => {
    setCameraState("requesting");
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraState("unavailable");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      if (videoRef.current) videoRef.current.srcObject = stream;
      setCameraState("granted");
    } catch {
      setCameraState("denied");
    }
  };

  const addWaypoint = () => {
    if (!newLabel.trim()) return;
    setWaypoints((w) => [...w, { id: `${Date.now()}`, label: newLabel.trim() }]);
    setNewLabel("");
  };

  if (submitted) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-midnight-navy px-6 text-center text-soft-white">
        <Check size={32} className="text-cobalt-blue" />
        <p className="text-lg font-semibold">Mapping submitted</p>
        <p className="max-w-xs text-sm text-cool-grey">
          {waypoints.length} waypoints recorded for this demonstration mapping session. Return to
          the desktop Spatial Studio to continue editing.
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-soft-white px-4 py-6">
      <div className="flex items-center justify-between">
        <p className="font-heading text-lg font-bold text-midnight-navy">
          CLINOVA<span className="text-bright-red">.</span> Mapping
        </p>
        <DemoBadge label="Mapping Session" />
      </div>
      <p className="font-mono-clinova mt-1 text-[11px] text-secondary-text">Token: {mappingToken}</p>

      <div className="mt-5 rounded-2xl bg-bright-red/10 p-3 text-xs text-bright-red">
        This session uses manual waypoint placement only. It does not provide AR tracking,
        persistent spatial anchors or accurate indoor positioning.
      </div>

      {cameraState === "idle" && (
        <button
          onClick={requestCamera}
          className="mt-6 flex w-full flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-cool-grey py-12"
        >
          <Camera size={28} className="text-cobalt-blue" />
          <span className="text-sm font-semibold text-body-text">Enable camera preview</span>
        </button>
      )}

      {cameraState === "requesting" && (
        <p className="mt-6 text-center text-sm text-secondary-text">Requesting camera access…</p>
      )}

      {(cameraState === "denied" || cameraState === "unavailable") && (
        <div className="mt-6 flex items-center gap-2 rounded-2xl bg-cool-grey p-4 text-sm text-body-text">
          <AlertTriangle size={16} className="shrink-0 text-bright-red" />
          Camera access isn't available. Use manual waypoint placement below instead.
        </div>
      )}

      {cameraState === "granted" && (
        <video ref={videoRef} autoPlay playsInline muted className="mt-6 aspect-[3/4] w-full rounded-2xl bg-black object-cover" />
      )}

      <div className="mt-6">
        <p className="mb-2 text-sm font-semibold text-body-text">Add a waypoint</p>
        <div className="flex gap-2">
          <TextInput placeholder="e.g. Reception desk" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} />
          <SecondaryButton onClick={addWaypoint}>
            <MapPin size={14} /> Add
          </SecondaryButton>
        </div>
        <ul className="mt-3 space-y-1.5">
          {waypoints.map((w) => (
            <li key={w.id} className="rounded-xl bg-pure-white px-3 py-2 text-sm text-body-text shadow-sm">
              {w.label}
            </li>
          ))}
        </ul>
      </div>

      <PrimaryButton onClick={() => setSubmitted(true)} disabled={waypoints.length === 0} className="mt-6 w-full">
        Submit Mapping
      </PrimaryButton>
    </div>
  );
}
