import { useRef, useState } from "react";

/** On-screen joystick. Calls onChange(x, y) with x = right, y = forward, each -1..1. */
export function Joystick({ onChange, size = 112 }: { onChange: (x: number, y: number) => void; size?: number }) {
  const base = useRef<HTMLDivElement>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const r = size / 2;

  const move = (clientX: number, clientY: number) => {
    const b = base.current!.getBoundingClientRect();
    let dx = clientX - (b.left + r), dy = clientY - (b.top + r);
    const len = Math.hypot(dx, dy);
    const max = r - 18;
    if (len > max) {
      dx = (dx / len) * max;
      dy = (dy / len) * max;
    }
    setKnob({ x: dx, y: dy });
    onChange(dx / max, -dy / max);
  };
  const release = () => {
    setKnob({ x: 0, y: 0 });
    onChange(0, 0);
  };

  return (
    <div
      ref={base}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        move(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => e.buttons && move(e.clientX, e.clientY)}
      onPointerUp={release}
      onPointerCancel={release}
      className="relative touch-none select-none rounded-full border-2 border-pure-white/50 bg-black/45"
      style={{ width: size, height: size }}
      aria-label="Move joystick"
    >
      <span className="absolute left-1/2 top-1 -translate-x-1/2 text-[9px] font-bold text-pure-white/70">FWD</span>
      <div
        className="absolute rounded-full bg-pure-white/90 shadow-lg"
        style={{ width: 36, height: 36, left: r - 18 + knob.x, top: r - 18 + knob.y }}
      />
    </div>
  );
}
