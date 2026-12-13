import { useAppStore } from "../../store/useAppStore";
import { StatusPill, DemoBadge } from "../../components/ui/Badges";
import { AlertTriangle } from "lucide-react";

export function EscalationsPage() {
  const session = useAppStore((s) => s.session);
  const escalations = useAppStore((s) => s.escalations);
  const staff = useAppStore((s) => s.staff);

  const hospitalEscalations = escalations.filter((e) => e.hospitalId === session.activeHospitalId);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold text-midnight-navy">Escalations</h1>
        <DemoBadge />
      </div>

      {hospitalEscalations.length === 0 ? (
        <div className="mt-8 flex flex-col items-center gap-3 rounded-2xl border border-dashed border-cool-grey py-16 text-center">
          <AlertTriangle size={28} className="text-secondary-text" />
          <p className="text-sm font-semibold text-body-text">No open escalations</p>
          <p className="max-w-sm text-xs text-secondary-text">
            Escalations raised during Call Centre simulations or patient journeys will appear here,
            each requiring explicit human review — CLINOVA does not simulate clinical
            decision-making.
          </p>
        </div>
      ) : (
        <div className="mt-6 space-y-3">
          {hospitalEscalations.map((esc) => {
            const assigned = staff.find((s) => s.id === esc.assignedStaffId);
            return (
              <div key={esc.id} className="rounded-2xl border border-cool-grey bg-pure-white p-5">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-semibold text-body-text">{esc.reason}</p>
                  <StatusPill status={esc.status === "open" ? "escalated" : esc.status === "resolved" ? "completed" : "active"} />
                </div>
                <p className="mt-1 text-xs text-secondary-text">
                  Urgency: {esc.urgency} · {new Date(esc.timestamp).toLocaleString()}
                </p>
                {assigned && <p className="mt-1 text-xs text-secondary-text">Assigned to {assigned.name}</p>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
