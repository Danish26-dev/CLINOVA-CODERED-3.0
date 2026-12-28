import { useMemo, useRef, useState, type PointerEvent, type ReactElement } from "react";
import type { PDest, PEdge, PNode } from "./pencilModel";

export interface CanvasPlan { url: string; widthM: number; heightM: number }

interface Props {
  nodes: PNode[];
  edges: PEdge[];
  destinations: PDest[];
  /** Read-only context from the saved map (other sessions). */
  ghostNodes?: Array<{ id: string; x: number; y: number; label: string }>;
  ghostEdges?: Array<{ from: { x: number; y: number }; to: { x: number; y: number } }>;
  plan?: CanvasPlan | null;
  selected: string | null;
  cursor: string | null;
  /** Route highlight (node ids in order). */
  highlight?: string[];
  /** Tap on empty floor. Coordinates are floor-relative metres. Omit to make the canvas read-only. */
  onTap?: (x: number, y: number) => void;
  onSelect?: (id: string | null) => void;
  height?: number | string;
}

const COLORS: Record<string, string> = {
  ENTRANCE: "#021861", RECEPTION: "#021861", EXIT: "#DE1110", ELEVATOR: "#255DCE", STAIRS: "#255DCE", RAMP: "#255DCE", RESTRICTED: "#DE1110",
};

