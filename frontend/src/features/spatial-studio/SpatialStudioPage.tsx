import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Copy, Link2, RefreshCw, Trash2, Upload } from "lucide-react";
import {
  SpatialApiError, getSpatialKey, setSpatialKey, spatialApi, spatialBaseUrl,
  type Building, type Floor, type GAnchor, type Graph, type NodeType, type RouteResult, type SessionSummary, type ValidationIssue, type ValidationReport, type VersionMeta,
} from "../../services/spatialApi";
import { Card, FormField, PrimaryButton, SecondaryButton, SelectInput, TextInput } from "../../components/ui/Form";
import { FloorCanvas, type CanvasPlan } from "./FloorCanvas";
import { useConfirm } from "./ConfirmDialog";
import { QrImage } from "./QrTools";
import type { PDest, PEdge, PNode } from "./pencilModel";

type Tab = "map" | "sessions" | "review" | "simulate" | "anchors";
const NODE_TYPES: NodeType[] = ["WAYPOINT", "JUNCTION", "DOOR", "TURN", "CORRIDOR", "ENTRANCE", "EXIT", "RECEPTION", "WAITING_AREA", "CONSULTATION_ROOM", "OPD", "LABORATORY", "RADIOLOGY", "PHARMACY", "BILLING", "EMERGENCY", "RESTROOM", "ELEVATOR", "STAIRS", "RAMP", "RESTRICTED", "OTHER"];
const AIRGENTS = ["ARRIVA", "CONSULTA", "SERVIX", "CONTINUA", "NAVIX"];
const errMsg = (e: unknown) => (e instanceof SpatialApiError ? e.message : e instanceof Error ? e.message : "Unexpected error");

