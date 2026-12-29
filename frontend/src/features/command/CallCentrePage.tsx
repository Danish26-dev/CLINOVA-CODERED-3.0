import { Wifi, WifiOff } from "lucide-react";
import { useLiveCallStore } from "../../store/useLiveCallStore";
import { ModeIndicator } from "../../components/ui/Badges";
import { LiveOperationsPanel } from "./LiveOperationsPanel";

/** Live Reception calls (Vapi + Twilio): transcripts, tools, summaries and escalations. */
export function CallCentrePage() {
  const connectionStatus = useLiveCallStore((s) => s.connectionStatus);
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-midnight-navy">Call Centre</h1>
          <p className="mt-1 text-sm text-secondary-text">Every call to CLINOVA Reception, live: what the caller said, what Reception did, and any escalation.</p>
        </div>
        <div className="flex items-center gap-2">
          {connectionStatus === "connected" ? <Wifi size={16} className="text-cobalt-blue" /> : <WifiOff size={16} className="text-secondary-text" />}
          <ModeIndicator connected={connectionStatus === "connected"} />
        </div>
      </div>
      <div className="mt-8">
        <div className="mb-3 flex items-center gap-2">
          <p className="text-sm font-semibold text-body-text">Live Reception</p>
          <span className="rounded-full bg-cobalt-blue/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-cobalt-blue">VAPI + TWILIO · LIVE</span>
        </div>
        <LiveOperationsPanel />
      </div>
    </div>
  );
}
