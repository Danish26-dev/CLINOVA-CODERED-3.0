import { useNavigate } from "react-router-dom";
import { AgentAvatar } from "../airgent-app/AgentAvatar";
import { AGENT_COLOR, AGENT_ROLE } from "../airgent-app/agents";
import { useCommandData, type AirgentActivity } from "../../services/commandApi";

const DOES: Record<string, string> = {
  ARRIVA: "Checks patients in with the last 4 digits of their number, asks which booking, and verifies the name's initial.",
  NAVIX: "Gives directions at the first turn and offers a step-free route.",
  CONSULTA: "Verifies the appointment time at the department and tells the doctor the patient has arrived.",
  SERVIX: "Guides patients to lab tests or the pharmacy after the consultation.",
  CONTINUA: "Handles billing preference and offers the path to the patient's next booking.",
};

/** The five AirGents: what each one did today, from patient journeys. */
export function AirGentsPage() {
  const navigate = useNavigate();
  const { data, error } = useCommandData<AirgentActivity>("/api/airgents/activity", ["clinova:journey:updated", "clinova:airgents:deployed"], 20_000);

  return (
    <div>
      <h1 className="text-2xl font-semibold text-midnight-navy">AirGents</h1>
      <p className="mt-1 text-sm text-secondary-text">On-site agents in the patient app. Patients meet each one within 200 inches (5.08 m) on their path. Updates live.</p>
      {error && <p className="mt-4 rounded-xl bg-bright-red/5 p-3 text-sm text-bright-red">{error}</p>}

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        {(data?.agents ?? []).map((a) => (
          <div key={a.agent} className="flex gap-4 rounded-2xl border border-cool-grey bg-pure-white p-5">
            <AgentAvatar agent={a.agent} size={64} speaking={a.withPatientsNow > 0} />
            <div className="min-w-0 flex-1">
              <p className="text-base font-bold" style={{ color: AGENT_COLOR[a.agent] }}>{a.agent}</p>
              <p className="text-xs text-secondary-text">{AGENT_ROLE[a.agent]}</p>
              <p className="mt-2 text-xs text-body-text">{DOES[a.agent]}</p>
              <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                <Mini label="Patients today" value={a.metToday} />
                <Mini label="Answers today" value={a.answersToday} />
                <Mini label="With patients now" value={a.withPatientsNow} />
              </div>
              <p className="mt-2 text-[11px] text-secondary-text">
                On {a.placedOnPaths} path{a.placedOnPaths === 1 ? "" : "s"} · last active {a.lastActivityAt ? new Date(a.lastActivityAt).toLocaleString() : "never"}
              </p>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-6 rounded-2xl border border-cool-grey bg-pure-white p-5">
        <div className="flex items-center justify-between">
          <p className="text-sm font-semibold text-body-text">Deployed paths</p>
          <button onClick={() => navigate("/hospital/command/deploy-airgents")} className="text-xs font-semibold text-cobalt-blue">Deploy or add a path →</button>
        </div>
        {data && data.paths.length === 0 && <p className="mt-2 text-xs text-secondary-text">No paths yet.</p>}
        <ul className="mt-3 space-y-2">
          {data?.paths.map((p) => (
            <li key={p.deploymentId} className="flex items-center justify-between rounded-xl bg-soft-white px-4 py-2 text-sm">
              <span className="font-semibold text-body-text">To {p.destinationName ?? "—"}{p.demo && <span className="ml-2 rounded-full bg-cobalt-blue/10 px-2 py-0.5 text-[10px] font-bold text-cobalt-blue">DEMO</span>}</span>
              <span className="text-xs text-secondary-text">{p.pathLengthM.toFixed(1)} m · {p.trackingMode === "compass" ? "compass mode" : "AR mode"}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function Mini({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl bg-soft-white py-2">
      <p className="text-lg font-bold text-midnight-navy">{value}</p>
      <p className="text-[10px] text-secondary-text">{label}</p>
    </div>
  );
}
