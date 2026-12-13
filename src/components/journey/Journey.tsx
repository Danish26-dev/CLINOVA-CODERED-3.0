import { motion } from "framer-motion";
import { Container, SectionHeading } from "../shared/Primitives";
import { SectionReveal, EASE_OUT } from "../shared/SectionReveal";
import { JOURNEY_STAGES, AIRGENTS, BRAND } from "../../lib/content";

function agentColor(agentId: string) {
  if (agentId === "reception") return BRAND.cobaltBlue;
  return AIRGENTS.find((a) => a.id === agentId)?.color ?? BRAND.cobaltBlue;
}

function agentLabel(agentId: string) {
  if (agentId === "reception") return "CLINOVA Reception";
  return AIRGENTS.find((a) => a.id === agentId)?.name ?? agentId;
}

export function Journey() {
  return (
    <section id="how-it-works" className="bg-soft-white py-24 md:py-32">
      <Container>
        <SectionReveal>
          <SectionHeading align="center" lines={["FROM THE FIRST CALL TO THE FINAL FOLLOW-UP."]} />
        </SectionReveal>

        <div className="relative mt-16">
          {/* vertical spine, draws in on scroll */}
          <motion.div
            className="absolute left-5 top-0 bottom-0 w-px bg-midnight-navy/10 md:left-1/2"
            initial={{ scaleY: 0 }}
            whileInView={{ scaleY: 1 }}
            viewport={{ once: true, margin: "-100px" }}
            transition={{ duration: 1.2, ease: EASE_OUT }}
            style={{ transformOrigin: "top" }}
          />

          <div className="flex flex-col gap-10 md:gap-14">
            {JOURNEY_STAGES.map((stage, i) => {
              const isEven = i % 2 === 0;
              const color = agentColor(stage.agent);
              return (
                <motion.div
                  key={stage.id}
                  initial={{ opacity: 0, y: 24 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, margin: "-100px" }}
                  transition={{ duration: 0.6, ease: EASE_OUT }}
                  className={`relative flex items-start gap-6 pl-14 md:pl-0 ${
                    isEven ? "md:flex-row" : "md:flex-row-reverse md:text-right"
                  }`}
                >
                  {/* node on the spine */}
                  <span
                    className="absolute left-5 top-1 -translate-x-1/2 h-3.5 w-3.5 rounded-full border-2 border-pure-white md:left-1/2"
                    style={{ backgroundColor: color }}
                  />

                  <div className={`w-full md:w-1/2 ${isEven ? "md:pr-14" : "md:pl-14"}`}>
                    <div className="rounded-2xl border border-midnight-navy/10 bg-pure-white p-6 shadow-sm">
                      <div
                        className={`flex items-center gap-2 ${isEven ? "" : "md:flex-row-reverse md:justify-end"}`}
                      >
                        <span className="font-mono text-xs text-secondary-text">
                          STAGE {stage.stageNumber}
                        </span>
                        <span
                          className="rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-pure-white"
                          style={{ backgroundColor: color }}
                        >
                          {agentLabel(stage.agent)}
                        </span>
                      </div>
                      <h3 className="mt-2 text-lg font-semibold text-midnight-navy">
                        {stage.title}
                      </h3>
                      <p className="mt-1.5 text-sm leading-relaxed text-secondary-text">
                        {stage.description}
                      </p>
                    </div>
                  </div>
                  <div className="hidden w-1/2 md:block" />
                </motion.div>
              );
            })}
          </div>
        </div>
      </Container>
    </section>
  );
}
