import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { AlertTriangle, Check, Eye, Redo2, Save, Send, Trash2, Undo2 } from "lucide-react";
import { SpatialApiError, type Floor, type NodeType, type sessionApi } from "../../services/spatialApi";
import type { CapabilityReport } from "./arCapabilities";
import { FloorCanvas, type CanvasPlan } from "./FloorCanvas";
import { QrImage, QrScanner } from "./QrTools";
import { arToFloor, floorToAr, fromPatch, initialState, localIssues, reduce, toPatch, type ArReference } from "./pencilModel";
import { startArSession, type ArController } from "./webxrSession";

type Api = ReturnType<typeof sessionApi>;
type Tool = "path" | "waypoint" | "destination" | "elevator" | "stairs" | "restricted" | "select";
type SaveState = "saved" | "dirty" | "saving" | "conflict" | "error";

const DEST_TYPES: Array<[NodeType, string]> = [
  ["RECEPTION", "Reception"], ["WAITING_AREA", "Waiting area"], ["CONSULTATION_ROOM", "Consultation room"], ["OPD", "OPD"], ["LABORATORY", "Laboratory"],
  ["RADIOLOGY", "Radiology"], ["PHARMACY", "Pharmacy"], ["BILLING", "Billing"], ["EMERGENCY", "Emergency"], ["RESTROOM", "Restroom"], ["ENTRANCE", "Main entrance"], ["EXIT", "Exit"], ["OTHER", "Other"],
];
const POINT_TYPES: NodeType[] = ["WAYPOINT", "JUNCTION", "DOOR", "TURN", "CORRIDOR"];
const AIRGENTS = ["ARRIVA", "CONSULTA", "SERVIX", "CONTINUA", "NAVIX"];

interface Props {
  api: Api;
  hospitalId: string;
  buildingId: string;
  floor: Floor;
  mapId: string;
  caps: CapabilityReport;
  planUrl: string | null;
  onSubmitted: (summary: { valid: boolean; errors: number; warnings: number }) => void;
}

