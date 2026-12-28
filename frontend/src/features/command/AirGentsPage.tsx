import { useState } from "react";
import { useAppStore } from "../../store/useAppStore";
import { AIRGENTS } from "../../lib/content";
import { AirGentIcon } from "../../components/ui/AirGentIcon";
import { StatusPill, DemoBadge } from "../../components/ui/Badges";
import type { AirGentId } from "../../models";

export function AirGentsPage() {
  const { session, airGentDeployments } = useAppStore();
  const [openId, setOpenId] = useState<AirGentId | null>(null);

  const deployments = airGentDeployments.filter((d) => d.hospitalId === session.activeHospitalId);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold text-midnight-navy">AirGents</h1>
        <DemoBadge />
      </div>
      <p className="mt-2 max-w-xl text-secondary-text">
        Five specialised operational agents, coordinated by one orchestrator under CLINOVA.
      </p>

      <div className="mt-6 space-y-3">
        {AIRGENTS.map((agent) => {
          const agentId = agent.id as AirGentId;
          const deployment = deployments.find((d) => d.agentId === agentId);
          const isOpen = openId === agentId;
          return (
            <div key={agent.id} className="rounded-2xl border border-cool-grey bg-pure-white">
              <button
                onClick={() => setOpenId(isOpen ? null : agentId)}
                className="flex w-full items-center justify-between gap-4 p-5 text-left"
              >
                <div className="flex items-center gap-4">
                  <AirGentIcon agentId={agentId} />
                  <div>
                    <p className="text-sm font-semibold text-body-text">
                      {agent.name} — {agent.role}
                    </p>
                    <p className="text-xs text-secondary-text">{agent.zone}</p>
                  </div>
                </div>
                <StatusPill
                  status={deployment?.enabled ? "completed" : "pending"}
                  labelOverride={deployment?.enabled ? "Active" : "Disabled"}
                />
              </button>
              {isOpen && (
                <div className="border-t border-cool-grey p-5">
                  <p className="text-xs text-secondary-text">{agent.description}</p>
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-secondary-text">
                        Assigned departments
                      </p>
                      <p className="mt-1 text-sm text-body-text">
                        {deployment?.assignedDepartmentIds.length || 0} assigned
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-secondary-text">
                        Assigned zones
                      </p>
                      <p className="mt-1 text-sm text-body-text">{deployment?.assignedZoneIds.length || 0} assigned</p>
                    </div>
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-secondary-text">Languages</p>
                      <p className="mt-1 text-sm text-body-text">
                        {deployment?.supportedLanguages.join(", ").toUpperCase() || "None"}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-secondary-text">
                        Configuration status
                      </p>
                      <p className="mt-1 text-sm text-body-text">{deployment?.status ?? "not-configured"}</p>
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
