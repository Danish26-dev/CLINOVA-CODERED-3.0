import { motion } from "framer-motion";
import { BookCheck, KeyRound, Siren, Users, History, EyeOff } from "lucide-react";
import { Container, SectionHeading } from "../shared/Primitives";
import { SectionReveal, staggerContainer, staggerItem } from "../shared/SectionReveal";

const GUARD_PILLARS = [
  { icon: BookCheck, title: "Approved knowledge grounding", desc: "Responses stay within hospital-approved information only." },
  { icon: KeyRound, title: "Permission validation", desc: "Every agent action is checked against scoped permissions before it runs." },
  { icon: Siren, title: "Emergency escalation", desc: "Concerning symptoms trigger configured escalation rules immediately." },
  { icon: Users, title: "Human handoff", desc: "Escalated cases route directly to authorised hospital staff." },
  { icon: History, title: "Audit history", desc: "Every journey, decision and handoff is logged for review." },
  { icon: EyeOff, title: "Sensitive-data minimisation", desc: "Only what's needed for the task is collected or retained." },
];

export function Safety() {
  return (
    <section id="safety" className="bg-midnight-navy py-24 md:py-32">
      <Container>
        <SectionReveal>
          <SectionHeading light lines={["AUTONOMY WITH ACCOUNTABILITY."]} />
          <p className="mt-6 max-w-2xl text-base leading-relaxed text-cool-grey md:text-lg">
            CLINOVA Guard provides independent safety and permission enforcement across the
            platform, running outside every agent's own reasoning.
          </p>
        </SectionReveal>

        <motion.div
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true, margin: "-80px" }}
          variants={staggerContainer}
          className="mt-14 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3"
        >
          {GUARD_PILLARS.map((pillar) => {
            const Icon = pillar.icon;
            return (
              <motion.div
                key={pillar.title}
                variants={staggerItem}
                className="rounded-2xl border border-pure-white/10 bg-pure-white/[0.03] p-6"
              >
                <Icon size={20} className="text-cobalt-blue" />
                <h3 className="mt-4 text-sm font-semibold text-pure-white">{pillar.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-cool-grey">{pillar.desc}</p>
              </motion.div>
            );
          })}
        </motion.div>

        <SectionReveal delay={0.15} className="mt-10 rounded-3xl border border-bright-red/30 bg-bright-red/[0.07] p-8">
          <p className="text-sm font-semibold text-pure-white md:text-base">
            CLINOVA does not diagnose patients, prescribe medication, or make autonomous clinical
            decisions.
          </p>
          <p className="mt-2 text-sm leading-relaxed text-cool-grey">
            When an emergency or concerning symptom is detected, the system follows configured
            escalation rules and routes the case to authorised hospital staff.
          </p>
        </SectionReveal>
      </Container>
    </section>
  );
}
