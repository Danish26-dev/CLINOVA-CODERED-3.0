import { motion } from "framer-motion";
import { useNavigate } from "react-router-dom";
import { Phone, Activity, MapPinned, ListTodo, AlertTriangle, History, ArrowRight } from "lucide-react";
import { Container, SectionHeading, CtaButton } from "../shared/Primitives";
import { SectionReveal, staggerContainer, staggerItem } from "../shared/SectionReveal";

const PANELS = [
  { icon: Phone, title: "Active Patient Interactions", value: "3 active · 1 queued", tone: "cobalt" },
  { icon: Activity, title: "Current Journey States", value: "Meera: In Service", tone: "cobalt" },
  { icon: MapPinned, title: "AirGent Activity", value: "CONSULTA · SERVIX engaged", tone: "cobalt" },
  { icon: ListTodo, title: "Pending Tasks", value: "2 follow-ups scheduled", tone: "cobalt" },
  { icon: History, title: "Audit History", value: "128 events logged", tone: "cobalt" },
  { icon: AlertTriangle, title: "Escalation Alerts", value: "1 routed to human staff", tone: "red" },
];

export function Command() {
  const navigate = useNavigate();

  return (
    <section className="bg-soft-white py-24 md:py-32">
      <Container>
        <SectionReveal>
          <SectionHeading align="center" lines={["THE HOSPITAL'S OPERATIONAL CONTROL CENTRE."]} />
        </SectionReveal>

        <SectionReveal delay={0.1} className="mt-6 text-center">
          <span className="inline-block rounded-full bg-cool-grey/50 px-4 py-1.5 text-xs font-semibold uppercase tracking-wide text-midnight-navy/70">
            Demonstration data — not live hospital metrics
          </span>
        </SectionReveal>

        <motion.div
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true, margin: "-80px" }}
          variants={staggerContainer}
          className="mt-10 rounded-3xl border border-midnight-navy/10 bg-midnight-navy p-6 md:p-10"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {PANELS.map((panel) => {
              const Icon = panel.icon;
              const isAlert = panel.tone === "red";
              return (
                <motion.div
                  key={panel.title}
                  variants={staggerItem}
                  className={`rounded-2xl border p-5 ${
                    isAlert
                      ? "border-bright-red/50 bg-bright-red/10"
                      : "border-pure-white/10 bg-pure-white/[0.04]"
                  }`}
                >
                  <Icon size={18} className={isAlert ? "text-bright-red" : "text-cobalt-blue"} />
                  <p
                    className={`mt-3 text-xs font-semibold uppercase tracking-wide ${
                      isAlert ? "text-bright-red" : "text-cobalt-blue"
                    }`}
                  >
                    {panel.title}
                  </p>
                  <p className="mt-1 text-sm font-medium text-pure-white">{panel.value}</p>
                </motion.div>
              );
            })}
          </div>
        </motion.div>

        <SectionReveal delay={0.2} className="mt-10 text-center">
          <CtaButton variant="secondary" onClick={() => navigate("/login")}>
            Try CLINOVA Command
            <ArrowRight size={16} />
          </CtaButton>
        </SectionReveal>
      </Container>
    </section>
  );
}
