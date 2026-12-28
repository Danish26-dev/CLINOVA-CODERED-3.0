import { Container, SectionHeading } from "../../components/shared/Primitives";
import { SectionReveal } from "../../components/shared/SectionReveal";

const MODULES = [
  { title: "CLINOVA Reception", desc: "Voice-first hospital receptionist that understands intent and acts on it." },
  { title: "CLINOVA Journey", desc: "Persistent patient-journey management from first call to final follow-up." },
  { title: "CLINOVA AirGents", desc: "Five specialised operational agents coordinated by one orchestrator." },
  { title: "CLINOVA Guard", desc: "Independent safety, oversight and human escalation." },
  { title: "CLINOVA Command", desc: "Hospital operations dashboard with real-time visibility." },
];

export function ProductPage() {
  return (
    <div className="bg-soft-white py-24">
      <Container>
        <SectionReveal>
          <SectionHeading lines={["ONE PLATFORM.", "FIVE CONNECTED CAPABILITIES."]} />
        </SectionReveal>
        <div className="mt-12 space-y-4">
          {MODULES.map((m, i) => (
            <SectionReveal key={m.title} delay={i * 0.05} className="rounded-2xl border border-cool-grey bg-pure-white p-6">
              <p className="text-sm font-semibold text-midnight-navy">{m.title}</p>
              <p className="mt-1 text-sm text-secondary-text">{m.desc}</p>
            </SectionReveal>
          ))}
        </div>
      </Container>
    </div>
  );
}
