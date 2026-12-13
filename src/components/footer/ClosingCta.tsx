import { useNavigate } from "react-router-dom";
import { SectionReveal } from "../shared/SectionReveal";
import { Container, CtaButton } from "../shared/Primitives";

export function ClosingCta() {
  const navigate = useNavigate();

  return (
    <section id="about" className="relative overflow-hidden bg-midnight-navy py-28 md:py-36">
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.05]"
        style={{
          backgroundImage:
            "linear-gradient(rgba(244,241,233,0.5) 1px, transparent 1px), linear-gradient(90deg, rgba(244,241,233,0.5) 1px, transparent 1px)",
          backgroundSize: "56px 56px",
        }}
        aria-hidden
      />
      <Container className="relative text-center">
        <SectionReveal>
          <h2 className="text-3xl font-semibold leading-tight text-pure-white md:text-4xl lg:text-5xl">
            A hospital has many departments.
            <br />
            <span className="text-cobalt-blue">A patient has one journey.</span>
          </h2>
          <p className="mx-auto mt-6 max-w-xl text-base leading-relaxed text-cool-grey md:text-lg">
            Connect conversations, hospital workflows and physical patient movement through one
            intelligent operational platform.
          </p>
        </SectionReveal>

        <SectionReveal delay={0.15} className="mt-10">
          <p className="font-heading text-2xl font-bold tracking-tight text-pure-white">
            CLINOVA<span className="text-cobalt-blue">.</span>
          </p>
          <p className="mt-1 text-xs font-semibold uppercase tracking-[0.18em] text-bright-red">
            Beyond Reception. Into Every Patient Journey.
          </p>
        </SectionReveal>

        <SectionReveal delay={0.25} className="mt-10">
          <CtaButton variant="primary" onClick={() => navigate("/login")}>
            Explore the Platform
          </CtaButton>
        </SectionReveal>
      </Container>
    </section>
  );
}
