import { useNavigate } from "react-router-dom";
import { Building2, CalendarClock, MapPin, PhoneCall, Route as RouteIcon } from "lucide-react";
import { usePortal } from "../../app/layouts/PatientLayout";
import { startHospitalVisit } from "../../services/patientPortalApi";
import { AgentAvatar } from "../airgent-app/AgentAvatar";
import { AGENTS, AGENT_COLOR } from "../airgent-app/agents";

const prettyDate = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });

export function PatientHomePage() {
  const navigate = useNavigate();
  const { me, error } = usePortal();

  if (!me) return <div className="px-4 py-6 text-sm text-secondary-text">{error ?? "Loading your CLINOVA…"}</div>;
  const upcoming = me.appointments.filter((a) => a.upcoming);
  const j = me.journey;
  const onVisit = j?.checkedIn ? upcoming.find((a) => a.appointmentId === j.appointmentId) ?? null : null;

  return (
    <div className="px-4 py-6">
      <h1 className="text-xl font-semibold text-midnight-navy">Hi{me.patient.firstName ? `, ${me.patient.firstName}` : ""}</h1>
      <p className="text-xs text-secondary-text">Logged in with {me.patient.phone}</p>

      <div className="mt-5 rounded-2xl bg-midnight-navy p-5 text-soft-white">
        <div className="flex items-center gap-2">
          <Building2 size={16} className="text-cobalt-blue" />
          <p className="text-sm font-semibold">{me.hospital.name}</p>
        </div>
        <div className="mt-3 flex gap-1">{AGENTS.map((a) => <AgentAvatar key={a} agent={a} size={38} dim={!!j?.checkedIn && !j.agentsMet.includes(a)} speaking={j?.checkedIn ? j.activeAgent === a : false} />)}</div>
        {j?.checkedIn ? (
          <p className="mt-2 text-sm">
            You're checked in{onVisit ? ` for ${onVisit.department}` : ""}. Now with <span style={{ color: AGENT_COLOR[j.activeAgent ?? "ARRIVA"] }}>{j.activeAgent ?? "ARRIVA"}</span>.
          </p>
        ) : (
          <p className="mt-2 text-xs text-cool-grey">Your AirGents meet you at the hospital: ARRIVA checks you in, then NAVIX, CONSULTA, SERVIX and CONTINUA guide you.</p>
        )}
        {j?.checkedIn && (
          <button
            onClick={() => navigate(startHospitalVisit(me, { resume: true }))}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-pure-white py-3 text-sm font-semibold text-midnight-navy"
          >
            <MapPin size={16} /> Continue my visit{onVisit ? ` (${onVisit.department})` : ""}
          </button>
        )}
        <button
          disabled={upcoming.length === 0}
          onClick={() => navigate(startHospitalVisit(me))}
          className={`flex w-full items-center justify-center gap-2 rounded-xl py-3 text-sm font-semibold disabled:opacity-50 ${j?.checkedIn ? "mt-2 border border-pure-white/40 text-pure-white" : "mt-4 bg-pure-white text-midnight-navy"}`}
        >
          <MapPin size={16} /> {j?.checkedIn ? "Check in for another booking" : `I'm at the hospital: check in with ARRIVA${upcoming.length > 1 ? ` (${upcoming.length} bookings)` : ""}`}
        </button>
      </div>

      <div className="mt-4 rounded-2xl border border-cool-grey bg-pure-white p-5">
        <div className="flex items-center gap-2 text-secondary-text">
          <CalendarClock size={16} />
          <p className="text-xs font-semibold uppercase tracking-wide">Upcoming appointments</p>
        </div>
        {upcoming.length === 0 ? (
          <p className="mt-2 text-sm text-body-text">No upcoming appointments. Call CLINOVA Reception to book one.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {upcoming.slice(0, 3).map((a) => (
              <li key={a.appointmentId} className="flex items-center justify-between rounded-xl bg-soft-white px-3 py-2">
                <span className="text-sm font-semibold text-body-text">{a.department}</span>
                <span className="text-xs text-secondary-text">{prettyDate(a.date)} · {a.time}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="mt-6 grid grid-cols-2 gap-3">
        <button onClick={() => navigate("/patient/journey")} className="rounded-2xl border border-cool-grey bg-pure-white p-4 text-center">
          <RouteIcon size={18} className="mx-auto text-cobalt-blue" />
          <p className="mt-2 text-xs font-semibold text-body-text">My journey</p>
        </button>
        <button onClick={() => navigate("/patient/reception")} className="rounded-2xl border border-cool-grey bg-pure-white p-4 text-center">
          <PhoneCall size={18} className="mx-auto text-cobalt-blue" />
          <p className="mt-2 text-xs font-semibold text-body-text">Contact Reception</p>
        </button>
      </div>
    </div>
  );
}