export function SpatialStudioPage() {
  const [hospitalId, setHospitalId] = useState(() => localStorage.getItem("clinova-spatial-hospital") || "SPATIAL-DEMO-HOSPITAL");
  const [key, setKey] = useState(getSpatialKey());
  const [connected, setConnected] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [buildings, setBuildings] = useState<Building[]>([]);
  const [buildingId, setBuildingId] = useState("");
  const [floors, setFloors] = useState<Floor[]>([]);
  const [floorId, setFloorId] = useState("");
  const [graph, setGraph] = useState<Graph | null>(null);
  const [tab, setTab] = useState<Tab>("map");
  const [busy, setBusy] = useState(false);
  const [me, setMe] = useState<{ role: string | null; hospitalIds: string[] | "*" } | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [switchTick, setSwitchTick] = useState(0);

  const say = (kind: "ok" | "err", text: string) => setMsg({ kind, text });
  const run = async <T,>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> => {
    setBusy(true);
    try {
      const r = await fn();
      if (ok) say("ok", ok);
      return r;
    } catch (e) {
      say("err", errMsg(e));
    } finally { setBusy(false); }
  };

  const loadBuildings = useCallback(async () => {
    const who = await spatialApi.me();
    setMe({ role: who.role, hospitalIds: who.hospitalIds });
    const r = await spatialApi.buildings(hospitalId);
    setBuildings(r.buildings);
    setConnected(true);
    setBuildingId((b) => (r.buildings.some((x) => x.id === b) ? b : r.buildings[0]?.id ?? ""));
  }, [hospitalId]);

  const loadFloors = useCallback(async () => {
    if (!buildingId) { setFloors([]); setGraph(null); return; }
    const [f, m] = await Promise.all([spatialApi.floors(buildingId), spatialApi.ensureMap(hospitalId, buildingId)]);
    setFloors(f.floors);
    setFloorId((x) => (f.floors.some((y) => y.id === x) ? x : f.floors[0]?.id ?? ""));
    setGraph(await spatialApi.graph(m.map.id));
  }, [buildingId, hospitalId]);

  const reloadGraph = useCallback(async () => { if (graph) setGraph(await spatialApi.graph(graph.map.id)); }, [graph]);

  useEffect(() => { if (key) void run(loadBuildings); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (switchTick > 0) { setGraph(null); setFloors([]); void run(loadBuildings); } }, [switchTick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (connected) void run(loadFloors); }, [buildingId, connected]); // eslint-disable-line react-hooks/exhaustive-deps

  const connect = () => {
    setSpatialKey(key.trim());
    localStorage.setItem("clinova-spatial-hospital", hospitalId.trim());
    void run(loadBuildings, "Connected to the spatial service.");
  };

  const floor = floors.find((f) => f.id === floorId);

  /** Jump from a validation message to the thing it is about. */
  const goTo = (issue: ValidationIssue) => {
    if (!graph) return;
    const nodeId = issue.nodeId ?? graph.destinations.find((d) => d.id === issue.destinationId)?.nodeId ?? graph.edges.find((e) => e.id === issue.edgeId)?.fromNodeId;
    const n = graph.nodes.find((x) => x.id === nodeId);
    if (!n) return;
    setFloorId(n.floorId);
    setFocus(issue.edgeId ?? n.id);
    setTab("map");
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-midnight-navy">Spatial Studio</h1>
          <p className="text-sm text-secondary-text">Map the hospital once. Publish routes NAVIX can use. Service: <span className="font-mono text-xs">{spatialBaseUrl}</span></p>
        </div>
      </div>

      <Card>
        <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
          {me && Array.isArray(me.hospitalIds) && me.hospitalIds.length > 1 ? (
            <FormField label="Hospital" hint={`Signed in as ${me.role ?? "mapper"}. Your key covers ${me.hospitalIds.length} hospitals.`}>
              <SelectInput value={hospitalId} onChange={(e) => { setHospitalId(e.target.value); localStorage.setItem("clinova-spatial-hospital", e.target.value); setSwitchTick((t) => t + 1); }}>
                {me.hospitalIds.map((h) => <option key={h} value={h}>{h}</option>)}
              </SelectInput>
            </FormField>
          ) : (
            <FormField label="Hospital ID" hint={me ? `Signed in as ${me.role ?? "mapper"}.` : undefined}><TextInput value={hospitalId} onChange={(e) => setHospitalId(e.target.value)} /></FormField>
          )}
          <FormField label="Spatial service key" hint="Held for this browser tab only. Issued by your CLINOVA administrator."><TextInput type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder="spatial API key" /></FormField>
          <PrimaryButton onClick={connect} disabled={!key.trim() || !hospitalId.trim()}>{connected ? "Reconnect" : "Connect"}</PrimaryButton>
        </div>
        {msg && <p role={msg.kind === "err" ? "alert" : "status"} className={`mt-3 text-sm ${msg.kind === "ok" ? "text-cobalt-blue" : "text-bright-red"}`}>{msg.text}</p>}
        {me && (me.role === "viewer" || me.role === "service") && <p className="mt-2 rounded-xl bg-soft-white p-2.5 text-xs text-secondary-text">This key is read-only{me.role === "service" ? " (routing key)" : ""}. Editing, publishing and mapping links will be refused by the service.</p>}
      </Card>

      {connected && (
        <>
          <Card>
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <FormField label="Building">
                  <SelectInput value={buildingId} onChange={(e) => setBuildingId(e.target.value)}>
                    {buildings.length === 0 && <option value="">No buildings yet</option>}
                    {buildings.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </SelectInput>
                </FormField>
                <NewBuilding onCreate={(name) => run(async () => { const r = await spatialApi.createBuilding(hospitalId, name); await loadBuildings(); setBuildingId(r.building.id); }, "Building created.")} />
              </div>
              <div>
                <p className="mb-1.5 text-sm font-medium text-body-text">Floor</p>
                <div className="flex flex-wrap gap-2">
                  {floors.map((f) => (
                    <button key={f.id} type="button" onClick={() => setFloorId(f.id)} className={`rounded-full border px-4 py-1.5 text-xs font-semibold ${floorId === f.id ? "border-midnight-navy bg-midnight-navy text-pure-white" : "border-cool-grey text-secondary-text"}`}>{f.name} <span className="opacity-60">L{f.level} · {f.elevationM} m</span></button>
                  ))}
                  {floors.length === 0 && <span className="text-xs text-secondary-text">No floors yet.</span>}
                </div>
                {buildingId && <NewFloor floors={floors} onCreate={(b) => run(async () => { const r = await spatialApi.createFloor(buildingId, b); await loadFloors(); setFloorId(r.floor.id); }, "Floor created.")} />}
              </div>
            </div>
            {buildings.length === 0 && hospitalId === "SPATIAL-DEMO-HOSPITAL" && (
              <div className="mt-4 flex items-center gap-3 rounded-xl bg-soft-white p-3 text-sm">
                <span>No data for this hospital yet.</span>
                <SecondaryButton onClick={() => void run(async () => { await spatialApi.seedDemo(); await loadBuildings(); }, "Demo hospital created (clearly marked DEMO).")}>Create demo hospital</SecondaryButton>
              </div>
            )}
          </Card>

          {buildingId && !graph && <p role="status" className="rounded-2xl bg-pure-white p-6 text-sm text-secondary-text">Loading the map…</p>}
          {buildings.length === 0 && hospitalId !== "SPATIAL-DEMO-HOSPITAL" && <p className="rounded-2xl bg-pure-white p-6 text-sm text-secondary-text">This hospital has no buildings yet. Add a building above, then its floors, to begin mapping.</p>}
          {graph && floor && (
            <>
              <div className="flex flex-wrap items-center gap-2" role="tablist">
                {(["map", "sessions", "review", "simulate", "anchors"] as Tab[]).map((t) => (
                  <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`rounded-full px-4 py-2 text-sm font-semibold capitalize ${tab === t ? "bg-cobalt-blue text-pure-white" : "bg-pure-white text-body-text"}`}>{{ map: "Floor map", sessions: "Mapping sessions", review: "Review & publish", simulate: "Route simulation", anchors: "Anchors" }[t]}</button>
                ))}
                <button type="button" aria-label="Refresh" onClick={() => void run(reloadGraph)} className="ml-auto rounded-full p-2 text-secondary-text"><RefreshCw size={16} /></button>
                {graph.map.isDemo && <span className="rounded-full bg-bright-red/10 px-3 py-1 text-xs font-bold text-bright-red">DEMO DATA</span>}
                <span className="rounded-full bg-pure-white px-3 py-1 text-xs font-semibold">Map: {graph.map.status}{graph.map.publishedVersion ? ` · published v${graph.map.publishedVersion}` : " · not published"}</span>
              </div>
              {tab === "map" && <MapTab hospitalId={hospitalId} buildingId={buildingId} floor={floor} floors={floors} graph={graph} run={run} reload={reloadGraph} reloadFloors={loadFloors} focusId={focus} />}
              {tab === "sessions" && <SessionsTab hospitalId={hospitalId} buildingId={buildingId} floors={floors} floorId={floorId} run={run} />}
              {tab === "review" && <ReviewTab graph={graph} run={run} reload={reloadGraph} onFocus={goTo} />}
              {tab === "simulate" && <SimulateTab hospitalId={hospitalId} buildingId={buildingId} graph={graph} floors={floors} setFloorId={setFloorId} run={run} />}
              {tab === "anchors" && <AnchorsTab hospitalId={hospitalId} buildingId={buildingId} floors={floors} run={run} />}
            </>
          )}
          <Activity hospitalId={hospitalId} />
        </>
      )}
      {busy && <p className="fixed bottom-4 right-4 rounded-full bg-midnight-navy px-4 py-2 text-xs text-pure-white" role="status">Working…</p>}
    </div>
  );
}

