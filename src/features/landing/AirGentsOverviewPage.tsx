import { AIRGENTS } from "../../lib/content";
import { AirGentIcon } from "../../components/ui/AirGentIcon";
import { Container, SectionHeading } from "../../components/shared/Primitives";
import { SectionReveal } from "../../components/shared/SectionReveal";
import type { AirGentId } from "../../models";

export function AirGentsOverviewPage() {
  return (
    <div className="bg-soft-white py-24">
      <Container>
        <SectionReveal>
          <SectionHeading lines={["FIVE SPECIALISED AGENTS.", "ONE COORDINATED HOSPITAL JOURNEY."]} />
        </SectionReveal>
        <div className="mt-12 grid grid-cols-1 gap-4 md:grid-cols-2">
          {AIRGENTS.map((agent, i) => (
            <SectionReveal key={agent.id} delay={i * 0.06} className="flex gap-4 rounded-2xl border border-cool-grey bg-pure-white p-6">
              <AirGentIcon agentId={agent.id as AirGentId} size={44} />
              <div>
                <p className="text-sm font-bold text-midnight-navy">{agent.name}</p>
                <p className="text-xs font-semibold text-cobalt-blue">{agent.role}</p>
                <p className="mt-1 text-sm text-secondary-text">{agent.description}</p>
              </div>
            </SectionReveal>
          ))}
        </div>
      </Container>
    </div>
  );
}
