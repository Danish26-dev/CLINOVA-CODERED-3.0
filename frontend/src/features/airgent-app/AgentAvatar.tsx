import { useEffect, useState } from "react";
import { AGENT_COLOR, type AirGent } from "./agents";

/** Multiplies each RGB channel of a #RRGGBB colour by `f`. */
function shade(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (s: number) => Math.round(((n >> s) & 255) * f).toString(16).padStart(2, "0");
  return `#${ch(16)}${ch(8)}${ch(0)}`;
}

/** The AirGent: a glossy sphere with one eye that blinks and floats. */
export function AgentAvatar({ agent, size = 56, dim = false }: { agent: AirGent; size?: number; dim?: boolean }) {
  const [blink, setBlink] = useState(false);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const loop = () => {
      t = setTimeout(() => {
        setBlink(true);
        setTimeout(() => setBlink(false), 140);
        loop();
      }, 2200 + Math.random() * 2600);
    };
    loop();
    return () => clearTimeout(t);
  }, []);
  const c = AGENT_COLOR[agent];
  const id = `g-${agent}`;
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" role="img" aria-label={agent} style={{ opacity: dim ? 0.35 : 1, animation: "airgent-float 3.2s ease-in-out infinite" }}>
      <defs>
        <radialGradient id={id} cx="35%" cy="30%" r="75%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.85" />
          <stop offset="22%" stopColor={c} stopOpacity="1" />
          <stop offset="100%" stopColor={shade(c, 0.55)} stopOpacity="1" />
        </radialGradient>
      </defs>
      <ellipse cx="50" cy="94" rx="24" ry="4" fill="#000" opacity="0.12" />
      <circle cx="50" cy="48" r="40" fill={`url(#${id})`} />
      <circle cx="50" cy="48" r="40" fill={c} opacity="0.18" />
      <g transform={`translate(50 46) scale(1 ${blink ? 0.08 : 1})`}>
        <ellipse cx="0" cy="0" rx="17" ry="15" fill="#fff" />
        <circle cx="2" cy="1" r="8" fill="#0B1020" />
        <circle cx="5" cy="-3" r="2.6" fill="#fff" />
      </g>
      <style>{"@keyframes airgent-float{0%,100%{transform:translateY(0)}50%{transform:translateY(-4px)}}"}</style>
    </svg>
  );
}
