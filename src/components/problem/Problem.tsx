import { useState } from "react";
import { motion } from "framer-motion";
import { Container, SectionHeading } from "../shared/Primitives";
import { SectionReveal } from "../shared/SectionReveal";
import { FRAGMENTED_JOURNEY, BRAND } from "../../lib/content";
import { useReducedMotion } from "../../hooks/useReducedMotion";

const CONNECTED_JOURNEY = ["First Contact", "Registration", "Navigation", "Consultation", "Services", "Continuity"];

export function Problem() {
  const [connected, setConnected] = useState(false);
  const reducedMotion = useReducedMotion();

  return (
    <section id="platform" className="bg-soft-white py-24 md:py-32">
      <Container>
        <SectionReveal>
          <SectionHeading
            lines={["THE PATIENT JOURNEY IS CONNECTED.", "THE HOSPITAL SYSTEMS ARE NOT."]}
          />
          <p className="mt-6 max-w-2xl text-base leading-relaxed text-secondary-text md:text-lg">
            A patient may interact with reception, registration, appointments, consultation,
            diagnostics, billing and follow-up. But these interactions often happen across
            disconnected workflows, forcing patients to repeat information and coordinate their
            own journey.
          </p>
        </SectionReveal>

        {/* toggle-driven before/after journey visualisation */}
        <SectionReveal delay={0.1} className="mt-16">
          <div className="mb-10 flex items-center justify-center gap-4">
            <span
              className={`text-xs font-semibold uppercase tracking-widest transition-colors ${
                !connected ? "text-midnight-navy" : "text-secondary-text/50"
              }`}
            >
              Fragmented
            </span>
            <button
              role="switch"
              aria-checked={connected}
              onClick={() => setConnected((c) => !c)}
              className="relative h-8 w-16 rounded-full bg-midnight-navy/15 transition-colors"
            >
              <motion.span
                className="absolute top-1 left-1 h-6 w-6 rounded-full bg-cobalt-blue"
                animate={{ x: connected ? 32 : 0 }}
                transition={
                  reducedMotion ? { duration: 0 } : { type: "spring", stiffness: 400, damping: 28 }
                }
              />
            </button>
            <span
              className={`text-xs font-semibold uppercase tracking-widest transition-colors ${
                connected ? "text-cobalt-blue" : "text-secondary-text/50"
              }`}
            >
              Connected (CLINOVA)
            </span>
          </div>

          <div className="relative overflow-x-auto pb-4">
            <div className="flex min-w-[720px] items-center justify-between gap-2 md:min-w-0">
              {(connected ? CONNECTED_JOURNEY : FRAGMENTED_JOURNEY).map((step, i) => {
                const total = connected ? CONNECTED_JOURNEY.length : FRAGMENTED_JOURNEY.length;
                const isLast = i === total - 1;
                return (
                  <div key={step} className="flex flex-1 items-center">
                    <motion.div
                      layout
                      className={`flex-1 rounded-2xl border px-4 py-5 text-center transition-colors duration-500 ${
                        connected
                          ? "border-cobalt-blue/50 bg-cobalt-blue/10"
                          : "border-midnight-navy/15 bg-pure-white"
                      }`}
                    >
                      <span
                        className={`text-xs font-semibold md:text-sm ${
                          connected ? "text-midnight-navy" : "text-secondary-text"
                        }`}
                      >
                        {step}
                      </span>
                    </motion.div>
                    {!isLast && (
                      <svg width="32" height="2" className="mx-1 shrink-0 md:w-10">
                        <motion.line
                          x1="0"
                          y1="1"
                          x2="100%"
                          y2="1"
                          stroke={connected ? BRAND.cobaltBlue : BRAND.coolGrey}
                          strokeWidth={connected ? 2 : 2}
                          strokeDasharray={connected ? "0" : "5,5"}
                          initial={false}
                          animate={{ opacity: connected ? 1 : 0.6 }}
                          transition={{ duration: 0.4 }}
                        />
                      </svg>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <p className="mt-8 text-center text-sm font-medium text-secondary-text">
            {connected
              ? "One coordinated patient journey, carried through a single orchestrator."
              : "Six disconnected systems. The patient repeats their story at every stop."}
          </p>
        </SectionReveal>
      </Container>
    </section>
  );
}