export function PencilWorkspace({ api, hospitalId, buildingId, floor, mapId, caps, planUrl, onSubmitted }: Props) {
  const [s, dispatch] = useReducer(reduce, undefined, () => initialState());
  const [tool, setTool] = useState<Tool>("path");
  const [accessible, setAccessible] = useState(true);
  const [destType, setDestType] = useState<NodeType>("OPD");
  const [namingFor, setNamingFor] = useState<string | null>(null);
  const [destName, setDestName] = useState("");
  const [destAgents, setDestAgents] = useState<string[]>([]);
  const [sheet, setSheet] = useState<null | "qr" | "preview" | "submit" | "marker">(null);
  const [markerPayload, setMarkerPayload] = useState("");
  const [linkFrom, setLinkFrom] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [busy, setBusy] = useState(false);
  const [ghost, setGhost] = useState<{ nodes: Array<{ id: string; x: number; y: number; label: string }>; edges: Array<{ from: { x: number; y: number }; to: { x: number; y: number } }> }>({ nodes: [], edges: [] });
  const [plan, setPlan] = useState<CanvasPlan | null>(null);
  const [arActive, setArActive] = useState(false);
  const [arRef, setArRef] = useState<ArReference | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const ctl = useRef<ArController | null>(null);
  const revision = useRef(0);
  const loaded = useRef(false);
  const world = useRef(new Map<string, { x: number; y: number; z: number }>());
  const latest = useRef({ s, tool, accessible, destType, arRef });
  latest.current = { s, tool, accessible, destType, arRef };
  const localKey = `clinova-spatial-draft-${api.id}`;

  // ---- load: saved map context, plan image, draft (server first, then this device) ----
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const [ctxMap, sess] = await Promise.all([api.floorMap(floor.id), api.get()]);
        if (!live) return;
        const nodes = ctxMap.nodes.map((n) => ({ id: n.id, x: n.position.x, y: n.position.y, label: n.label }));
        const byId = new Map(ctxMap.nodes.map((n) => [n.id, n]));
        setGhost({ nodes, edges: ctxMap.edges.flatMap((e) => { const a = byId.get(e.fromNodeId), b = byId.get(e.toNodeId); return a && b ? [{ from: a.position, to: b.position }] : []; }) });
        if (sess.session.draft) {
          revision.current = sess.session.draft.revision;
          dispatch({ t: "load", doc: fromPatch(sess.session.draft.data) });
          setNote(`Resumed saved draft (revision ${revision.current}).`);
        } else {
          const raw = localStorage.getItem(localKey);
          if (raw) { try { dispatch({ t: "load", doc: JSON.parse(raw) }); setNote("Restored unsaved work from this phone."); setSaveState("dirty"); } catch { /* ignore */ } }
        }
      } catch (e) {
        setNote(e instanceof SpatialApiError ? e.message : "Could not load the map.");
      } finally {
        loaded.current = true;
      }
    })();
    return () => { live = false; };
  }, [api, floor.id, localKey]);

  useEffect(() => {
    if (!planUrl || !floor.plan?.metersPerPixel) return setPlan(null);
    setPlan({ url: planUrl, widthM: floor.plan.widthPx * floor.plan.metersPerPixel, heightM: floor.plan.heightPx * floor.plan.metersPerPixel });
  }, [planUrl, floor.plan]);

  // ---- autosave ----
  const saveNow = useCallback(async (): Promise<boolean> => {
    setSaveState("saving");
    try {
      const r = await api.saveDraft(revision.current, toPatch(latest.current.s.doc));
      revision.current = r.revision;
      localStorage.removeItem(localKey);
      setSaveState("saved");
      return true;
    } catch (e) {
      if (e instanceof SpatialApiError && e.status === 409) {
        setSaveState("conflict");
        setNote("This draft was changed on another device. Load the server copy to continue, or keep editing here and save again after loading.");
      } else {
        setSaveState("error");
        setNote(e instanceof SpatialApiError ? e.message : "Could not save. Your work is kept on this phone.");
      }
      localStorage.setItem(localKey, JSON.stringify(latest.current.s.doc));
      return false;
    }
  }, [api, localKey]);

  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) { firstRun.current = false; return; }
    if (!loaded.current) return;
    setSaveState((p) => (p === "conflict" ? p : "dirty"));
    localStorage.setItem(localKey, JSON.stringify(s.doc));
    const t = setTimeout(() => { if (saveStateRef.current !== "conflict") void saveNow(); }, 1800);
    return () => clearTimeout(t);
  }, [s.doc, saveNow, localKey]);
  const saveStateRef = useRef(saveState);
  saveStateRef.current = saveState;

  const loadServerDraft = async () => {
    const r = await api.get();
    if (r.session.draft) {
      revision.current = r.session.draft.revision;
      dispatch({ t: "load", doc: fromPatch(r.session.draft.data) });
      setSaveState("saved");
      setNote("Loaded the server draft.");
    }
  };

  // ---- placing points ----
  const place = useCallback((x: number, y: number, anchorId?: string, worldPos?: { x: number; y: number; z: number }) => {
    const { tool: t, accessible: acc, destType: dt } = latest.current;
    if (t === "select") return;
    const type: NodeType = t === "elevator" ? "ELEVATOR" : t === "stairs" ? "STAIRS" : t === "destination" ? dt : t === "restricted" ? "RESTRICTED" : "WAYPOINT";
    const id = `wp${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    dispatch({ t: "addPoint", id, floorId: floor.id, x, y, type, connect: t !== "waypoint", accessible: acc, restricted: t === "restricted", anchorId });
    if (worldPos) world.current.set(id, worldPos);
    if (t === "destination") { setNamingFor(id); setDestName(""); setDestAgents([]); }
  }, [floor.id]);

  const onTap = (x: number, y: number) => {
    if (arActive) return;
    place(x, y);
  };

  const onSelect = (id: string | null) => {
    if (linkFrom && id && id !== linkFrom && s.doc.nodes.some((n) => n.id === id)) {
      dispatch({ t: "connect", from: linkFrom, to: id, accessible, restricted: false });
      setLinkFrom(null);
      return;
    }
    dispatch({ t: "select", id });
  };

  // ---- AR ----
  const refreshAr = useCallback((doc = latest.current.s.doc, selected = latest.current.s.selected) => {
    // With a reference, every saved point on this floor is redrawn from its floor-relative position, so a path
    // mapped earlier (or on another phone) reappears in the right place after the marker is scanned again.
    const ref = latest.current.arRef;
    const ids = doc.nodes.filter((n) => n.floorId === floor.id && (ref || world.current.has(n.id)));
    const index = new Map(ids.map((n, i) => [n.id, i]));
    const place3d = (n: (typeof ids)[number]) => {
      if (ref) {
        const w = floorToAr(ref, n.x, n.y);
        return { x: w.x, y: ref.worldY ?? -1.4, z: w.z };
      }
      return world.current.get(n.id)!;
    };
    ctl.current?.setScene(
      ids.map((n) => ({ ...place3d(n), color: n.restricted ? 0xde1110 : n.type === "WAYPOINT" ? 0x255dce : 0x021861, selected: n.id === selected })),
      doc.edges.flatMap((e) => (index.has(e.from) && index.has(e.to) ? [[index.get(e.from)!, index.get(e.to)!] as [number, number]] : [])),
    );
  }, []);
  useEffect(() => { if (arActive) refreshAr(s.doc, s.selected); }, [s.doc, s.selected, arActive, arRef, refreshAr]);

  const startAr = async () => {
    setNote("");
    try {
      ctl.current = await startArSession({
        overlay: rootRef.current!,
        onStatus: setNote,
        onEnd: () => { setArActive(false); ctl.current = null; },
        onPlace: (p) => {
          const ref = latest.current.arRef;
          if (!ref) { setNote("Set a reference first: scan a QR marker or use this spot as the origin."); return; }
          const f = arToFloor(ref, p.worldX, p.worldZ);
          place(f.x, f.y, undefined, { x: p.worldX, y: p.worldY, z: p.worldZ });
        },
      });
      setArActive(true);
      setSheet(null);
      setNote("AR started. Point the camera at the floor until the blue ring appears, then tap to place a point.");
    } catch (e) {
      setNote(`${e instanceof Error ? e.message : "AR could not start."} Floor plan mode is still available.`);
    }
  };

  const useAsOrigin = () => {
    const v = ctl.current?.viewer();
    if (!v) { setNote("Hold the phone steady for a moment so tracking can start, then try again."); return; }
    setArRef({ floorX: 0, floorY: 0, headingDeg: 0, worldX: v.x, worldZ: v.z, worldY: v.floorY, yawRad: v.yawRad, source: "MANUAL_ORIGIN" });
    setNote("Origin set here, facing north. This is not tied to a physical marker, so the route cannot be re-found later. Add a QR anchor.");
  };

  // ---- QR anchors ----
  const onQr = async (payload: string) => {
    setSheet(null);
    setBusy(true);
    try {
      const { anchor } = await api.resolveAnchor(payload);
      if (anchor.floorId !== floor.id) throw new SpatialApiError(422, "wrong_floor", "That marker belongs to a different floor than this mapping link.");
      if (!anchor.transform) throw new SpatialApiError(422, "no_pose", "That marker identifies the floor but has no position yet. Place it in Spatial Studio first.");
      if (arActive) {
        const v = ctl.current?.viewer();
        if (!v) throw new SpatialApiError(0, "no_tracking", "AR tracking has not started yet. Hold steady and try again.");
        setArRef({ floorX: anchor.transform.x, floorY: anchor.transform.y, headingDeg: anchor.transform.headingDeg, worldX: v.x, worldZ: v.z, worldY: v.floorY, yawRad: v.yawRad, source: "QR_ANCHOR" });
        setNote(`Reference set from "${anchor.label}". Stand at the marker facing ${Math.round(anchor.transform.headingDeg)}° (clockwise from north) when you scan.`);
      } else {
        dispatch({ t: "addPoint", floorId: floor.id, x: anchor.transform.x, y: anchor.transform.y, type: "WAYPOINT", label: anchor.label, connect: true, accessible, restricted: false, anchorId: anchor.anchorId });
        setNote(`Added "${anchor.label}" from its QR marker.`);
      }
    } catch (e) {
      setNote(e instanceof SpatialApiError && e.status === 410 ? `${e.message}` : e instanceof SpatialApiError ? e.message : "Could not resolve that marker.");
    } finally {
      setBusy(false);
    }
  };

  const createMarker = async () => {
    const n = s.doc.nodes.find((x) => x.id === s.selected);
    if (!n) return;
    setBusy(true);
    try {
      const r = await api.createAnchor({ hospitalId, buildingId, floorId: floor.id, mapId, type: "QR", label: `${n.label || n.type} marker`, transform: { x: n.x, y: n.y, headingDeg: 0 } });
      dispatch({ t: "setAnchor", id: n.id, anchorId: r.anchor.id });
      setMarkerPayload(r.qrPayload ?? "");
      setSheet("marker");
    } catch (e) {
      setNote(e instanceof SpatialApiError ? e.message : "Could not create the marker.");
    } finally { setBusy(false); }
  };

  const issues = useMemo(() => localIssues(s.doc), [s.doc]);
  const selectedNode = s.doc.nodes.find((n) => n.id === s.selected);
  const selectedEdge = s.doc.edges.find((e) => e.id === s.selected);

  const submit = async () => {
    setBusy(true);
    try {
      if (!(await saveNow())) return;
      const r = await api.submit();
      onSubmitted({ valid: r.validation.valid, errors: r.validation.errors, warnings: r.validation.warnings });
    } catch (e) {
      setNote(e instanceof SpatialApiError ? e.message : "Submit failed.");
    } finally { setBusy(false); }
  };

  const toolBtn = (t: Tool, label: string) => (
    <button key={t} type="button" onClick={() => { if (tool === t) dispatch({ t: "endPath" }); setTool(t); setLinkFrom(null); }} aria-pressed={tool === t}
      className={`min-h-11 shrink-0 rounded-full px-4 text-xs font-bold tracking-wide ${tool === t ? "bg-midnight-navy text-pure-white" : "bg-pure-white text-body-text"}`}>{label}</button>
  );
  const act = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-bold disabled:opacity-35";

  return (
    <div ref={rootRef} className={`flex min-h-dvh flex-col ${arActive ? "bg-transparent" : "bg-soft-white"}`}>
      <header className={`flex items-center justify-between px-4 py-2 text-xs ${arActive ? "bg-midnight-navy/80 text-pure-white" : "bg-midnight-navy text-pure-white"}`}>
        <span className="font-semibold">{floor.name} · {caps.mode === "WEBXR_AR" ? "AR available" : "Floor plan mode"}</span>
        <span role="status" aria-live="polite">{{ saved: "Saved", dirty: "Unsaved", saving: "Saving…", conflict: "Conflict", error: "Not saved" }[saveState]}</span>
      </header>

      {note && <p className="mx-3 mt-2 rounded-xl bg-pure-white/95 p-2.5 text-xs text-body-text shadow" role="status">{note}</p>}
      {saveState === "conflict" && <button type="button" onClick={loadServerDraft} className="mx-3 mt-2 rounded-full bg-bright-red py-2 text-xs font-bold text-pure-white">Load the server draft</button>}

      {caps.mode === "FLOOR_PLAN" && !arActive && (
        <p className="mx-3 mt-2 flex gap-2 rounded-xl bg-bright-red/10 p-2.5 text-xs text-bright-red"><AlertTriangle size={14} className="mt-0.5 shrink-0" />
          {caps.notes.filter((n) => !n.startsWith("No camera")).join(" ")}</p>
      )}

      {!arActive && (
        <div className="mt-2 flex-1 px-3">
          <FloorCanvas
            nodes={s.doc.nodes} edges={s.doc.edges} destinations={s.doc.destinations}
            ghostNodes={ghost.nodes} ghostEdges={ghost.edges} plan={plan}
            selected={s.selected} cursor={s.cursor} onTap={tool === "select" ? undefined : onTap} onSelect={onSelect} height="52dvh"
          />
          <p className="mt-1 text-[11px] text-secondary-text">Tap the active tool again to start a separate path. Grey points are already saved on this floor. {plan ? "Floor plan scale is calibrated." : "No calibrated floor plan: points use a floor-relative metre grid (origin 0,0)."}</p>
        </div>
      )}
      {arActive && <div className="flex-1" />}

      {arActive && !arRef && (
        <div className="m-3 space-y-2 rounded-2xl bg-pure-white p-3 text-xs shadow">
          <p className="font-semibold">Set a reference before drawing</p>
          <p>Stand at a QR marker and scan it, so the path is tied to a real place. Or use this spot as a temporary origin.</p>
          <div className="flex gap-2">
            <button type="button" className={`${act} flex-1 bg-midnight-navy text-pure-white`} onClick={() => setSheet("qr")}>Scan QR marker</button>
            <button type="button" className={`${act} flex-1 border border-cool-grey`} onClick={useAsOrigin}>Use this spot</button>
          </div>
        </div>
      )}
      {arActive && arRef && <p className="mx-3 rounded-xl bg-pure-white/90 p-2 text-[11px]">Reference: {arRef.source === "QR_ANCHOR" ? "QR marker (persistent)" : "temporary origin (not persistent)"}. Saved points are redrawn from their floor position. How well they line up depends on how accurately you stood and faced at the marker; no accuracy figure is promised.</p>}

      {selectedNode && (
        <div className="m-3 space-y-2 rounded-2xl bg-pure-white p-3 text-xs shadow">
          <div className="flex gap-2">
            <input aria-label="Point label" value={selectedNode.label} onChange={(e) => dispatch({ t: "label", id: selectedNode.id, label: e.target.value })} placeholder="Label" className="min-w-0 flex-1 rounded-lg border border-cool-grey px-2 py-2" />
            <select aria-label="Point type" value={selectedNode.type} onChange={(e) => dispatch({ t: "setType", id: selectedNode.id, type: e.target.value as NodeType })} className="rounded-lg border border-cool-grey bg-pure-white px-2">
              {[...POINT_TYPES, "ELEVATOR", "STAIRS", "RAMP", "RESTRICTED", ...DEST_TYPES.map((d) => d[0])].filter((v, i, a) => a.indexOf(v) === i).map((t) => <option key={t} value={t}>{t.replace(/_/g, " ").toLowerCase()}</option>)}
            </select>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={`${act} border border-cool-grey`} onClick={() => setLinkFrom(selectedNode.id)}>{linkFrom ? "Tap another point…" : "Link to…"}</button>
            <button type="button" className={`${act} border border-cool-grey`} onClick={() => dispatch({ t: "toggleRestricted", id: selectedNode.id })}>{selectedNode.restricted ? "Unrestrict" : "Restrict"}</button>
            <button type="button" className={`${act} border border-cool-grey`} disabled={busy} onClick={createMarker}>Create QR marker</button>
            <span className="self-center text-secondary-text">{selectedNode.x.toFixed(1)}, {selectedNode.y.toFixed(1)} m{selectedNode.anchorId ? " · anchored" : ""}</span>
          </div>
        </div>
      )}
      {selectedEdge && <p className="mx-3 mt-2 rounded-xl bg-pure-white p-2 text-xs shadow">Segment selected: {selectedEdge.accessible ? "accessible" : "not accessible"}{selectedEdge.restricted ? ", restricted" : ""}. Use Delete to remove it.</p>}

      {namingFor && (
        <div className="m-3 space-y-2 rounded-2xl bg-pure-white p-3 text-xs shadow">
          <p className="font-semibold">Name this destination</p>
          <input autoFocus value={destName} onChange={(e) => setDestName(e.target.value)} placeholder="e.g. Cardiology OPD" className="w-full rounded-lg border border-cool-grey px-3 py-2.5 text-sm" />
          <div className="flex flex-wrap gap-1.5">{AIRGENTS.map((a) => (
            <button key={a} type="button" aria-pressed={destAgents.includes(a)} onClick={() => setDestAgents((x) => (x.includes(a) ? x.filter((y) => y !== a) : [...x, a]))} className={`rounded-full border px-3 py-1.5 font-semibold ${destAgents.includes(a) ? "border-midnight-navy bg-midnight-navy text-pure-white" : "border-cool-grey"}`}>{a}</button>
          ))}</div>
          <div className="flex gap-2">
            <button type="button" disabled={!destName.trim()} className={`${act} flex-1 bg-midnight-navy text-pure-white`} onClick={() => { dispatch({ t: "label", id: namingFor, label: destName.trim() }); dispatch({ t: "addDestination", nodeId: namingFor, name: destName.trim(), airgents: destAgents }); setNamingFor(null); }}>Save destination</button>
            <button type="button" className={`${act} border border-cool-grey`} onClick={() => { dispatch({ t: "delete", id: namingFor }); setNamingFor(null); }}>Cancel</button>
          </div>
        </div>
      )}

      {sheet === "qr" && <div className="m-3"><QrScanner supported={caps.qrScan} onCode={onQr} onCancel={() => setSheet(null)} /></div>}
      {sheet === "marker" && (
        <div className="m-3 space-y-2 rounded-2xl bg-pure-white p-3 text-center text-xs shadow">
          <p className="font-semibold">QR marker created. Print it and fix it at this spot.</p>
          <div className="flex justify-center"><QrImage value={markerPayload} size={200} /></div>
          <p className="break-all text-secondary-text">{markerPayload}</p>
          <button type="button" className={`${act} border border-cool-grey`} onClick={() => setSheet(null)}>Done</button>
        </div>
      )}
      {sheet === "preview" && (
        <div className="m-3 space-y-2 rounded-2xl bg-pure-white p-3 text-xs shadow">
          <p className="font-semibold">Preview</p>
          <p>{s.doc.nodes.length} points · {s.doc.edges.length} segments · {s.doc.destinations.length} destinations</p>
          {issues.length === 0 ? <p className="flex items-center gap-1 text-cobalt-blue"><Check size={14} /> Everything is connected. The service runs the full validation when you submit.</p> : issues.map((m) => <p key={m} className="text-bright-red">• {m}</p>)}
          <button type="button" className={`${act} border border-cool-grey`} onClick={() => setSheet(null)}>Close</button>
        </div>
      )}
      {sheet === "submit" && (
        <div className="m-3 space-y-2 rounded-2xl bg-pure-white p-3 text-xs shadow">
          <p className="font-semibold">Submit this mapping for review?</p>
          <p>It goes to Spatial Studio, where an administrator validates and publishes it. Nothing reaches patients until then.</p>
          {issues.map((m) => <p key={m} className="text-bright-red">• {m}</p>)}
          <div className="flex gap-2">
            <button type="button" disabled={busy || s.doc.nodes.length === 0} className={`${act} flex-1 bg-midnight-navy text-pure-white`} onClick={submit}>{busy ? "Submitting…" : "Submit mapping"}</button>
            <button type="button" className={`${act} border border-cool-grey`} onClick={() => setSheet(null)}>Not yet</button>
          </div>
        </div>
      )}

      <footer className={`sticky bottom-0 mt-auto space-y-2 px-3 pb-3 pt-2 ${arActive ? "" : "bg-soft-white/95"}`}>
        <div className="flex gap-2 overflow-x-auto pb-1" role="toolbar" aria-label="Mapping tools">
          {caps.mode === "WEBXR_AR" && !arActive && <button type="button" onClick={startAr} className="min-h-11 shrink-0 rounded-full bg-cobalt-blue px-4 text-xs font-bold text-pure-white">START MAPPING (AR)</button>}
          {arActive && <button type="button" onClick={() => ctl.current?.end()} className="min-h-11 shrink-0 rounded-full bg-bright-red px-4 text-xs font-bold text-pure-white">STOP AR</button>}
          {toolBtn("path", "DRAW PATH")}
          {toolBtn("waypoint", "ADD WAYPOINT")}
          {toolBtn("destination", "ADD DESTINATION")}
          <button type="button" onClick={() => setSheet("qr")} className="min-h-11 shrink-0 rounded-full bg-pure-white px-4 text-xs font-bold">ADD QR ANCHOR</button>
          {toolBtn("elevator", "ADD ELEVATOR")}
          {toolBtn("stairs", "ADD STAIRS")}
          <button type="button" aria-pressed={accessible} onClick={() => setAccessible((a) => !a)} className={`min-h-11 shrink-0 rounded-full px-4 text-xs font-bold ${accessible ? "bg-cobalt-blue text-pure-white" : "bg-pure-white"}`}>{accessible ? "ACCESSIBLE ROUTE: ON" : "ACCESSIBLE ROUTE: OFF"}</button>
          {toolBtn("restricted", "ADD RESTRICTED ZONE")}
          {toolBtn("select", "SELECT")}
        </div>
        {tool === "destination" && (
          <select aria-label="Destination type" value={destType} onChange={(e) => setDestType(e.target.value as NodeType)} className="w-full rounded-xl border border-cool-grey bg-pure-white px-3 py-2 text-sm">
            {DEST_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        )}
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" className={`${act} bg-pure-white`} disabled={s.past.length === 0} onClick={() => dispatch({ t: "undo" })}><Undo2 size={14} /> UNDO</button>
          <button type="button" className={`${act} bg-pure-white`} disabled={s.future.length === 0} onClick={() => dispatch({ t: "redo" })}><Redo2 size={14} /> REDO</button>
          <button type="button" className={`${act} bg-pure-white text-bright-red`} disabled={!s.selected} onClick={() => s.selected && dispatch({ t: "delete", id: s.selected })}><Trash2 size={14} /> DELETE</button>
          <button type="button" className={`${act} bg-pure-white`} onClick={() => setSheet("preview")}><Eye size={14} /> PREVIEW</button>
          <button type="button" className={`${act} bg-pure-white`} disabled={saveState === "saving"} onClick={() => void saveNow()}><Save size={14} /> SAVE DRAFT</button>
          <button type="button" className={`${act} bg-midnight-navy text-pure-white`} onClick={() => setSheet("submit")}><Send size={14} /> SUBMIT MAPPING</button>
        </div>
      </footer>
    </div>
  );
}
