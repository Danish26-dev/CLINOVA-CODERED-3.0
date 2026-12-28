import { useCallback, useEffect, useState } from "react";
import { getRealtimeSocket } from "../../services/realtimeClient";
import { staffJourneyApi, type StaffJourneyRow } from "../../services/journeyApi";
import { AgentAvatar } from "../airgent-app/AgentAvatar";
import { AGENTS, AGENT_COLOR, type AirGent } from "../airgent-app/agents";

/** Patients on site now: who they are, their booking, and which AirGents they've met. Live. */
export function LiveJourneysPanel() {
  const [rows, setRows] = useState<StaffJourneyRow[]>([]);
  const [loaded, setLoaded] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const r = await staffJourneyApi.list();
      setRows(r.journeys.filter((j) => j.arrival?.status === "CONFIRMED").sort((a, b) => lastAt(b).localeCompare(lastAt(a))));
    } catch {
      /* keep what we have */
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    refresh();
    const s = getRealtimeSocket();
    s.on("clinova:journey:updated", refresh);
    s.on("connect", refresh);
    return () => {
      s.off("clinova:journey:updated", refresh);
      s.off("connect", refresh);
    };
  }, [refresh]);

  if (loaded && rows.length === 0) {
    return <p className="rounded-2xl border border-dashed border-cool-grey p-8 text-center text-sm text-secondary-text">No patients on site yet. When a patient checks in with ARRIVA on the CLINOVA app, they appear here.</p>;
  }

  return (
    <ul className="space-y-3">
      {rows.map((j) => {
        const met = metThisVisit(j);
        // Show the newest line from the furthest agent reached (reports can arrive out of order).
        const last = [...(j.agentTimeline ?? [])].reverse().find((t) => t.agent === j.activeAgent) ?? j.agentTimeline?.at(-1);
        return (
          <li key={j.journeyId} className="rounded-2xl border border-cool-grey bg-pure-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-base font-semibold text-body-text">{j.patientName ?? "Patient"}</p>
                <p className="text-sm text-secondary-text">{j.appointment ? `${j.appointment.departmentId} · ${j.appointment.date} ${j.appointment.time}` : "Checked in"}</p>
              </div>
              <div className="flex items-center gap-1">
                {AGENTS.map((a) => (
                  <span key={a} title={a} className={`rounded-full p-0.5 ${j.activeAgent === a ? "ring-2" : ""}`} style={{ ["--tw-ring-color" as string]: AGENT_COLOR[a] }}>
                    <AgentAvatar agent={a} size={34} dim={!met.has(a)} />
                  </span>
                ))}
              </div>
            </div>
            {last && (
              <p className="mt-3 text-sm text-body-text">
                <span className="font-semibold" style={{ color: AGENT_COLOR[last.agent as AirGent] }}>{last.agent}</span> · {new Date(last.at).toLocaleTimeString()} · {last.detail ?? last.action}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function lastAt(j: StaffJourneyRow): string {
  return j.agentTimeline?.at(-1)?.at ?? "";
}

/** Agents met since the most recent check-in. */
function metThisVisit(j: StaffJourneyRow): Set<AirGent> {
  const t = j.agentTimeline ?? [];
  const i = t.map((x) => x.action).lastIndexOf("checked-in");
  const s = new Set<AirGent>(i >= 0 ? ["ARRIVA"] : []);
  for (const x of t.slice(i + 1)) if (x.action === "patient-within-radius") s.add(x.agent as AirGent);
  return s;
}
