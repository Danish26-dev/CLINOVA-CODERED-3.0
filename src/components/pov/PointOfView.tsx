import { Container, Eyebrow } from "../shared/Primitives";
import { SectionReveal } from "../shared/SectionReveal";

/**
 * "Our Point of View" — a short editorial statement between the problem framing
 * (Problem.tsx) and the five-beat approach breakdown (Approach.tsx). Pure
 * typography, no 3D, no interactive state: a deliberate pause in the page's
 * rhythm before the next dense section.
 */
export function PointOfView() {
  return (
    <section className="bg-midnight-navy py-24 md:py-32">
      <Container>
        <SectionReveal>
          <Eyebrow light>Our Point of View</Eyebrow>
          <h2 className="mt-5 max-w-3xl text-2xl font-semibold leading-snug text-pure-white md:text-3xl lg:text-4xl">
            Hospitals don't need another chatbot bolted onto reception.
            <br className="hidden md:block" />
            They need the patient's journey to be remembered — by something.
          </h2>
          <div className="mt-8 max-w-2xl space-y-5 text-base leading-relaxed text-cool-grey md:text-lg">
            <p>
              Every hospital department already works. Reception answers calls. Registration
              verifies identity. OPD runs consultations. Diagnostics processes tests. Billing
              closes the visit. The failure isn't inside any single department — it's in the
              handoffs between them, where the patient becomes the only thing carrying context
              from one system to the next.
            </p>
            <p>
              CLINOVA doesn't replace any of those teams or their software. It sits across the
              whole visit as one continuous thread: a single orchestrator that hears the first
              call, remembers what was said, and coordinates five specialised AirGents so the
              patient never has to repeat themselves, and hospital staff always know where a
              journey actually stands.
            </p>
          </div>
        </SectionReveal>
      </Container>
    </section>
  );
}
