import { useEffect, useRef, useState } from "react";
import { Camera, Check, MapPin, RotateCcw, Trash2 } from "lucide-react";
import { SpatialApiError, type Floor, type sessionApi } from "../../services/spatialApi";
import { QrImage } from "./QrTools";

type Api = ReturnType<typeof sessionApi>;

const ZONES: Array<[string, string]> = [
  ["ENTRANCE", "Main entrance"], ["RECEPTION", "Reception"], ["WAITING_AREA", "Waiting area"], ["CONSULTATION_ROOM", "Consultation room"], ["OPD", "OPD"],
  ["LABORATORY", "Laboratory"], ["RADIOLOGY", "Radiology"], ["PHARMACY", "Pharmacy"], ["BILLING", "Billing"], ["ELEVATOR", "Elevator"], ["STAIRS", "Stairs"],
  ["CORRIDOR", "Corridor"], ["EXIT", "Exit"], ["RESTRICTED", "Restricted area"], ["OTHER", "Other"],
];
const AIRGENTS = ["ARRIVA", "CONSULTA", "SERVIX", "CONTINUA", "NAVIX"];

type Gps = { state: "idle" | "requesting" | "captured" | "denied" | "unavailable" | "skipped"; lat?: number; lng?: number; accuracyM?: number };

