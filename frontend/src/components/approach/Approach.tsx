import { motion } from "framer-motion";
import { PhoneCall, History, Bot, ShieldCheck, LayoutDashboard } from "lucide-react";
import { Container, SectionHeading, Eyebrow } from "../shared/Primitives";
import { SectionReveal, staggerContainer, staggerItem } from "../shared/SectionReveal";

/**
 * "The CLINOVA Approach" — five beats, each naming who does what, in the order
 * a real patient visit actually flows through them. Each beat maps onto an
 * existing system component (Reception, Journey state, the five AirGents,
 * Guard, Command) so this section previews, rather than duplicates, the
 * deeper breakdowns later on the page (Intelligence, AirGents, Safety, Command).
 */
const APPROACH_BEATS = [
  {
    step: "01",
    icon: PhoneCall,
    title: "Reception Hears",
    summary:
      "CLINOVA Reception answers the call, understands intent and captures the request in the patient's own words — no menus, no hold music.",
  },
  {
    step: "02",
    icon: History,
    title: "Journey Remembers",
    summary:
      "Everything said and done is held in one persistent journey record, so every later step — and every member of staff — already has the context.",
  },
  {
    step: "03",
    icon: Bot,
    title: "AirGents Execute",
    summary:
      "ARRIVA, NAVIX, CONSULTA, SERVIX and CONTINUA each handle their part of the visit, sharing the same orchestration context instead of acting alone.",
  },
  {
    step: "04",
    icon: ShieldCheck,
    title: "Guard Protects",
    summary:
      "Every agent action is checked against scoped permissions and approved knowledge first. Concerning cases escalate to a human immediately.",
  },
  {
    step: "05",
    icon: LayoutDashboard,
    title: "Command Connects",
    summary:
      "Hospital staff see the whole journey — every interaction, handoff and escalation — in one operational view, not five disconnected logs.",
  },
] as const;

export function Approach() {
  return (
    <section className="bg-soft-white py-24 md:py-32">
      <Container>
        <SectionReveal>
          <Eyebrow>The CLINOVA Approach</Eyebrow>
          <div className="mt-4">
            <SectionHeading lines={["ONE JOURNEY.", "FIVE COORDINATED BEATS."]} />
          </div>
        </SectionReveal>

        <motion.div
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true, margin: "-80px" }}
          variants={staggerContainer}
          className="mt-16 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-5"
        >
          {APPROACH_BEATS.map((beat) => {
            const Icon = beat.icon;
            return (
              <motion.div
                key={beat.step}
                variants={staggerItem}
                className="flex flex-col rounded-3xl border border-midnight-navy/10 bg-pure-white p-6 shadow-sm"
              >
                <span className="font-mono-clinova text-xs text-cobalt-blue">{beat.step}</span>
                <div className="mt-4 mb-5 flex h-11 w-11 items-center justify-center rounded-2xl bg-cobalt-blue/10">
                  <Icon size={20} className="text-cobalt-blue" />
                </div>
                <h3 className="text-base font-semibold text-midnight-navy">{beat.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-secondary-text">{beat.summary}</p>
              </motion.div>
            );
          })}
        </motion.div>
      </Container>
    </section>
  );
}