type Run = <T>(fn: () => Promise<T>, ok?: string) => Promise<T | undefined>;

function NewBuilding({ onCreate }: { onCreate: (name: string) => void }) {
  const [name, setName] = useState("");
  return (
    <div className="mt-2 flex gap-2">
      <TextInput placeholder="New building name" value={name} onChange={(e) => setName(e.target.value)} />
      <SecondaryButton onClick={() => { if (name.trim()) { onCreate(name.trim()); setName(""); } }}>Add</SecondaryButton>
    </div>
  );
}

function NewFloor({ floors, onCreate }: { floors: Floor[]; onCreate: (b: { level: number; name: string; elevationM: number; floorHeightM?: number }) => void }) {
  const next = floors.length ? Math.max(...floors.map((f) => f.level)) + 1 : 0;
  const [name, setName] = useState("");
  const [elev, setElev] = useState("");
  const [height, setHeight] = useState("");
  return (
    <div className="mt-2 grid grid-cols-2 gap-2 md:grid-cols-[1fr_6rem_6rem_auto]">
      <TextInput placeholder={`Floor name (level ${next})`} value={name} onChange={(e) => setName(e.target.value)} />
      <TextInput placeholder="Elevation m" inputMode="decimal" value={elev} onChange={(e) => setElev(e.target.value)} />
      <TextInput placeholder="Height m" inputMode="decimal" value={height} onChange={(e) => setHeight(e.target.value)} />
      <SecondaryButton onClick={() => { const e = Number(elev); if (name.trim() && elev !== "" && Number.isFinite(e)) { onCreate({ level: next, name: name.trim(), elevationM: e, floorHeightM: height ? Number(height) : undefined }); setName(""); setElev(""); setHeight(""); } }}>Add floor</SecondaryButton>
    </div>
  );
}