export function QuickDeploy({ api, hospitalId, buildingId, buildingName, floor }: { api: Api; hospitalId: string; buildingId: string; buildingName: string; floor: Floor }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [gps, setGps] = useState<Gps>({ state: "idle" });
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [zone, setZone] = useState("OPD");
  const [agents, setAgents] = useState<string[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [status, setStatus] = useState<"idle" | "uploading" | "saving" | "saved" | "error">("idle");
  const [message, setMessage] = useState("");
  const [saved, setSaved] = useState<Array<{ name: string; qr: string }>>([]);

  useEffect(() => {
    if (!photo) return setPreview("");
    const u = URL.createObjectURL(photo);
    setPreview(u);
    return () => URL.revokeObjectURL(u);
  }, [photo]);

  const askGps = () => {
    if (!navigator.geolocation) return setGps({ state: "unavailable" });
    setGps({ state: "requesting" });
    navigator.geolocation.getCurrentPosition(
      (p) => setGps({ state: "captured", lat: p.coords.latitude, lng: p.coords.longitude, accuracyM: p.coords.accuracy }),
      (e) => setGps({ state: e.code === e.PERMISSION_DENIED ? "denied" : "unavailable" }),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    );
  };

  const canSave = name.trim().length > 0 && confirmed && status !== "uploading" && status !== "saving";

  const save = async () => {
    setMessage("");
    try {
      let assetId: string | undefined;
      if (photo) {
        setStatus("uploading");
        setProgress(0);
        const r = await api.uploadWithProgress({ hospitalId, buildingId, floorId: floor.id, kind: "LOCATION_PHOTO" }, photo, setProgress);
        assetId = r.asset.id;
      }
      setStatus("saving");
      const gpsStatus = gps.state === "captured" ? "CAPTURED" : gps.state === "denied" ? "DENIED" : gps.state === "unavailable" ? "UNAVAILABLE" : "SKIPPED";
      const r = await api.createLocation({
        hospitalId, buildingId, floorId: floor.id, name: name.trim(), description: description.trim() || undefined, zoneType: zone, assetId,
        gps: gps.state === "captured" ? { lat: gps.lat, lng: gps.lng, accuracyM: gps.accuracyM } : undefined, gpsStatus, locationConfirmed: true, airgents: agents,
      });
      setSaved((s) => [{ name: name.trim(), qr: r.qrPayload }, ...s]);
      setStatus("saved");
      setPhoto(null); setName(""); setDescription(""); setConfirmed(false); setAgents([]); setProgress(null);
    } catch (e) {
      setStatus("error");
      setMessage(e instanceof SpatialApiError ? e.message : "Could not save the location.");
    }
  };

  return (
    <div className="space-y-5 px-4 pb-24 pt-4">
      <div className="rounded-2xl bg-pure-white p-4 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-wide text-secondary-text">Location photo</p>
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" className="hidden" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
        {preview ? (
          <div className="mt-3">
            <img src={preview} alt="Captured location" className="max-h-72 w-full rounded-xl object-cover" />
            <div className="mt-2 flex gap-2">
              <button type="button" onClick={() => fileRef.current?.click()} className="flex flex-1 items-center justify-center gap-1 rounded-full border border-cool-grey py-2 text-sm"><RotateCcw size={14} /> Retake</button>
              <button type="button" onClick={() => setPhoto(null)} className="flex flex-1 items-center justify-center gap-1 rounded-full border border-cool-grey py-2 text-sm text-bright-red"><Trash2 size={14} /> Delete</button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => fileRef.current?.click()} className="mt-3 flex w-full flex-col items-center gap-2 rounded-xl border-2 border-dashed border-cool-grey py-10">
            <Camera className="text-cobalt-blue" /> <span className="text-sm font-semibold">Take a photograph</span>
            <span className="text-xs text-secondary-text">JPEG, PNG or WebP, up to 8 MB. Optional.</span>
          </button>
        )}
      </div>

      <div className="rounded-2xl bg-pure-white p-4 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-wide text-secondary-text">GPS (approximate, optional)</p>
        <p className="mt-1 text-xs text-secondary-text">GPS only records roughly where the building is. It cannot tell a room or a floor, so you confirm those below.</p>
        <button type="button" onClick={askGps} className="mt-2 inline-flex items-center gap-2 rounded-full border border-cool-grey px-4 py-2 text-sm"><MapPin size={14} /> {gps.state === "captured" ? "Refresh GPS" : "Share my location"}</button>
        <p className="mt-2 text-xs" role="status">
          {gps.state === "requesting" && "Waiting for the browser…"}
          {gps.state === "captured" && `Captured (accuracy about ${Math.round(gps.accuracyM ?? 0)} m). Stored as metadata only.`}
          {gps.state === "denied" && "Location permission was denied. You can continue without it."}
          {gps.state === "unavailable" && "Location is not available on this device. You can continue without it."}
        </p>
      </div>

      <div className="space-y-3 rounded-2xl bg-pure-white p-4 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-wide text-secondary-text">Location details</p>
        <label className="block text-sm">Name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="e.g. Cardiology OPD" className="mt-1 w-full rounded-xl border border-cool-grey px-3 py-2.5" />
        </label>
        <label className="block text-sm">Description
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} rows={2} className="mt-1 w-full rounded-xl border border-cool-grey px-3 py-2" />
        </label>
        <label className="block text-sm">Zone type
          <select value={zone} onChange={(e) => setZone(e.target.value)} className="mt-1 w-full rounded-xl border border-cool-grey bg-pure-white px-3 py-2.5">
            {ZONES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <fieldset>
          <legend className="text-sm">Assign AirGents</legend>
          <div className="mt-1 flex flex-wrap gap-2">
            {AIRGENTS.map((a) => (
              <label key={a} className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${agents.includes(a) ? "border-midnight-navy bg-midnight-navy text-pure-white" : "border-cool-grey"}`}>
                <input type="checkbox" className="sr-only" checked={agents.includes(a)} onChange={() => setAgents((x) => (x.includes(a) ? x.filter((y) => y !== a) : [...x, a]))} />{a}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="flex items-start gap-2 rounded-xl bg-soft-white p-3 text-sm">
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5" />
          <span>I am at this location, and it is on <strong>{floor.name}</strong> of <strong>{buildingName}</strong>.</span>
        </label>
        <p className="text-xs text-secondary-text">This creates a destination and a QR marker. Its exact position on the floor is placed afterwards in Spatial Studio.</p>
      </div>

      {status === "uploading" && progress !== null && (
        <div role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100} className="rounded-xl bg-pure-white p-3">
          <div className="h-2 overflow-hidden rounded-full bg-cool-grey"><div className="h-full bg-cobalt-blue transition-all" style={{ width: `${progress * 100}%` }} /></div>
          <p className="mt-1 text-xs text-secondary-text">Uploading photo… {Math.round(progress * 100)}%</p>
        </div>
      )}
      {status === "saving" && <p className="text-sm text-secondary-text" role="status">Saving location…</p>}
      {status === "error" && <p className="rounded-xl bg-bright-red/10 p-3 text-sm text-bright-red" role="alert">{message}</p>}

      <button type="button" disabled={!canSave} onClick={save} className="w-full rounded-full bg-midnight-navy py-3.5 text-sm font-semibold text-pure-white disabled:opacity-40">Save location</button>

      {saved.length > 0 && (
        <div className="space-y-3">
          <p className="flex items-center gap-2 text-sm font-semibold text-cobalt-blue"><Check size={16} /> {saved.length} location(s) saved</p>
          {saved.map((s, i) => (
            <div key={i} className="flex items-center gap-4 rounded-2xl bg-pure-white p-3 shadow-sm">
              <QrImage value={s.qr} size={96} />
              <div className="min-w-0 text-sm"><p className="font-semibold">{s.name}</p><p className="break-all text-[11px] text-secondary-text">{s.qr}</p><p className="mt-1 text-xs text-secondary-text">Print this QR and fix it at the location.</p></div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
