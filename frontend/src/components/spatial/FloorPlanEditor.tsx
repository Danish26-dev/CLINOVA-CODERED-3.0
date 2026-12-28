import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Plus, Trash2, Upload, Link2 } from "lucide-react";
import { useSpatialStore } from "../../store/useSpatialStore";
import type { SpatialZoneType } from "../../models";
import { SecondaryButton } from "../ui/Form";

const ZONE_TYPES: { value: SpatialZoneType; label: string }[] = [
  { value: "entrance", label: "Entrance" },
  { value: "reception", label: "Reception" },
  { value: "waiting-area", label: "Waiting Area" },
  { value: "consultation-room", label: "Consultation Room" },
  { value: "diagnostics", label: "Diagnostics" },
  { value: "laboratory", label: "Laboratory" },
  { value: "pharmacy", label: "Pharmacy" },
  { value: "billing", label: "Billing" },
  { value: "washroom", label: "Washroom" },
  { value: "exit", label: "Exit" },
  { value: "lift", label: "Lift" },
  { value: "stairs", label: "Stairs" },
  { value: "corridor", label: "Corridor" },
  { value: "restricted", label: "Restricted Zone" },
  { value: "custom", label: "Custom" },
];

export function FloorPlanEditor({ floorId }: { floorId: string }) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const {
    buildings,
    nodes,
    routes,
    addNode,
    moveNode,
    renameNode,
    retypeNode,
    deleteNode,
    addRoute,
    deleteRoute,
    setFloorPlanImage,
  } = useSpatialStore();

  const [placingType, setPlacingType] = useState<SpatialZoneType | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);

  const floor = buildings.flatMap((b) => b.floors).find((f) => f.id === floorId);
  const floorNodes = nodes.filter((n) => n.floorId === floorId);
  const floorRoutes = routes.filter((r) => r.floorId === floorId);

  const handleSurfaceClick = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!placingType || !surfaceRef.current) return;
    const rect = surfaceRef.current.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    const node = addNode(floorId, x, y, placingType.replace(/-/g, " "), placingType);
    setSelectedNodeId(node.id);
    setPlacingType(null);
  };

  const handleNodePointerDown = (nodeId: string) => (e: ReactPointerEvent) => {
    e.stopPropagation();
    if (connectFrom) {
      if (connectFrom !== nodeId) {
        addRoute(floorId, connectFrom, nodeId);
      }
      setConnectFrom(null);
      return;
    }
    setSelectedNodeId(nodeId);
    setDraggingId(nodeId);
  };

  const handleSurfacePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingId || !surfaceRef.current) return;
    const rect = surfaceRef.current.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    moveNode(draggingId, x, y);
  };

  const handleUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setFloorPlanImage(floorId, reader.result as string);
    reader.readAsDataURL(file);
  };

  const selectedNode = floorNodes.find((n) => n.id === selectedNodeId);

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_280px]">
      <div>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-cool-grey px-3 py-1.5 text-xs font-semibold text-body-text hover:border-cobalt-blue">
            <Upload size={13} />
            Upload floor plan
            <input type="file" accept="image/*" className="hidden" onChange={handleUpload} />
          </label>
          <button
            onClick={() => (connectFrom ? setConnectFrom(null) : selectedNodeId && setConnectFrom(selectedNodeId))}
            disabled={!connectFrom && !selectedNodeId}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-40 ${
              connectFrom ? "border-bright-red text-bright-red" : "border-cool-grey text-secondary-text"
            }`}
          >
            <Link2 size={13} />
            {connectFrom ? "Click another node to connect, or cancel" : "Connect from selected node"}
          </button>
        </div>

        <div
          ref={surfaceRef}
          onClick={handleSurfaceClick}
          onPointerMove={handleSurfacePointerMove}
          onPointerUp={() => setDraggingId(null)}
          className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl border-2 border-dashed border-cool-grey bg-soft-white"
          style={{ cursor: placingType ? "crosshair" : "default" }}
        >
          {floor?.floorPlanImage ? (
            <img src={floor.floorPlanImage} alt="Floor plan" className="absolute inset-0 h-full w-full object-contain opacity-70" />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center text-sm text-secondary-text">
              No floor plan uploaded — place waypoints directly on this grid
            </div>
          )}

          <svg className="pointer-events-none absolute inset-0 h-full w-full">
            {floorRoutes.map((r) => {
              const from = floorNodes.find((n) => n.id === r.fromNodeId);
              const to = floorNodes.find((n) => n.id === r.toNodeId);
              if (!from || !to) return null;
              return (
                <line
                  key={r.id}
                  x1={`${from.x * 100}%`}
                  y1={`${from.y * 100}%`}
                  x2={`${to.x * 100}%`}
                  y2={`${to.y * 100}%`}
                  stroke="#255DCE"
                  strokeWidth={2}
                />
              );
            })}
          </svg>

          {floorNodes.map((n) => (
            <button
              key={n.id}
              onPointerDown={handleNodePointerDown(n.id)}
              className="absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1"
              style={{ left: `${n.x * 100}%`, top: `${n.y * 100}%` }}
            >
              <span
                className={`flex h-6 w-6 items-center justify-center rounded-full border-2 ${
                  selectedNodeId === n.id ? "border-bright-red bg-bright-red/20" : "border-midnight-navy bg-cobalt-blue"
                }`}
              />
              <span className="whitespace-nowrap rounded bg-pure-white px-1.5 py-0.5 text-[10px] font-semibold text-body-text shadow-sm">
                {n.label}
              </span>
            </button>
          ))}
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {ZONE_TYPES.slice(0, 8).map((t) => (
            <button
              key={t.value}
              onClick={() => setPlacingType(t.value)}
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                placingType === t.value ? "border-cobalt-blue bg-cobalt-blue text-pure-white" : "border-cool-grey text-secondary-text"
              }`}
            >
              <Plus size={11} />
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-4">
        {selectedNode ? (
          <div className="rounded-2xl border border-cool-grey bg-pure-white p-4">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-secondary-text">Selected waypoint</p>
            <input
              value={selectedNode.label}
              onChange={(e) => renameNode(selectedNode.id, e.target.value)}
              className="mb-2 w-full rounded-lg border border-cool-grey px-2.5 py-1.5 text-sm"
            />
            <select
              value={selectedNode.type}
              onChange={(e) => retypeNode(selectedNode.id, e.target.value as SpatialZoneType)}
              className="mb-3 w-full rounded-lg border border-cool-grey px-2.5 py-1.5 text-sm"
            >
              {ZONE_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
            <SecondaryButton
              onClick={() => {
                deleteNode(selectedNode.id);
                setSelectedNodeId(null);
              }}
              className="w-full !border-bright-red !text-bright-red"
            >
              <Trash2 size={13} /> Delete waypoint
            </SecondaryButton>
          </div>
        ) : (
          <div className="rounded-2xl border border-cool-grey bg-pure-white p-4 text-xs text-secondary-text">
            Select a zone type above, then click on the floor plan to place a waypoint. Select a
            node and connect to another to draw a route.
          </div>
        )}

        <div className="rounded-2xl border border-cool-grey bg-pure-white p-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-secondary-text">
            Routes on this floor ({floorRoutes.length})
          </p>
          <ul className="space-y-1">
            {floorRoutes.map((r) => {
              const from = floorNodes.find((n) => n.id === r.fromNodeId);
              const to = floorNodes.find((n) => n.id === r.toNodeId);
              return (
                <li key={r.id} className="flex items-center justify-between text-xs text-body-text">
                  <span>
                    {from?.label ?? "?"} → {to?.label ?? "?"}
                  </span>
                  <button onClick={() => deleteRoute(r.id)}>
                    <Trash2 size={12} className="text-secondary-text hover:text-bright-red" />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}