// ---------------------------------------------------------------- map tab
function MapTab({ hospitalId, buildingId, floor, floors, graph, run, reload, reloadFloors, focusId }: { hospitalId: string; buildingId: string; floor: Floor; floors: Floor[]; graph: Graph; run: Run; reload: () => Promise<void>; reloadFloors: () => Promise<void>; focusId: string | null }) {
  const [ask, dialog] = useConfirm();
  const [tool, setTool] = useState<"select" | "point" | "move">("select");
  const [newType, setNewType] = useState<NodeType>("WAYPOINT");
  const [connectNew, setConnectNew] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [linkFrom, setLinkFrom] = useState<string | null>(null);
  const [traversal, setTraversal] = useState<"ELEVATOR" | "STAIRS" | "RAMP">("ELEVATOR");
  const [planUrl, setPlanUrl] = useState<string | null>(null);
  const [destName, setDestName] = useState("");
  const [destAgents, setDestAgents] = useState<string[]>([]);
  const [scale, setScale] = useState({ widthM: "", orientation: "0" });
  useEffect(() => { if (focusId) setSelected(focusId); }, [focusId]);

  useEffect(() => {
    let live = true;
    setPlanUrl(null);
    if (floor.plan) spatialApi.assetUrl(floor.plan.assetId).then((u) => live && setPlanUrl(u)).catch(() => undefined);
    return () => { live = false; };
  }, [floor.plan]);

  const nodes: PNode[] = useMemo(() => graph.nodes.filter((n) => n.floorId === floor.id).map((n) => ({ id: n.id, floorId: n.floorId, type: n.type, label: n.label, x: n.position.x, y: n.position.y, restricted: n.restricted, verified: n.verified, anchorId: n.anchorId })), [graph, floor.id]);
  const ids = new Set(nodes.map((n) => n.id));
  const edges: PEdge[] = graph.edges.filter((e) => ids.has(e.fromNodeId) && ids.has(e.toNodeId)).map((e) => ({ id: e.id, from: e.fromNodeId, to: e.toNodeId, accessible: e.accessible, restricted: e.restricted }));
  const crossEdges = graph.edges.filter((e) => ids.has(e.fromNodeId) !== ids.has(e.toNodeId) || (e.traversal !== "WALK"));
  const dests: PDest[] = graph.destinations.filter((d) => ids.has(d.nodeId)).map((d) => ({ id: d.id, nodeId: d.nodeId, name: d.name, airgents: d.airgents }));
  const plan: CanvasPlan | null = planUrl && floor.plan?.metersPerPixel ? { url: planUrl, widthM: floor.plan.widthPx * floor.plan.metersPerPixel, heightM: floor.plan.heightPx * floor.plan.metersPerPixel } : null;
  const node = graph.nodes.find((n) => n.id === selected);
  const edgeSel = graph.edges.find((e) => e.id === selected);
  const dest = graph.destinations.find((d) => d.nodeId === selected);
  const mapId = graph.map.id;
  const nodeLabel = (id: string) => { const n = graph.nodes.find((x) => x.id === id); return n ? `${n.label || n.type} (${floors.find((f) => f.id === n.floorId)?.name})` : id; };

  const patch = (p: Record<string, unknown>, ok?: string) => run(async () => { await spatialApi.patchGraph(mapId, p as never); await reload(); }, ok);

  const onTap = (x: number, y: number) => {
    if (tool === "point") {
      const id = `wp${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
      const edgesNew = connectNew && selected && ids.has(selected) ? [{ id: `e${id}`, fromNodeId: selected, toNodeId: id, accessible: newType !== "STAIRS" }] : [];
      void patch({ nodes: [{ id, floorId: floor.id, type: newType, label: "", position: { x, y }, positionKnown: true, coordinateFrame: "FLOOR", verified: false }], edges: edgesNew });
      setSelected(id);
    } else if (tool === "move" && node) {
      void patch({ nodes: [{ ...node, position: { x, y }, positionKnown: true }], edges: graph.edges.filter((e) => e.fromNodeId === node.id || e.toNodeId === node.id) }, "Point moved. Distances recalculated.");
    }
  };

  const onSelect = (id: string | null) => {
    if (linkFrom && id && id !== linkFrom && graph.nodes.some((n) => n.id === id)) {
      const a = graph.nodes.find((n) => n.id === linkFrom)!, b = graph.nodes.find((n) => n.id === id)!;
      const cross = a.floorId !== b.floorId;
      void patch({ edges: [{ id: `e${Date.now().toString(36)}`, fromNodeId: a.id, toNodeId: b.id, traversal: cross ? traversal : "WALK", accessible: !(cross && traversal === "STAIRS") }] }, cross ? `${traversal.toLowerCase()} connection created.` : "Linked.");
      setLinkFrom(null);
      return;
    }
    setSelected(id);
  };

  const uploadPlan = async (file: File) => {
    const dims = await new Promise<{ w: number; h: number }>((res, rej) => { const i = new Image(); i.onload = () => res({ w: i.naturalWidth, h: i.naturalHeight }); i.onerror = () => rej(new Error("Not a readable image")); i.src = URL.createObjectURL(file); });
    await run(async () => {
      const a = await spatialApi.uploadAsset({ hospitalId, buildingId, floorId: floor.id, kind: "FLOOR_PLAN" }, file);
      await spatialApi.patchFloor(floor.id, { plan: { assetId: a.asset.id, widthPx: dims.w, heightPx: dims.h, orientationDeg: 0 } });
      await reloadFloors();
    }, "Floor plan uploaded. Calibrate its scale next.");
  };

  const calibrate = () => {
    const p = floor.plan; const w = Number(scale.widthM);
    if (!p || !(w > 0)) return;
    void run(async () => { await spatialApi.patchFloor(floor.id, { plan: { ...p, metersPerPixel: w / p.widthPx, orientationDeg: Number(scale.orientation) || 0 } }); await reloadFloors(); }, "Scale saved.");
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
      {dialog}
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {(["select", "point", "move"] as const).map((t) => <button key={t} aria-pressed={tool === t} onClick={() => { setTool(t); setLinkFrom(null); }} className={`rounded-full px-4 py-2 font-semibold ${tool === t ? "bg-midnight-navy text-pure-white" : "bg-pure-white"}`}>{{ select: "Select", point: "Add point", move: "Move selected" }[t]}</button>)}
          {tool === "point" && (<>
            <SelectInput className="!w-auto !py-1.5 text-xs" value={newType} onChange={(e) => setNewType(e.target.value as NodeType)}>{NODE_TYPES.map((t) => <option key={t} value={t}>{t.replace(/_/g, " ").toLowerCase()}</option>)}</SelectInput>
            <label className="flex items-center gap-1"><input type="checkbox" checked={connectNew} onChange={(e) => setConnectNew(e.target.checked)} /> connect to selected</label>
          </>)}
          {linkFrom && <span className="rounded-full bg-cobalt-blue/10 px-3 py-1 text-cobalt-blue">Click the point to link to (any floor)…</span>}
        </div>
        <FloorCanvas nodes={nodes} edges={edges} destinations={dests} plan={plan} selected={selected} cursor={linkFrom} onTap={tool === "select" ? undefined : onTap} onSelect={onSelect} height={520} />
        <p className="text-xs text-secondary-text">{graph.nodes.filter((n) => !n.positionKnown).length > 0 && `${graph.nodes.filter((n) => !n.positionKnown).length} quick-deployed location(s) still need a position: select one, choose "Move selected", then click its spot on the floor. `}Distances are calculated from positions in metres.</p>
      </div>

      <div className="space-y-3">
        <Card className="!p-4 space-y-2">
          <p className="text-sm font-semibold">Floor plan</p>
          <p className="text-xs text-secondary-text">{floor.plan ? (floor.plan.calibrated ? "Calibrated." : "Uploaded, not calibrated. Enter the real width to set scale.") : "None. A metre grid is used."}</p>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-cool-grey px-4 py-2 text-xs font-semibold"><Upload size={14} /> Upload plan image<input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => e.target.files?.[0] && void uploadPlan(e.target.files[0])} /></label>
          {floor.plan && (
            <div className="grid grid-cols-[1fr_5rem_auto] gap-2">
              <TextInput placeholder="Plan width in metres" inputMode="decimal" value={scale.widthM} onChange={(e) => setScale({ ...scale, widthM: e.target.value })} />
              <TextInput placeholder="Rot °" inputMode="decimal" value={scale.orientation} onChange={(e) => setScale({ ...scale, orientation: e.target.value })} />
              <SecondaryButton onClick={calibrate}>Set</SecondaryButton>
            </div>
          )}
        </Card>

        {edgeSel && (
          <Card className="!p-4 space-y-2">
            <p className="text-sm font-semibold">Selected segment</p>
            <p className="text-xs">{nodeLabel(edgeSel.fromNodeId)} → {nodeLabel(edgeSel.toNodeId)}</p>
            <p className="text-xs text-secondary-text">{edgeSel.traversal.toLowerCase()} · {edgeSel.distanceM !== null ? `${edgeSel.distanceM} m` : "length not measured"}</p>
            <div className="flex flex-wrap gap-3 text-xs">
              <label className="flex items-center gap-1"><input type="checkbox" checked={edgeSel.accessible} disabled={edgeSel.traversal === "STAIRS"} onChange={(e) => void patch({ edges: [{ ...edgeSel, accessible: e.target.checked }] })} /> wheelchair accessible</label>
              <label className="flex items-center gap-1"><input type="checkbox" checked={edgeSel.restricted} onChange={(e) => void patch({ edges: [{ ...edgeSel, restricted: e.target.checked }] })} /> restricted</label>
              <label className="flex items-center gap-1"><input type="checkbox" checked={edgeSel.bidirectional} onChange={(e) => void patch({ edges: [{ ...edgeSel, bidirectional: e.target.checked }] })} /> two-way</label>
            </div>
            <button className="inline-flex items-center gap-1 text-xs text-bright-red" onClick={() => { void patch({ deletedEdgeIds: [edgeSel.id] }, "Segment removed."); setSelected(null); }}><Trash2 size={13} /> Delete segment</button>
          </Card>
        )}
        <Card className="!p-4 space-y-2">
          <p className="text-sm font-semibold">Selected point</p>
          {!node ? <p className="text-xs text-secondary-text">Select a point on the map.</p> : (
            <>
              <TextInput defaultValue={node.label} key={node.id + node.label} placeholder="Label" onBlur={(e) => e.target.value !== node.label && void patch({ nodes: [{ ...node, label: e.target.value }] })} />
              <SelectInput value={node.type} onChange={(e) => void patch({ nodes: [{ ...node, type: e.target.value }] })}>{NODE_TYPES.map((t) => <option key={t} value={t}>{t.replace(/_/g, " ").toLowerCase()}</option>)}</SelectInput>
              <div className="flex flex-wrap gap-3 text-xs">
                <label className="flex items-center gap-1"><input type="checkbox" checked={node.verified} onChange={(e) => void patch({ nodes: [{ ...node, verified: e.target.checked }] })} /> verified on site</label>
                <label className="flex items-center gap-1"><input type="checkbox" checked={node.restricted} onChange={(e) => void patch({ nodes: [{ ...node, restricted: e.target.checked }], edges: graph.edges.filter((x) => x.fromNodeId === node.id || x.toNodeId === node.id) })} /> restricted</label>
              </div>
              <p className="text-xs text-secondary-text">{node.positionKnown ? `${node.position.x.toFixed(2)}, ${node.position.y.toFixed(2)} m` : "Position not placed yet"}</p>
              <div className="flex items-center gap-2 text-xs">
                <SecondaryButton onClick={() => setLinkFrom(node.id)}><Link2 size={14} /> Link to…</SecondaryButton>
                <SelectInput className="!w-auto !py-1.5 text-xs" value={traversal} onChange={(e) => setTraversal(e.target.value as typeof traversal)} aria-label="Floor transition type"><option value="ELEVATOR">elevator</option><option value="STAIRS">stairs</option><option value="RAMP">ramp</option></SelectInput>
              </div>
              <p className="text-[11px] text-secondary-text">Linking to a point on another floor creates the chosen transition. Same-floor links are walking edges.</p>
              {dest ? (
                <p className="text-xs">Destination: <strong>{dest.name}</strong> ({dest.airgents.join(", ") || "no AirGents"})
                  <button className="ml-2 text-bright-red" onClick={() => void patch({ deletedDestinationIds: [dest.id] })}>remove</button></p>
              ) : (
                <div className="space-y-1.5">
                  <TextInput placeholder="Destination name" value={destName} onChange={(e) => setDestName(e.target.value)} />
                  <div className="flex flex-wrap gap-1">{AIRGENTS.map((a) => <button key={a} aria-pressed={destAgents.includes(a)} onClick={() => setDestAgents((x) => (x.includes(a) ? x.filter((y) => y !== a) : [...x, a]))} className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${destAgents.includes(a) ? "border-midnight-navy bg-midnight-navy text-pure-white" : "border-cool-grey"}`}>{a}</button>)}</div>
                  <SecondaryButton onClick={() => { if (destName.trim()) { void patch({ destinations: [{ id: `dst${Date.now().toString(36)}`, nodeId: node.id, name: destName.trim(), aliases: [], airgents: destAgents }] }, "Destination added."); setDestName(""); setDestAgents([]); } }}>Make destination</SecondaryButton>
                </div>
              )}
              <button className="inline-flex items-center gap-1 text-xs text-bright-red" onClick={async () => { if (await ask({ title: "Delete this point?", body: "Its connections and any destination on it are deleted too. This changes the draft map. A published version is not affected until you publish again.", confirmLabel: "Delete point", danger: true })) { void patch({ deletedNodeIds: [node.id] }); setSelected(null); } }}><Trash2 size={13} /> Delete point</button>
            </>
          )}
        </Card>

        {crossEdges.length > 0 && (
          <Card className="!p-4">
            <p className="mb-1 text-sm font-semibold">Floor transitions</p>
            <ul className="space-y-1 text-xs">{crossEdges.filter((e) => e.traversal !== "WALK").map((e) => <li key={e.id} className="flex justify-between gap-2"><span>{e.traversal.toLowerCase()}: {nodeLabel(e.fromNodeId)} → {nodeLabel(e.toNodeId)}</span><button className="text-bright-red" onClick={() => void patch({ deletedEdgeIds: [e.id] })}>remove</button></li>)}</ul>
          </Card>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- sessions tab
function SessionsTab({ hospitalId, buildingId, floors, floorId, run }: { hospitalId: string; buildingId: string; floors: Floor[]; floorId: string; run: Run }) {
  const [mode, setMode] = useState<"QUICK" | "AR_PENCIL">("AR_PENCIL");
  const [fl, setFl] = useState(floorId);
  const [ttl, setTtl] = useState("60");
  const [created, setCreated] = useState<{ url: string; expiresAt: string } | null>(null);
  const [list, setList] = useState<SessionSummary[]>([]);
  const [copied, setCopied] = useState(false);
  useEffect(() => setFl(floorId), [floorId]);
  const refresh = useCallback(async () => { const r = await spatialApi.sessions(hospitalId, buildingId); setList(r.sessions); }, [hospitalId, buildingId]);
  useEffect(() => { void run(refresh); }, [refresh]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="space-y-3">
        <p className="text-sm font-semibold">Generate a mapping link</p>
        <div className="flex gap-2 text-sm">
          {(["AR_PENCIL", "QUICK"] as const).map((m) => <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)} className={`flex-1 rounded-xl border px-3 py-2 text-left ${mode === m ? "border-midnight-navy bg-midnight-navy/5" : "border-cool-grey"}`}><strong className="block">{m === "AR_PENCIL" ? "Advanced AR Pencil" : "Quick Deployment"}</strong><span className="text-xs text-secondary-text">{m === "AR_PENCIL" ? "Draw pathways, destinations and QR anchors" : "Photo, location details and QR marker"}</span></button>)}
        </div>
        <FormField label="Floor"><SelectInput value={fl} onChange={(e) => setFl(e.target.value)}>{floors.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</SelectInput></FormField>
        <FormField label="Link lifetime (minutes)" hint="Maximum 480. Expired and revoked links stop working immediately."><TextInput inputMode="numeric" value={ttl} onChange={(e) => setTtl(e.target.value)} /></FormField>
        <PrimaryButton disabled={!fl} onClick={() => void run(async () => { const r = await spatialApi.createSession({ hospitalId, buildingId, floorId: fl, mode, ttlMinutes: Math.max(5, Math.min(480, Number(ttl) || 60)) }); setCreated(r); await refresh(); }, "Mapping link created.")}>Generate secure link</PrimaryButton>
        {created && (
          <div className="space-y-2 rounded-xl bg-soft-white p-3 text-center">
            <div className="flex justify-center"><QrImage value={created.url} size={200} /></div>
            <p className="break-all text-[11px] text-secondary-text">{created.url}</p>
            <p className="text-xs">Expires {new Date(created.expiresAt).toLocaleString()}. Shown once: the service keeps only a hash.</p>
            <SecondaryButton onClick={() => { void navigator.clipboard.writeText(created.url); setCopied(true); }}>{copied ? <Check size={14} /> : <Copy size={14} />} Copy link</SecondaryButton>
            <p className="text-[11px] text-secondary-text">Phones need HTTPS to use the camera and AR. Open this link on the phone you will map with.</p>
          </div>
        )}
      </Card>
      <Card>
        <p className="mb-2 text-sm font-semibold">Mapping sessions</p>
        {list.length === 0 ? <p className="text-xs text-secondary-text">No sessions yet.</p> : (
          <ul className="space-y-2 text-xs">
            {list.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2 rounded-xl border border-cool-grey p-2.5">
                <span><strong>{s.mode === "QUICK" ? "Quick" : "AR Pencil"}</strong> · {floors.find((f) => f.id === s.floorId)?.name}<br />
                  <span className="text-secondary-text">{s.status === "REVOKED" ? "revoked" : s.expired ? "expired" : s.status.toLowerCase()}{s.draft ? ` · draft r${s.draft.revision}` : ""} · {new Date(s.createdAt).toLocaleTimeString()}</span></span>
                {!s.expired && s.status !== "REVOKED" && s.status !== "SUBMITTED" && <button className="text-bright-red" onClick={() => void run(async () => { await spatialApi.revokeSession(s.id); await refresh(); }, "Link revoked.")}>Revoke</button>}
              </li>
            ))}
          </ul>
        )}
        <SecondaryButton className="mt-3" onClick={() => void run(refresh)}>Refresh</SecondaryButton>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------- review tab
function ReviewTab({ graph, run, reload, onFocus }: { graph: Graph; run: Run; reload: () => Promise<void>; onFocus: (i: ValidationIssue) => void }) {
  const [ask, dialog] = useConfirm();
  const m = graph.map;
  const [report, setReport] = useState<ValidationReport | null>(m.lastValidation ?? null);
  const [versions, setVersions] = useState<VersionMeta[]>([]);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const refresh = useCallback(async () => { setVersions((await spatialApi.versions(m.id)).versions); }, [m.id]);
  useEffect(() => { void run(refresh); }, [refresh]); // eslint-disable-line react-hooks/exhaustive-deps
  const step = (fn: () => Promise<unknown>, ok: string) => run(async () => { await fn(); await reload(); await refresh(); }, ok);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {dialog}
      <Card className="space-y-3">
        <p className="text-sm font-semibold">Status: {m.status}{m.publishedVersion ? ` · live version ${m.publishedVersion}` : ""}</p>
        {m.rejectionReason && <p className="rounded-xl bg-bright-red/10 p-2 text-xs text-bright-red">Rejected: {m.rejectionReason}</p>}
        <p className="text-xs text-secondary-text">{graph.nodes.length} points · {graph.edges.length} segments · {graph.destinations.length} destinations · {graph.anchors.length} anchors</p>
        <div className="flex flex-wrap gap-2">
          <SecondaryButton onClick={() => void run(async () => { setReport((await spatialApi.validate(m.id)).validation); await reload(); })}>Run validation</SecondaryButton>
          <SecondaryButton onClick={() => void step(() => spatialApi.submit(m.id), "Submitted for review.")}>Submit for review</SecondaryButton>
          <PrimaryButton disabled={m.status !== "SUBMITTED"} onClick={() => void step(async () => { const r = await spatialApi.approve(m.id); setReport(r.report); }, "Approved.")}>Approve</PrimaryButton>
        </div>
        <div className="flex gap-2"><TextInput placeholder="Reason for rejecting" value={reason} onChange={(e) => setReason(e.target.value)} /><SecondaryButton onClick={() => reason.trim() && void step(() => spatialApi.reject(m.id, reason.trim()), "Rejected.")}>Reject</SecondaryButton></div>
        <div className="space-y-2 border-t border-cool-grey pt-3">
          <TextInput placeholder="Release note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          <PrimaryButton disabled={m.status !== "APPROVED"} onClick={() => {
            void (async () => {
              const replacing = m.publishedVersion !== null;
              const ok = await ask({
                title: replacing ? `Replace live version ${m.publishedVersion}?` : "Publish this map?",
                body: replacing
                  ? <>Version {m.publishedVersion} is live and NAVIX is using it for patient routes. Publishing creates version {m.publishedVersion! + 1} and the old one stays in history, so you can roll back.</>
                  : <>NAVIX will start using this map for patient routes. It has {graph.destinations.length} destinations and passed validation. Emergency exits shown must be verified on site.</>,
                confirmLabel: replacing ? "Replace live version" : "Publish",
              });
              if (ok) void step(() => spatialApi.publish(m.id, replacing, note.trim() || undefined), "Published. NAVIX will use this version.");
            })();
          }}>Publish</PrimaryButton>
          <p className="text-xs text-secondary-text">Only an approved map can be published. Publishing never overwrites a live version without confirmation. Emergency exits must be marked verified first.</p>
        </div>
      </Card>
      <div className="space-y-4">
        <Card>
          <p className="mb-2 text-sm font-semibold">Validation {report && (report.valid ? "· passed" : `· ${report.errors} error(s)`)}</p>
          {!report ? <p className="text-xs text-secondary-text">Not run yet.</p> : report.issues.length === 0 ? <p className="flex items-center gap-1 text-xs text-cobalt-blue"><Check size={14} /> No problems found.</p> : (
            <ul className="space-y-1.5 text-xs">{report.issues.map((i, n) => (
              <li key={n} className={i.severity === "ERROR" ? "text-bright-red" : "text-secondary-text"}>
                <strong>{i.severity}</strong> {i.message}
                {(i.nodeId || i.edgeId || i.destinationId) && <button type="button" onClick={() => onFocus(i)} className="ml-2 underline">Show on map</button>}
              </li>
            ))}</ul>
          )}
        </Card>
        <Card>
          <p className="mb-2 text-sm font-semibold">Version history</p>
          {versions.length === 0 ? <p className="text-xs text-secondary-text">Nothing published yet.</p> : (
            <ul className="space-y-1.5 text-xs">{versions.map((v) => (
              <li key={v.id} className="flex items-center justify-between gap-2"><span>v{v.version} · {v.status.toLowerCase()} · {new Date(v.publishedAt).toLocaleString()}{v.note ? ` · ${v.note}` : ""}</span>
                {v.status !== "PUBLISHED" && <button className="text-cobalt-blue" onClick={async () => { if (await ask({ title: `Roll back to version ${v.version}?`, body: "It is republished as a new version and becomes live for NAVIX immediately. The version it replaces stays in history.", confirmLabel: "Roll back", danger: true })) void step(() => spatialApi.rollback(m.id, v.version), `Rolled back to v${v.version}.`); }}>Roll back</button>}</li>
            ))}</ul>
          )}
        </Card>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- simulate tab
