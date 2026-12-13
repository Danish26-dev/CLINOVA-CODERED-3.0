import { CircleDot, FlaskConical, Radio, AlertTriangle, CheckCircle2, Clock } from "lucide-react";
import type { ReactNode } from "react";

/** Unmistakable demo-mode indicator. Used on every screen that shows seeded/simulated data. */
export function DemoBadge({ label = "Demo Mode" }: { label?: string }) {
  return (
    <span className="demo-badge">
      <FlaskConical size={11} />
      {label}
    </span>
  );
}

export function ModeIndicator({ connected }: { connected: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold uppercase tracking-wide ${
        connected
          ? "bg-cobalt-blue/10 text-cobalt-blue"
          : "bg-cool-grey text-secondary-text"
      }`}
    >
      <Radio size={11} />
      {connected ? "Live Vapi" : "Backend Not Connected"}
    </span>
  );
}

const STATUS_STYLES: Record<
  string,
  { bg: string; text: string; icon: ReactNode }
> = {
  completed: { bg: "bg-cobalt-blue/10", text: "text-cobalt-blue", icon: <CheckCircle2 size={12} /> },
  active: { bg: "bg-midnight-navy/10", text: "text-midnight-navy", icon: <CircleDot size={12} /> },
  pending: { bg: "bg-cool-grey", text: "text-secondary-text", icon: <Clock size={12} /> },
  escalated: { bg: "bg-bright-red/10", text: "text-bright-red", icon: <AlertTriangle size={12} /> },
  "not-applicable": { bg: "bg-cool-grey", text: "text-secondary-text", icon: null },
};

export function StatusPill({ status, labelOverride }: { status: string; labelOverride?: string }) {
  const style = STATUS_STYLES[status] ?? STATUS_STYLES.pending;
  const label = labelOverride ?? status.replace(/-/g, " ");
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide ${style.bg} ${style.text}`}
    >
      {style.icon}
      {label}
    </span>
  );
}

export function ProvenanceTag({ provenance }: { provenance: string }) {
  const labels: Record<string, string> = {
    "publicly-discovered": "Publicly discovered",
    "administrator-confirmed": "Administrator confirmed",
    "manually-entered": "Manually entered",
    "not-available": "Not available",
  };
  return (
    <span className="inline-flex items-center rounded-full border border-cool-grey px-2.5 py-0.5 text-[10px] font-medium text-secondary-text">
      {labels[provenance] ?? provenance}
    </span>
  );
}
