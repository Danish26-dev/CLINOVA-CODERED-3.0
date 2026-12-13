import { motion } from "framer-motion";
import { MessageSquare, MapPin, LayoutDashboard, ShieldCheck } from "lucide-react";
import { Container, SectionHeading } from "../shared/Primitives";
import { SectionReveal, staggerContainer, staggerItem } from "../shared/SectionReveal";

const LAYERS = [
  {
    number: "01",
    icon: MessageSquare,
    title: "Conversational Intelligence",
    subtitle: "CLINOVA Reception",
    description:
      "A voice-first AI receptionist that understands patient intent, manages appointments, answers approved hospital questions and maintains conversation context.",
  },
  {
    number: "02",
    icon: MapPin,
    title: "Spatial Intelligence",
    subtitle: "Geospatial AirGents",
    description:
      "Five specialised AI agents coordinate patient arrival, movement, consultation, hospital services and departure across physical hospital zones.",
  },
  {
    number: "03",
    icon: LayoutDashboard,
    title: "Operational Intelligence",
    subtitle: "CLINOVA Journey + Command",
    description:
      "Persistent patient-journey state, central orchestration and operational visibility for hospital supervisors.",
  },
];

export function Intelligence() {
  return (
    <section className="bg-midnight-navy py-24 md:py-32">
      <Container>
        <SectionReveal>
          <SectionHeading
            light
            lines={["ONE INTELLIGENT LAYER.", "THE ENTIRE PATIENT JOURNEY."]}
          />
        </SectionReveal>

        <motion.div
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true, margin: "-80px" }}
          variants={staggerContainer}
          className="mt-16 grid grid-cols-1 gap-6 md:grid-cols-3"
        >
          {LAYERS.map((layer) => {
            const Icon = layer.icon;
            return (
              <motion.div
                key={layer.number}
                variants={staggerItem}
                className="relative rounded-3xl border border-pure-white/10 bg-pure-white/[0.03] p-8"
              >
                <span className="text-xs font-mono text-cobalt-blue/70">{layer.number}</span>
                <div className="mt-4 mb-5 flex h-12 w-12 items-center justify-center rounded-2xl bg-cobalt-blue/15">
                  <Icon size={22} className="text-cobalt-blue" />
                </div>
                <h3 className="text-lg font-semibold text-pure-white">{layer.title}</h3>
                <p className="mt-1 text-sm font-medium text-bright-red">{layer.subtitle}</p>
                <p className="mt-3 text-sm leading-relaxed text-cool-grey">{layer.description}</p>

                {/* connecting line hint to the next layer, desktop only */}
                <div className="absolute right-0 top-1/2 hidden h-px w-6 -translate-y-1/2 translate-x-6 bg-pure-white/15 md:block last:hidden" />
              </motion.div>
            );
          })}
        </motion.div>

        {/* Guard — cross-cutting safety layer */}
        <SectionReveal delay={0.15} className="mt-10">
          <div className="flex items-center gap-4 rounded-3xl border border-bright-red/30 bg-bright-red/[0.06] px-8 py-6">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-bright-red/20">
              <ShieldCheck size={20} className="text-bright-red" />
            </div>
            <div>
              <p className="text-sm font-semibold text-pure-white">
                CLINOVA Guard — running beneath all three layers
              </p>
              <p className="mt-1 text-sm text-cool-grey">
                Independent safety and permission enforcement, operating outside every agent's
                reasoning, at every step of the journey.
              </p>
            </div>
          </div>
        </SectionReveal>
      </Container>
    </section>
  );
}
