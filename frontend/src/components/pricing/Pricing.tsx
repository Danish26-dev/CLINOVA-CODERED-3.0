import { useNavigate } from "react-router-dom";
import { Check } from "lucide-react";
import { SectionReveal } from "../shared/SectionReveal";
import { Container, SectionHeading } from "../shared/Primitives";

interface Plan {
  name: string;
  price: string;
  tagline: string;
  features: string[];
  cta: string;
  popular?: boolean;
}

const PLANS: Plan[] = [
  {
    name: "Clinic",
    price: "₹9,999",
    tagline: "For independent clinics and smaller healthcare facilities.",
    features: [
      "500 calls per month",
      "2,000 voice minutes",
      "AI-powered voice receptionist",
      "Appointment booking and rescheduling",
      "Patient registration coordination",
      "Automated patient follow-ups",
      "Live reception dashboard",
      "Human handoff and escalation",
    ],
    cta: "Get Started",
  },
  {
    name: "Professional",
    price: "₹19,999",
    tagline: "For growing hospitals and multi-department healthcare facilities.",
    features: [
      "1,500 calls per month",
      "6,000 voice minutes",
      "Everything in Clinic",
      "Five specialised AirGents",
      "Multi-department coordination",
      "Intelligent patient journey tracking",
      "NAVIX indoor navigation",
      "Advanced call analytics",
      "Priority support",
    ],
    cta: "Choose Professional",
    popular: true,
  },
  {
    name: "Enterprise",
    price: "₹39,999",
    tagline: "For large hospitals and healthcare networks.",
    features: [
      "4,000 calls per month",
      "16,000 voice minutes",
      "Everything in Professional",
      "Advanced hospital workflow automation",
      "Spatial Studio and AR navigation",
      "Multi-department patient coordination",
      "Advanced access controls and audit trails",
      "Custom hospital integrations",
      "Dedicated onboarding and support",
    ],
    cta: "Contact Sales",
  },
];

const INCLUDED = [
  "24/7 AI receptionist availability",
  "Multilingual voice interactions",
  "CLINOVA Guard safety controls",
  "Persistent patient journey management",
  "Human escalation when required",
  "Secure operational dashboard",
];

export function Pricing() {
  const navigate = useNavigate();
  return (
    <section id="pricing" className="bg-soft-white py-24 md:py-32">
      <Container>
        <SectionReveal>
          <SectionHeading eyebrow="Pricing" lines={["Simple, Scalable Pricing", "for Smarter Hospitals"]} align="center" />
          <p className="mx-auto mt-5 max-w-2xl text-center text-base leading-relaxed text-secondary-text md:text-lg">
            One platform. Every patient journey. Plans that grow with your hospital. Every plan includes AI-powered reception, patient coordination and access to the CLINOVA platform.
          </p>
        </SectionReveal>

        <div className="mt-14 grid grid-cols-1 gap-6 lg:grid-cols-3">
          {PLANS.map((p, i) => (
            <SectionReveal key={p.name} delay={0.08 * i}>
              <div
                className={`relative flex h-full flex-col rounded-3xl p-7 ${
                  p.popular ? "bg-midnight-navy text-soft-white shadow-2xl ring-2 ring-cobalt-blue lg:-translate-y-3" : "border border-cool-grey bg-pure-white text-midnight-navy"
                }`}
              >
                {p.popular && (
                  <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-bright-red px-4 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-pure-white">
                    Most popular
                  </span>
                )}
                <p className={`text-xs font-semibold uppercase tracking-[0.18em] ${p.popular ? "text-cool-grey" : "text-cobalt-blue"}`}>{p.name}</p>
                <p className="mt-4 flex items-baseline gap-1">
                  <span className="text-4xl font-bold tracking-tight md:text-5xl">{p.price}</span>
                  <span className={`text-sm ${p.popular ? "text-cool-grey" : "text-secondary-text"}`}>/ month</span>
                </p>
                <p className={`mt-3 text-sm leading-relaxed ${p.popular ? "text-cool-grey" : "text-secondary-text"}`}>{p.tagline}</p>
                <ul className="mt-6 flex-1 space-y-2.5">
                  {p.features.map((f) => (
                    <li key={f} className="flex items-start gap-2.5 text-sm">
                      <Check size={16} className={`mt-0.5 shrink-0 ${p.popular ? "text-cobalt-blue" : "text-cobalt-blue"}`} />
                      <span className={f.startsWith("Everything in") ? "font-semibold" : ""}>{f}</span>
                    </li>
                  ))}
                </ul>
                <button
                  onClick={() => navigate("/login")}
                  className={`mt-8 w-full rounded-full py-3.5 text-sm font-semibold tracking-wide transition-colors ${
                    p.popular ? "bg-cobalt-blue text-pure-white hover:bg-pure-white hover:text-midnight-navy" : "bg-midnight-navy text-soft-white hover:bg-cobalt-blue"
                  }`}
                >
                  {p.cta}
                </button>
              </div>
            </SectionReveal>
          ))}
        </div>

        <SectionReveal delay={0.2}>
          <div className="mt-14 rounded-3xl border border-cool-grey bg-pure-white p-7 md:p-9">
            <p className="text-center text-sm font-semibold uppercase tracking-[0.18em] text-cobalt-blue">Every plan includes</p>
            <ul className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {INCLUDED.map((f) => (
                <li key={f} className="flex items-center gap-2.5 text-sm text-midnight-navy">
                  <Check size={16} className="shrink-0 text-cobalt-blue" /> {f}
                </li>
              ))}
            </ul>
          </div>
          <p className="mx-auto mt-6 max-w-3xl text-center text-xs italic leading-relaxed text-secondary-text">
            Usage is subject to monthly call and voice-minute allowances. Average call duration is estimated at 4 minutes. Custom enterprise requirements and additional usage can be quoted separately.
          </p>
          <p className="mt-6 text-center text-sm font-semibold text-midnight-navy">
            CLINOVA<span className="text-bright-red">.</span> Beyond Reception. Into Every Patient Journey.
          </p>
        </SectionReveal>
      </Container>
    </section>
  );
}
