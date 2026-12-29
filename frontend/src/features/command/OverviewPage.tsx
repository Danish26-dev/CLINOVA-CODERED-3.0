import { useNavigate } from "react-router-dom";
import { PhoneCall, Route as RouteIcon, AlertTriangle, CalendarClock, MapPinned, Users } from "lucide-react";
import { Card } from "../../components/ui/Form";
import { useCommandData, toDate, type Overview } from "../../services/commandApi";
import { AgentAvatar } from "../airgent-app/AgentAvatar";
import { AGENTS } from "../airgent-app/agents";

const EVENTS = ["clinova:call:incoming", "clinova:call:completed", "clinova:escalation:created", "clinova:escalation:updated", "clinova:journey:updated", "clinova:appointment:updated", "clinova:airgents:deployed"];

const ACTION_LABEL: Record<string, string> = {
  "appointment-booked": "Appointment booked",
  "appointment-rescheduled": "Appointment rescheduled",
  "appointment-cancelled": "Appointment cancelled",
  "escalation-created": "Escalation raised",
  "emergency-escalation-created": "Emergency detected by Guard",
  "call-transfer-requested": "Call transferred to the escalation desk",
  "call-transfer-failed": "Call transfer failed",
  "patient-checked-in": "Patient checked in with ARRIVA",
  "patient-login": "Patient logged in to the app",
  "airgents-deployed": "AirGents path deployed",
  "hospital-settings-updated": "Hospital settings updated",
};

/** CLINOVA Command overview: live numbers from the real system. */
export function OverviewPage() {
  const navigate = useNavigate();
  const { data, error } = useCommandData<Overview>("/api/overview", EVENTS, 20_000);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-midnight-navy">Overview</h1>
          <p className="mt-1 text-sm text-secondary-text">{data?.hospital.name ?? "…"} · live from CLINOVA Reception, AirGents and Firestore</p>
        </div>
      </div>
      {error && <p className="mt-4 rounded-xl bg-bright-red/5 p-3 text-sm text-bright-red">{error}</p>}

      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <SummaryCard icon={PhoneCall} label={`Active calls · ${data?.calls.today ?? 0} today`} value={data ? String(data.calls.active) : "…"} onClick={() => navigate("/hospital/command/call-centre")} />
        <SummaryCard icon={CalendarClock} label={`Upcoming appointments · ${data?.appointments.today ?? 0} today`} value={data ? String(data.appointments.upcoming) : "…"} onClick={() => navigate("/hospital/command/appointments")} />
        <SummaryCard
          icon={AlertTriangle}
          label={data?.escalations.emergency ? `Open escalations · ${data.escalations.emergency} emergency` : "Open escalations"}
          value={data ? String(data.escalations.open) : "…"}
          tone={data && data.escalations.open > 0 ? "alert" : "default"}
          onClick={() => navigate("/hospital/command/escalations")}
        />
        <SummaryCard icon={RouteIcon} label="Patients on site (checked in)" value={data ? String(data.journeys.onSite) : "…"} onClick={() => navigate("/hospital/command/journeys")} />
        <SummaryCard icon={MapPinned} label={data?.airgents.destinations.length ? `AirGent paths: ${data.airgents.destinations.join(", ")}` : "AirGent paths deployed"} value={data ? String(data.airgents.activePaths) : "…"} onClick={() => navigate("/hospital/command/deploy-airgents")} />
        <SummaryCard icon={Users} label="Patients on record" value={data ? String(data.patients.total) : "…"} onClick={() => navigate("/hospital/command/appointments")} />
      </div>

      <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <p className="mb-3 text-sm font-semibold text-body-text">Next appointments</p>
          {data && data.appointments.next.length === 0 && <p className="text-xs text-secondary-text">No upcoming appointments.</p>}
          <ul className="space-y-2">
            {data?.appointments.next.map((a) => (
              <li key={a.appointmentId} className="flex items-center justify-between rounded-xl bg-soft-white px-3 py-2 text-sm">
                <span className="font-semibold text-body-text">{a.department}</span>
                <span className="text-xs text-secondary-text">{a.date} · {a.time}</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <p className="mb-3 text-sm font-semibold text-body-text">Recent calls</p>
          {data && data.calls.recent.length === 0 && <p className="text-xs text-secondary-text">No calls yet.</p>}
          <ul className="space-y-2">
            {data?.calls.recent.map((c) => (
              <li key={c.callId} className="flex items-center justify-between rounded-xl bg-soft-white px-3 py-2 text-sm">
                <span className="font-mono-clinova text-body-text">{c.callerNumberMasked}</span>
                <span className="text-xs text-secondary-text">
                  {c.startedAt ? new Date(c.startedAt).toLocaleString() : "—"} · {c.status}
                  {c.escalationStatus !== "none" && <span className="ml-1 font-semibold text-bright-red">escalated</span>}
                </span>
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <p className="mb-3 text-sm font-semibold text-body-text">AirGents</p>
          <div className="flex gap-3">{AGENTS.map((a) => <AgentAvatar key={a} agent={a} size={44} dim={!data?.airgents.activePaths} />)}</div>
          <button onClick={() => navigate("/hospital/command/airgents")} className="mt-3 text-xs font-semibold text-cobalt-blue">See today's AirGent activity →</button>
        </Card>
        <Card>
          <p className="mb-3 text-sm font-semibold text-body-text">Latest activity</p>
          <ul className="space-y-1.5">
            {data?.activity.map((a, i) => (
              <li key={i} className="flex justify-between gap-3 text-xs">
                <span className="text-body-text">{ACTION_LABEL[a.action] ?? a.action.replace(/-/g, " ")}</span>
                <span className="shrink-0 text-secondary-text">{toDate(a.timestamp)?.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) ?? ""}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}

function SummaryCard({ icon: Icon, label, value, tone = "default", onClick }: { icon: typeof PhoneCall; label: string; value: string; tone?: "default" | "alert"; onClick: () => void }) {
  return (
    <button onClick={onClick} className="rounded-2xl border border-cool-grey bg-pure-white p-5 text-left transition-colors hover:border-cobalt-blue">
      <Icon size={18} className={tone === "alert" ? "text-bright-red" : "text-cobalt-blue"} />
      <p className="mt-3 text-2xl font-bold text-midnight-navy">{value}</p>
      <p className="mt-1 text-xs text-secondary-text">{label}</p>
    </button>
  );
}