/** SVG floor view. Screen y is flipped so +y is north, matching the service's floor-relative frame. */
export function FloorCanvas({ nodes, edges, destinations, ghostNodes = [], ghostEdges = [], plan, selected, cursor, highlight = [], onTap, onSelect, height = 420 }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [zoom, setZoom] = useState(1);

  const view = useMemo(() => {
    const xs: number[] = [0];
    const ys: number[] = [0];
    for (const n of [...nodes, ...ghostNodes]) (xs.push(n.x), ys.push(n.y));
    if (plan) (xs.push(plan.widthM), ys.push(plan.heightM));
    let minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const w = Math.max(maxX - minX, 20);
    const h = Math.max(maxY - minY, 20);
    const pad = Math.max(w, h) * 0.12;
    minX -= pad; maxX = minX + w + pad * 2; minY -= pad; maxY = minY + h + pad * 2;
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const vw = (maxX - minX) / zoom, vh = (maxY - minY) / zoom;
    return { x: cx - vw / 2, y: -(cy + vh / 2), w: vw, h: vh };
  }, [nodes, ghostNodes, plan, zoom]);

  const unit = view.w / 90; // marker radius in metres
  const gridStep = view.w > 150 ? 20 : view.w > 60 ? 10 : 5;
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const destByNode = useMemo(() => new Map(destinations.map((d) => [d.nodeId, d])), [destinations]);
  const hl = useMemo(() => new Set(highlight.slice(1).map((id, i) => `${highlight[i]}>${id}`)), [highlight]);

  const toFloor = (e: PointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM()!.inverse());
    return { x: p.x, y: -p.y };
  };

  const gridLines: ReactElement[] = [];
  const gx0 = Math.floor(view.x / gridStep) * gridStep;
  for (let x = gx0; x <= view.x + view.w; x += gridStep) gridLines.push(<line key={`gx${x}`} x1={x} y1={view.y} x2={x} y2={view.y + view.h} stroke="#E5E8EF" strokeWidth={unit * 0.08} />);
  const gy0 = Math.floor(-(view.y + view.h) / gridStep) * gridStep;
  for (let y = gy0; y <= -view.y; y += gridStep) gridLines.push(<line key={`gy${y}`} x1={view.x} y1={-y} x2={view.x + view.w} y2={-y} stroke="#E5E8EF" strokeWidth={unit * 0.08} />);

  return (
    <div className="relative overflow-hidden rounded-2xl border border-cool-grey bg-pure-white">
      <svg
        ref={svgRef}
        viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
        style={{ height, width: "100%", touchAction: "manipulation" }}
        onPointerUp={(e) => {
          if (!onTap || (e.target as Element).closest("[data-node]")) return;
          const p = toFloor(e);
          onTap(Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100);
        }}
        role="img"
        aria-label="Floor map"
      >
        {gridLines}
        {plan && <image href={plan.url} x={0} y={-plan.heightM} width={plan.widthM} height={plan.heightM} opacity={0.75} preserveAspectRatio="none" />}
        <circle cx={0} cy={0} r={unit * 0.9} fill="none" stroke="#6F788B" strokeWidth={unit * 0.15} />
        <text x={unit * 1.3} y={unit * 0.4} fontSize={unit * 1.6} fill="#6F788B">0,0</text>

        {ghostEdges.map((e, i) => <line key={`ge${i}`} x1={e.from.x} y1={-e.from.y} x2={e.to.x} y2={-e.to.y} stroke="#6F788B" strokeOpacity={0.45} strokeWidth={unit * 0.35} />)}
        {ghostNodes.map((n) => <circle key={`gn${n.id}`} cx={n.x} cy={-n.y} r={unit * 0.8} fill="#6F788B" fillOpacity={0.45}><title>{n.label || "saved point"}</title></circle>)}

        {edges.map((e) => {
          const a = byId.get(e.from), b = byId.get(e.to);
          if (!a || !b) return null;
          const on = hl.has(`${e.from}>${e.to}`) || hl.has(`${e.to}>${e.from}`);
          return (
            <line
              key={e.id}
              x1={a.x} y1={-a.y} x2={b.x} y2={-b.y}
              stroke={on ? "#255DCE" : e.restricted ? "#DE1110" : e.accessible ? "#021861" : "#6F788B"}
              strokeDasharray={e.restricted ? `${unit * 1.2} ${unit * 0.8}` : e.accessible ? undefined : `${unit * 0.4} ${unit * 0.6}`}
              strokeWidth={on ? unit * 0.9 : unit * 0.45}
              strokeLinecap="round"
              data-edge={e.id}
              onPointerUp={(ev) => { ev.stopPropagation(); onSelect?.(e.id); }}
            />
          );
        })}

        {nodes.map((n) => {
          const d = destByNode.get(n.id);
          const sel = n.id === selected;
          const fill = COLORS[n.type] ?? "#255DCE";
          return (
            <g key={n.id} data-node={n.id} onPointerUp={(ev) => { ev.stopPropagation(); onSelect?.(n.id); }} style={{ cursor: "pointer" }}>
              {(sel || n.id === cursor) && <circle cx={n.x} cy={-n.y} r={unit * 2} fill="none" stroke={sel ? "#DE1110" : "#255DCE"} strokeWidth={unit * 0.3} />}
              {d ? <rect x={n.x - unit * 1.1} y={-n.y - unit * 1.1} width={unit * 2.2} height={unit * 2.2} fill={fill} transform={`rotate(45 ${n.x} ${-n.y})`} />
                : <circle cx={n.x} cy={-n.y} r={unit * (n.type === "WAYPOINT" ? 0.9 : 1.3)} fill={n.restricted ? "#DE1110" : fill} />}
              {(d || n.label) && <text x={n.x + unit * 2} y={-n.y + unit * 0.5} fontSize={unit * 1.9} fill="#293247" stroke="#fff" strokeWidth={unit * 0.35} paintOrder="stroke">{d?.name || n.label}</text>}
            </g>
          );
        })}
      </svg>
      <div className="absolute right-2 top-2 flex flex-col gap-1">
        <button type="button" aria-label="Zoom in" className="h-9 w-9 rounded-lg border border-cool-grey bg-pure-white text-lg font-semibold" onClick={() => setZoom((z) => Math.min(8, z * 1.4))}>+</button>
        <button type="button" aria-label="Zoom out" className="h-9 w-9 rounded-lg border border-cool-grey bg-pure-white text-lg font-semibold" onClick={() => setZoom((z) => Math.max(0.4, z / 1.4))}>−</button>
      </div>
      <p className="absolute bottom-1 left-2 rounded bg-pure-white/80 px-1.5 text-[10px] text-secondary-text">Grid {gridStep} m · north up · floor-relative metres</p>
    </div>
  );
}