function SimulateTab({ hospitalId, buildingId, graph, floors, setFloorId, run }: { hospitalId: string; buildingId: string; graph: Graph; floors: Floor[]; setFloorId: (id: string) => void; run: Run }) {
  const [src, setSrc] = useState("");
  const [dst, setDst] = useState("");
  const [wheel, setWheel] = useState(false);
  const [noStairs, setNoStairs] = useState(false);
  const [res, setRes] = useState<RouteResult | null>(null);
  const label = (id: string) => { const n = graph.nodes.find((x) => x.id === id); return `${n?.label || n?.type} · ${floors.find((f) => f.id === n?.floorId)?.name ?? ""}`; };
  const [shownFloor, setShownFloor] = useState(floors[0]?.id ?? "");
  const nodes: PNode[] = graph.nodes.filter((n) => n.floorId === shownFloor).map((n) => ({ id: n.id, floorId: n.floorId, type: n.type, label: n.label, x: n.position.x, y: n.position.y, restricted: n.restricted, verified: n.verified }));
  const ids = new Set(nodes.map((n) => n.id));
  const edges: PEdge[] = graph.edges.filter((e) => ids.has(e.fromNodeId) && ids.has(e.toNodeId)).map((e) => ({ id: e.id, from: e.fromNodeId, to: e.toNodeId, accessible: e.accessible, restricted: e.restricted }));
  const dests: PDest[] = graph.destinations.filter((d) => ids.has(d.nodeId)).map((d) => ({ id: d.id, nodeId: d.nodeId, name: d.name, airgents: d.airgents }));
  const highlight = res?.status === "AVAILABLE" ? res.nodes.filter((n) => n.floorId === shownFloor).map((n) => n.id) : [];

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
      <div className="space-y-2">
        <div className="flex flex-wrap gap-2">{floors.map((f) => <button key={f.id} onClick={() => { setShownFloor(f.id); setFloorId(f.id); }} className={`rounded-full border px-3 py-1 text-xs font-semibold ${shownFloor === f.id ? "border-midnight-navy bg-midnight-navy text-pure-white" : "border-cool-grey"}`}>{f.name}</button>)}</div>
        <FloorCanvas nodes={nodes} edges={edges} destinations={dests} selected={null} cursor={null} highlight={highlight} height={460} />
        <p className="text-xs text-secondary-text">Simulation runs the same published-map routing NAVIX uses. Drafts are never routed.</p>
      </div>
      <Card className="space-y-3">
        <FormField label="From"><SelectInput value={src} onChange={(e) => setSrc(e.target.value)}><option value="">Choose…</option>{graph.nodes.map((n) => <option key={n.id} value={n.id}>{label(n.id)}</option>)}</SelectInput></FormField>
        <FormField label="To"><SelectInput value={dst} onChange={(e) => setDst(e.target.value)}><option value="">Choose…</option>{graph.destinations.map((d) => <option key={d.id} value={d.nodeId}>{d.name}</option>)}</SelectInput></FormField>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={wheel} onChange={(e) => setWheel(e.target.checked)} /> Wheelchair accessible only</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={noStairs} onChange={(e) => setNoStairs(e.target.checked)} /> Avoid stairs</label>
        <PrimaryButton disabled={!src || !dst} onClick={() => void run(async () => { const r = await spatialApi.route({ hospitalId, buildingId, sourceNodeId: src, destinationNodeId: dst, accessibility: { wheelchairAccessible: wheel, avoidStairs: noStairs }, alternatives: 1 }); setRes(r); const first = r.nodes[0]?.floorId; if (first) setShownFloor(first); })}>Calculate route</PrimaryButton>
        {res && (
          <div className="space-y-2 text-xs">
            <p className={`font-semibold ${res.status === "AVAILABLE" ? "text-cobalt-blue" : "text-bright-red"}`}>{res.status}{res.mapVersion ? ` · map v${res.mapVersion}` : ""}</p>
            {res.reason && <p>{res.reason}</p>}
            {res.status === "AVAILABLE" && (<>
              <p>{res.distanceMetres !== null ? `${res.distanceMetres} m` : `Walking ${res.knownWalkingDistanceMetres ?? 0} m measured; lift/stair length not measured`}{res.estimatedWalkingSeconds ? ` · about ${Math.round(res.estimatedWalkingSeconds / 60) || 1} min walking` : ""}</p>
              <ol className="list-decimal space-y-1 pl-4">{res.directions.map((d) => <li key={d.step}>{d.text}</li>)}</ol>
              {res.floorTransitions.length > 0 && <p className="text-secondary-text">Floor changes: {res.floorTransitions.map((t) => t.traversal.toLowerCase()).join(", ")}</p>}
            </>)}
          </div>
        )}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------- anchors tab
function AnchorsTab({ hospitalId, buildingId, floors, run }: { hospitalId: string; buildingId: string; floors: Floor[]; run: Run }) {
  const [list, setList] = useState<GAnchor[]>([]);
  const refresh = useCallback(async () => setList((await spatialApi.anchors(hospitalId, buildingId)).anchors), [hospitalId, buildingId]);
  useEffect(() => { void run(refresh); }, [refresh]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Card>
      <p className="mb-1 text-sm font-semibold">Anchor registry</p>
      <p className="mb-3 text-xs text-secondary-text">Only QR anchors are persistent. Camera-session, floor-relative and GPS references are coordinate aids and do not survive between sessions.</p>
      {list.length === 0 ? <p className="text-xs text-secondary-text">No anchors yet.</p> : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {list.map((a) => (
            <div key={a.id} className="flex gap-3 rounded-xl border border-cool-grey p-3 text-xs">
              {a.qrCode && a.status === "ACTIVE" ? <QrImage value={`clinova://anchor/${a.qrCode}`} size={84} /> : <div className="h-[84px] w-[84px] rounded-lg bg-cool-grey" />}
              <div className="min-w-0"><p className="font-semibold">{a.label}</p><p>{a.type} · {a.persistent ? "persistent" : "not persistent"} · {a.status.toLowerCase()}</p><p className="text-secondary-text">{floors.find((f) => f.id === a.floorId)?.name}{a.transform ? ` · ${a.transform.x.toFixed(1)}, ${a.transform.y.toFixed(1)} m` : " · no position"}</p></div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- activity
function Activity({ hospitalId }: { hospitalId: string }) {
  const [items, setItems] = useState<Array<{ seq: number; type: string; timestamp: string }>>([]);
  useEffect(() => {
    let since = 0;
    let live = true;
    const tick = async () => {
      try {
        const r = await spatialApi.events(hospitalId, since);
        if (!live || r.events.length === 0) return;
        since = r.events[r.events.length - 1].seq;
        setItems((x) => [...r.events.map((e) => ({ seq: e.seq, type: e.type, timestamp: e.timestamp })).reverse(), ...x].slice(0, 8));
      } catch { /* the service may be restarting */ }
    };
    void tick();
    const t = setInterval(tick, 5000);
    return () => { live = false; clearInterval(t); };
  }, [hospitalId]);
  return (
    <Card className="!p-4">
      <p className="mb-1 text-sm font-semibold">Recent spatial activity</p>
      <p className="mb-2 text-[11px] text-secondary-text">Live from the spatial service (since its last restart). CLINOVA Command receives the same events through the event webhook once the core app subscribes.</p>
      {items.length === 0 ? <p className="text-xs text-secondary-text">No activity yet.</p> : <ul className="space-y-1 text-xs">{items.map((i) => <li key={i.seq}><span className="font-mono">{i.type}</span> · {new Date(i.timestamp).toLocaleTimeString()}</li>)}</ul>}
    </Card>
  );
}
