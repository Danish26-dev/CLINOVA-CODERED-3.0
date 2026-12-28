import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { useOnboardingStore, SUPPORTED_LANGUAGES } from "../../store/useOnboardingStore";
import { AIRGENTS } from "../../lib/content";
import { AirGentIcon } from "../../components/ui/AirGentIcon";
import { StatusPill } from "../../components/ui/Badges";
import { PrimaryButton, SecondaryButton } from "../../components/ui/Form";
import type { AirGentId, Language } from "../../models";

export function AirGentsStep() {
  const navigate = useNavigate();
  const { draft, initAirGentsForHospital, toggleAirGent } = useOnboardingStore();
  const [expanded, setExpanded] = useState<AirGentId | null>(null);

  useEffect(() => {
    if (draft.hospitalId) initAirGentsForHospital(draft.hospitalId);
  }, [draft.hospitalId, initAirGentsForHospital]);

  const getDeployment = (agentId: AirGentId) => draft.airGents.find((a) => a.agentId === agentId);

  const configuredCount = draft.airGents.filter((a) => a.enabled).length;

  return (
    <div>
      <h1 className="text-2xl font-semibold text-midnight-navy md:text-3xl">
        Five specialised agents. One coordinated hospital journey.
      </h1>
      <p className="mt-2 max-w-xl text-secondary-text">
        Enable each AirGent and assign it to the relevant departments. All five share the same
        orchestration context under CLINOVA — they are not independent assistants.
      </p>

      {/* central orchestrator visual */}
      <div className="mt-8 flex items-center justify-center gap-6 overflow-x-auto py-4">
        {AIRGENTS.map((agent, i) => {
          const deployment = getDeployment(agent.id as AirGentId);
          return (
            <motion.div
              key={agent.id}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.08 }}
              className="flex flex-col items-center gap-1.5"
            >
              <AirGentIcon agentId={agent.id as AirGentId} size={44} />
              <span className="text-[11px] font-bold text-midnight-navy">{agent.name}</span>
              <span
                className={`h-1.5 w-1.5 rounded-full ${deployment?.enabled ? "bg-cobalt-blue" : "bg-cool-grey"}`}
              />
            </motion.div>
          );
        })}
      </div>
      <p className="text-center text-xs text-secondary-text">
        {configuredCount} of 5 AirGents enabled
      </p>

      <div className="mt-6 space-y-3">
        {AIRGENTS.map((agent) => {
          const agentId = agent.id as AirGentId;
          const deployment = getDeployment(agentId);
          const isOpen = expanded === agentId;
          return (
            <div key={agent.id} className="rounded-2xl border border-cool-grey bg-pure-white">
              <div
                role="button"
                tabIndex={0}
                onClick={() => setExpanded(isOpen ? null : agentId)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setExpanded(isOpen ? null : agentId);
                  }
                }}
                className="flex w-full cursor-pointer items-center justify-between gap-4 p-5 text-left"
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
                <div className="flex items-center gap-3">
                  <StatusPill
                    status={deployment?.enabled ? "completed" : "pending"}
                    labelOverride={deployment?.enabled ? "Enabled" : "Disabled"}
                  />
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleAirGent(agentId, { enabled: !deployment?.enabled, status: !deployment?.enabled ? "configured" : "not-configured" });
                    }}
                    aria-label={`${deployment?.enabled ? "Disable" : "Enable"} ${agent.name}`}
                    className={`relative h-6 w-11 rounded-full transition-colors ${
                      deployment?.enabled ? "bg-cobalt-blue" : "bg-cool-grey"
                    }`}
                  >
                    <motion.span
                      className="absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-pure-white"
                      animate={{ x: deployment?.enabled ? 20 : 0 }}
                      transition={{ type: "spring", stiffness: 400, damping: 28 }}
                    />
                  </button>
                </div>
              </div>

              {isOpen && (
                <div className="border-t border-cool-grey p-5">
                  <p className="text-xs text-secondary-text">{agent.description}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {agent.capabilities.map((cap) => (
                      <span key={cap} className="rounded-full bg-cool-grey px-2.5 py-1 text-[11px] text-body-text">
                        {cap}
                      </span>
                    ))}
                  </div>
                  <div className="mt-4">
                    <p className="mb-1.5 text-xs font-semibold text-body-text">Supported Languages</p>
                    <div className="flex gap-2">
                      {SUPPORTED_LANGUAGES.map((l) => {
                        const active = deployment?.supportedLanguages.includes(l.id);
                        return (
                          <button
                            key={l.id}
                            onClick={() => {
                              const current = deployment?.supportedLanguages ?? [];
                              const next: Language[] = active
                                ? current.filter((x) => x !== l.id)
                                : [...current, l.id];
                              toggleAirGent(agentId, { supportedLanguages: next });
                            }}
                            className={`rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors ${
                              active ? "border-cobalt-blue bg-cobalt-blue text-pure-white" : "border-cool-grey text-secondary-text"
                            }`}
                          >
                            {l.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-8 flex justify-between">
        <SecondaryButton onClick={() => navigate("/hospital/onboarding/reception")}>Back</SecondaryButton>
        <PrimaryButton onClick={() => navigate("/hospital/onboarding/spatial")}>
          Continue to Spatial Mapping
        </PrimaryButton>
      </div>
    </div>
  );
}
