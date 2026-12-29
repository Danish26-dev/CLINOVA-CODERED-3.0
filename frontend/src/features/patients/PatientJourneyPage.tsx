import { usePortal } from "../../app/layouts/PatientLayout";
import { AgentAvatar } from "../airgent-app/AgentAvatar";
import { AGENTS, AGENT_COLOR, AGENT_ROLE } from "../airgent-app/agents";

const ACTION_LABEL: Record<string, string> = {
  "checked-in": "Checked in",
  "patient-within-radius": "You reached this AirGent",
  "patient-answered": "You answered",
};

/** The live hospital visit: which AirGents you've met and what you told them. */
export function PatientJourneyPage() {
  const { me, error } = usePortal();
  if (!me) return <div className="px-4 py-6 text-sm text-secondary-text">{error ?? "Loading…"}</div>;
  const j = me.journey;

  return (
    <div className="px-4 py-6">
      <h1 className="text-xl font-semibold text-midnight-navy">Your journey</h1>
      {!j?.checkedIn ? (
        <p className="mt-2 text-sm text-secondary-text">Your journey starts when ARRIVA checks you in at the hospital (Home → I'm at the hospital).</p>
      ) : (
        <p className="mt-1 text-xs text-secondary-text">Updates live while you walk.</p>
      )}

      <div className="mt-5 space-y-2">
        {AGENTS.map((a) => {
          const met = !!j?.checkedIn && j.agentsMet.includes(a);
          const now = !!j?.checkedIn && j.activeAgent === a;
          return (
            <div key={a} className={`flex items-center gap-3 rounded-2xl border p-3 ${now ? "border-midnight-navy bg-midnight-navy/5" : "border-cool-grey bg-pure-white"}`}>
              <AgentAvatar agent={a} size={48} dim={!met} speaking={now} />
              <div className="flex-1">
                <p className="text-sm font-semibold" style={{ color: AGENT_COLOR[a] }}>{a}</p>
                <p className="text-xs text-secondary-text">{AGENT_ROLE[a]}</p>
              </div>
              <span className="text-xs font-semibold text-secondary-text">{now ? "with you now" : met ? "met" : ""}</span>
            </div>
          );
        })}
      </div>

      {j?.checkedIn && j.recent.length > 0 && (
        <div className="mt-6">
          <p className="text-xs font-semibold uppercase tracking-wide text-secondary-text">Latest</p>
          <ul className="mt-2 space-y-2">
            {j.recent.map((r, i) => (
              <li key={i} className="rounded-xl bg-pure-white p-3 text-xs text-body-text">
                <span className="font-semibold" style={{ color: AGENT_COLOR[r.agent] }}>{r.agent}</span> · {new Date(r.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · {ACTION_LABEL[r.action] ?? r.action}
                {r.action === "patient-answered" && r.detail ? `: ${r.detail.split("→").pop()?.trim()}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
