import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useNavigate } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { Container, SectionHeading, CtaButton } from "../shared/Primitives";
import { SectionReveal } from "../shared/SectionReveal";
import { AIRGENTS, BRAND, type AirGentId } from "../../lib/content";
import { useIsMobile } from "../../hooks/useMediaQuery";

// orbital positions around a central orchestrator, expressed as percentage offsets
const ORBIT_POSITIONS: Record<AirGentId, { x: number; y: number }> = {
  arriva: { x: -34, y: -26 },
  navix: { x: 34, y: -26 },
  consulta: { x: 40, y: 22 },
  servix: { x: 0, y: 40 },
  continua: { x: -40, y: 22 },
};

export function AirGents() {
  const [active, setActive] = useState<AirGentId | null>(null);
  const isMobile = useIsMobile();
  const navigate = useNavigate();
  const activeAgent = AIRGENTS.find((a) => a.id === active);

  return (
    <section id="airgents" className="bg-soft-white py-24 md:py-32">
      <Container>
        <SectionReveal>
          <SectionHeading
            align="center"
            lines={["FIVE SPECIALISED AGENTS.", "ONE COORDINATED HOSPITAL JOURNEY."]}
          />
          <p className="mx-auto mt-6 max-w-xl text-center text-base text-secondary-text">
            Specialised software agents, coordinated by one orchestrator and sharing one patient
            journey context — not independent chatbots, not physical robots.
          </p>
        </SectionReveal>

        {isMobile ? (
          /* mobile: vertical connected list, same information, simpler interaction */
          <SectionReveal delay={0.1} className="mt-14 flex flex-col gap-3">
            {AIRGENTS.map((agent) => (
              <button
                key={agent.id}
                onClick={() => setActive(active === agent.id ? null : agent.id)}
                className="rounded-2xl border border-midnight-navy/10 bg-pure-white p-5 text-left transition-colors"
                style={{
                  borderColor: active === agent.id ? agent.color : undefined,
                }}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold tracking-wide" style={{ color: agent.color }}>
                    {agent.name}
                  </span>
                  <span className="text-xs text-secondary-text">{agent.zone}</span>
                </div>
                <p className="mt-1 text-sm font-semibold text-midnight-navy">{agent.role}</p>
                <AnimatePresence>
                  {active === agent.id && (
                    <motion.p
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      className="mt-2 overflow-hidden text-sm leading-relaxed text-secondary-text"
                    >
                      {agent.description}
                    </motion.p>
                  )}
                </AnimatePresence>
              </button>
            ))}
          </SectionReveal>
        ) : (
          /* desktop: orbital layout around a central orchestrator node */
          <SectionReveal delay={0.1} className="relative mx-auto mt-16 aspect-[16/11] max-w-3xl">
            <svg className="absolute inset-0 h-full w-full" aria-hidden>
              {AIRGENTS.map((agent) => {
                const pos = ORBIT_POSITIONS[agent.id];
                const cx = 50 + pos.x;
                const cy = 50 + pos.y;
                return (
                  <motion.line
                    key={agent.id}
                    x1="50%"
                    y1="50%"
                    x2={`${cx}%`}
                    y2={`${cy}%`}
                    stroke={active === agent.id ? agent.color : BRAND.coolGrey}
                    strokeWidth={active === agent.id ? 2 : 1.25}
                    strokeDasharray={active === agent.id ? "0" : "4,5"}
                    initial={{ pathLength: 0, opacity: 0 }}
                    whileInView={{ pathLength: 1, opacity: 1 }}
                    viewport={{ once: true }}
                    transition={{ duration: 0.8, delay: 0.2 }}
                  />
                );
              })}
            </svg>

            {/* central orchestrator */}
            <div className="absolute left-1/2 top-1/2 flex h-24 w-24 -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center rounded-full border-2 border-cobalt-blue bg-pure-white text-center shadow-lg">
              <span className="text-[10px] font-bold uppercase tracking-wider text-midnight-navy">
                Orchestrator
              </span>
            </div>

            {AIRGENTS.map((agent) => {
              const pos = ORBIT_POSITIONS[agent.id];
              const isActive = active === agent.id;
              return (
                <button
                  key={agent.id}
                  onClick={() => setActive(isActive ? null : agent.id)}
                  onMouseEnter={() => setActive(agent.id)}
                  onMouseLeave={() => setActive(null)}
                  className="absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-2 transition-transform"
                  style={{
                    left: `${50 + pos.x}%`,
                    top: `${50 + pos.y}%`,
                    transform: `translate(-50%, -50%) scale(${isActive ? 1.1 : 1})`,
                  }}
                >
                  <span
                    className="flex h-14 w-14 items-center justify-center rounded-2xl text-xs font-bold text-pure-white shadow-md transition-all"
                    style={{
                      backgroundColor: agent.color,
                      boxShadow: isActive ? `0 0 0 6px ${agent.color}22` : undefined,
                    }}
                  >
                    {agent.name.slice(0, 2)}
                  </span>
                  <span className="whitespace-nowrap text-xs font-semibold text-midnight-navy">
                    {agent.name}
                  </span>
                </button>
              );
            })}
          </SectionReveal>
        )}

        {/* detail panel for desktop hover/click state */}
        {!isMobile && (
          <div className="mx-auto mt-10 min-h-[92px] max-w-md text-center">
            <AnimatePresence mode="wait">
              {activeAgent ? (
                <motion.div
                  key={activeAgent.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.25 }}
                >
                  <p className="text-sm font-bold tracking-wide" style={{ color: activeAgent.color }}>
                    {activeAgent.name} — {activeAgent.role}
                  </p>
                  <p className="mt-2 text-sm leading-relaxed text-secondary-text">
                    {activeAgent.description}
                  </p>
                  <p className="mt-1 text-xs font-medium uppercase tracking-wide text-secondary-text">
                    Zone: {activeAgent.zone}
                  </p>
                </motion.div>
              ) : (
                <motion.p
                  key="placeholder"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className="text-sm text-secondary-text"
                >
                  Hover or select an agent to see its responsibility and hospital zone.
                </motion.p>
              )}
            </AnimatePresence>
          </div>
        )}

        <SectionReveal delay={0.1} className="mt-10 text-center">
          <CtaButton variant="secondary" onClick={() => navigate("/airgents")}>
            See Full AirGent Details
            <ArrowRight size={16} />
          </CtaButton>
        </SectionReveal>
      </Container>
    </section>
  );
}
