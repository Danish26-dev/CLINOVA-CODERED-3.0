import { useNavigate } from "react-router-dom";
import { PhoneCall, Bot, Route as RouteIcon, AlertTriangle, CalendarClock, MapPinned } from "lucide-react";
import { useAppStore } from "../../store/useAppStore";
import { useCallStore } from "../../store/useCallStore";
import { AirGentIcon } from "../../components/ui/AirGentIcon";
import { DemoBadge, StatusPill } from "../../components/ui/Badges";
import { Card } from "../../components/ui/Form";
import type { AirGentId } from "../../models";

export function OverviewPage() {
  const navigate = useNavigate();
  const { session, journeys, appointments, airGentDeployments, escalations, receptionConfigs } = useAppStore();
  const sessions = useCallStore((s) => s.sessions);

  const hospitalJourneys = journeys.filter((j) => j.hospitalId === session.activeHospitalId);
  const activeJourneys = hospitalJourneys.filter((j) => j.stages.some((s) => s.status === "active"));
  const upcomingAppointments = appointments.filter((a) => a.hospitalId === session.activeHospitalId && a.status === "scheduled");
  const enabledAgents = airGentDeployments.filter((a) => a.hospitalId === session.activeHospitalId && a.enabled);
  const openEscalations = escalations.filter((e) => e.hospitalId === session.activeHospitalId && e.status === "open");
  const reception = receptionConfigs.find((r) => r.hospitalId === session.activeHospitalId);
  const activeCalls = sessions.filter((s) => s.status === "active" || s.status === "assistant-speaking");

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold text-midnight-navy">Overview</h1>
        <DemoBadge />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <SummaryCard
          icon={PhoneCall}
          label="Reception Status"
          value={reception?.integrationStatus === "configured-in-vapi" ? "Configured" : "Preview Mode"}
          onClick={() => navigate("/hospital/command/reception")}
        />
        <SummaryCard
          icon={PhoneCall}
          label="Active Calls"
          value={String(activeCalls.length)}
          onClick={() => navigate("/hospital/command/call-centre")}
        />
        <SummaryCard
          icon={RouteIcon}
          label="Active Patient Journeys"
          value={String(activeJourneys.length)}
          onClick={() => navigate("/hospital/command/journeys")}
        />
        <SummaryCard
          icon={Bot}
          label="AirGents Enabled"
          value={`${enabledAgents.length} / 5`}
          onClick={() => navigate("/hospital/command/airgents")}
        />
        <SummaryCard
          icon={CalendarClock}
          label="Upcoming Appointments"
          value={String(upcomingAppointments.length)}
          onClick={() => navigate("/hospital/command/appointments")}
        />
        <SummaryCard
          icon={AlertTriangle}
          label="Open Escalations"
          value={String(openEscalations.length)}
          tone={openEscalations.length > 0 ? "alert" : "default"}
          onClick={() => navigate("/hospital/command/escalations")}
        />
      </div>

      <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <div className="mb-3 flex items-center justify-between">
            <p className="text-sm font-semibold text-body-text">AirGent Activity</p>
            <MapPinned size={16} className="text-secondary-text" />
          </div>
          <div className="flex gap-4">
            {(["arriva", "navix", "consulta", "servix", "continua"] as AirGentId[]).map((id) => {
              const deployment = enabledAgents.find((a) => a.agentId === id);
              return (
                <div key={id} className="flex flex-col items-center gap-1">
                  <div className={!deployment ? "opacity-30" : ""}>
                    <AirGentIcon agentId={id} size={32} />
                  </div>
                  <span className="text-[10px] font-semibold text-secondary-text">{id.toUpperCase()}</span>
                </div>
              );
            })}
          </div>
        </Card>

        <Card>
          <p className="mb-3 text-sm font-semibold text-body-text">Recent Patient Journeys</p>
          <ul className="space-y-2">
            {hospitalJourneys.slice(0, 4).map((j) => (
              <li key={j.id} className="flex items-center justify-between text-sm">
                <span className="text-body-text">Journey {j.id.replace("journey-", "#")}</span>
                <StatusPill status={j.stages.find((s) => s.key === j.currentStageKey)?.status ?? "pending"} labelOverride={j.currentStageKey.replace("-", " ")} />
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}

function SummaryCard({
  icon: Icon,
  label,
  value,
  tone = "default",
  onClick,
}: {
  icon: typeof PhoneCall;
  label: string;
  value: string;
  tone?: "default" | "alert";
  onClick: () => void;
}) {
  return (
    <button onClick={onClick} className="rounded-2xl border border-cool-grey bg-pure-white p-5 text-left transition-colors hover:border-cobalt-blue">
      <Icon size={18} className={tone === "alert" ? "text-bright-red" : "text-cobalt-blue"} />
      <p className="mt-3 text-2xl font-bold text-midnight-navy">{value}</p>
      <p className="mt-1 text-xs text-secondary-text">{label}</p>
    </button>
  );
}
