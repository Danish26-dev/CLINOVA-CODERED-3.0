import { useEffect, useRef, useState } from "react";
import { Compass, RotateCcw, RotateCw } from "lucide-react";

const KEY = "clinova-manual-compass";

/**
 * On-screen compass for demos: turn the dial (drag round it) or tap the
 * ±90° / ±15° buttons to set which way you're facing, instead of turning
 * the whole phone. "Phone" hands the direction back to the phone's sensor.
 */
export function CompassDial({
  sensorHeading,
  onChange,
  initial,
  size = 112,
}: {
  /** Current heading from the phone (used as the starting point). */
  sensorHeading: number | null;
  /** deg (0 = north), or null to use the phone's sensor. */
  onChange: (deg: number | null) => void;
  /** Starting direction for the on-screen compass (e.g. along the path). */
  initial?: number | null;
  size?: number;
}) {
  const [manual, setManual] = useState(() => localStorage.getItem(KEY) !== "off");
  const [deg, setDeg] = useState<number>(() => Math.round(initial ?? sensorHeading ?? 0));
  const ref = useRef<HTMLDivElement>(null);

  // Apply on mount and whenever the mode or value changes.
  useEffect(() => {
    onChange(manual ? deg : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manual, deg]);

  const set = (v: number) => setDeg(((Math.round(v) % 360) + 360) % 360);
  const fromPointer = (clientX: number, clientY: number) => {
    const b = ref.current!.getBoundingClientRect();
    const a = (Math.atan2(clientX - (b.left + b.width / 2), -(clientY - (b.top + b.height / 2))) * 180) / Math.PI;
    set(a);
  };
  const toggle = () => {
    const m = !manual;
    if (m) set(sensorHeading ?? deg);
    setManual(m);
    localStorage.setItem(KEY, m ? "on" : "off");
  };

  const r = size / 2;
  return (
    <div className="flex flex-col items-center gap-1">
      <div
        ref={ref}
        aria-label="Compass dial"
        onPointerDown={(e) => {
          if (!manual) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          fromPointer(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => manual && e.buttons && fromPointer(e.clientX, e.clientY)}
        className={`relative touch-none select-none rounded-full border-2 ${manual ? "border-pure-white/70 bg-black/55" : "border-pure-white/25 bg-black/30"}`}
        style={{ width: size, height: size }}
      >
        {(["N", "E", "S", "W"] as const).map((l, i) => (
          <span
            key={l}
            className={`absolute text-[10px] font-bold ${l === "N" ? "text-bright-red" : "text-pure-white/70"}`}
            style={{ left: r + Math.sin((i * Math.PI) / 2) * (r - 11) - 4, top: r - Math.cos((i * Math.PI) / 2) * (r - 11) - 7 }}
          >
            {l}
          </span>
        ))}
        {/* needle: the way you're facing */}
        <div className="absolute left-1/2 top-1/2" style={{ transform: `translate(-50%, -50%) rotate(${manual ? deg : sensorHeading ?? 0}deg)` }}>
          <div style={{ width: 0, height: 0, borderLeft: "9px solid transparent", borderRight: "9px solid transparent", borderBottom: `${r - 22}px solid ${manual ? "#14B8A6" : "#94A3B8"}`, transform: `translateY(-${(r - 22) / 2}px)` }} />
        </div>
        <span className="absolute left-1/2 top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-pure-white" />
      </div>
      <p className="text-[10px] font-semibold text-pure-white/80">{Math.round(manual ? deg : sensorHeading ?? 0)}° · {manual ? "on-screen" : "phone"}</p>
      <div className="flex gap-1">
        <button disabled={!manual} onClick={() => set(deg - 90)} aria-label="Turn left 90°" className="rounded-full bg-black/55 px-2 py-1 text-[10px] font-semibold disabled:opacity-40"><RotateCcw size={12} className="inline" /> 90</button>
        <button disabled={!manual} onClick={() => set(deg - 15)} aria-label="Turn left 15°" className="rounded-full bg-black/55 px-2 py-1 text-[10px] font-semibold disabled:opacity-40">-15</button>
        <button disabled={!manual} onClick={() => set(deg + 15)} aria-label="Turn right 15°" className="rounded-full bg-black/55 px-2 py-1 text-[10px] font-semibold disabled:opacity-40">+15</button>
        <button disabled={!manual} onClick={() => set(deg + 90)} aria-label="Turn right 90°" className="rounded-full bg-black/55 px-2 py-1 text-[10px] font-semibold disabled:opacity-40">90 <RotateCw size={12} className="inline" /></button>
      </div>
      <button onClick={toggle} aria-label="Switch compass source" className="mt-1 flex items-center gap-1 rounded-full bg-black/55 px-3 py-1 text-[10px] font-semibold">
        <Compass size={12} /> {manual ? "Use phone compass" : "Use on-screen compass"}
      </button>
    </div>
  );
}
