import { lazy, Suspense } from "react";
import { motion } from "framer-motion";
import { Container, CtaButton, Eyebrow } from "../shared/Primitives";
import { useReducedMotion } from "../../hooks/useReducedMotion";
import { EASE_OUT } from "../shared/SectionReveal";

// Three.js + R3F are a large dependency graph. Code-split into their own
// chunk so the initial page load isn't blocked by the 3D stack.
const AirGentEnsembleScene = lazy(() =>
  import("./AirGentEnsembleScene").then((m) => ({ default: m.AirGentEnsembleScene }))
);

function HeroSceneFallback() {
  return (
    <div className="relative flex aspect-[4/3] w-full max-w-2xl items-center justify-center">
      <div className="flex flex-col items-center gap-3">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-cobalt-blue border-t-transparent" />
        <span className="text-xs tracking-wide text-cool-grey">Loading AirGent Ensemble…</span>
      </div>
    </div>
  );
}

const headlineVariants = {
  hidden: { opacity: 0, y: 24 },
  visible: (i: number) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.7, delay: 0.15 + i * 0.12, ease: EASE_OUT },
  }),
};

export function Hero() {
  const reducedMotion = useReducedMotion();

  const scrollTo = (href: string) => {
    document.querySelector(href)?.scrollIntoView({ behavior: "smooth" });
  };

  return (
    <section id="top" className="relative overflow-hidden bg-midnight-navy pt-32 pb-16 md:pt-40 md:pb-20">
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.06]"
        style={{
          backgroundImage:
            "linear-gradient(rgba(248,249,252,0.5) 1px, transparent 1px), linear-gradient(90deg, rgba(248,249,252,0.5) 1px, transparent 1px)",
          backgroundSize: "56px 56px",
        }}
        aria-hidden
      />

      <Container className="relative">
        <div className="max-w-xl">
          <motion.div initial={reducedMotion ? undefined : "hidden"} animate={reducedMotion ? undefined : "visible"} custom={0} variants={headlineVariants}>
            <Eyebrow light>Voice-First Autonomous Hospital Operations</Eyebrow>
          </motion.div>

          <motion.h1
            initial={reducedMotion ? undefined : "hidden"}
            animate={reducedMotion ? undefined : "visible"}
            custom={1}
            variants={headlineVariants}
            className="mt-5 text-4xl font-semibold leading-[1.1] text-soft-white md:text-5xl lg:text-[3.2rem]"
          >
            A patient calls once.
            <br />
            <span className="text-cobalt-blue">CLINOVA coordinates</span> what happens next.
          </motion.h1>

          <motion.p
            initial={reducedMotion ? undefined : "hidden"}
            animate={reducedMotion ? undefined : "visible"}
            custom={2}
            variants={headlineVariants}
            className="mt-6 max-w-lg text-base leading-relaxed text-cool-grey md:text-lg"
          >
            From the first conversation to arrival, consultation, diagnostics and follow-up,
            CLINOVA connects hospital reception, five specialised AirGents and human teams around
            one continuous patient journey.
          </motion.p>

          <motion.div
            initial={reducedMotion ? undefined : "hidden"}
            animate={reducedMotion ? undefined : "visible"}
            custom={3}
            variants={headlineVariants}
            className="mt-9 flex flex-wrap items-center gap-4"
          >
            <CtaButton variant="primary" onClick={() => scrollTo("#how-it-works")}>
              See How CLINOVA Works
            </CtaButton>
            <CtaButton variant="ghost-light" onClick={() => scrollTo("#airgents")}>
              Meet the Five AirGents
            </CtaButton>
          </motion.div>

          <motion.p
            initial={reducedMotion ? undefined : "hidden"}
            animate={reducedMotion ? undefined : "visible"}
            custom={4}
            variants={headlineVariants}
            className="mt-10 text-xs font-medium uppercase tracking-[0.14em] text-cool-grey/70"
          >
            Reception&nbsp;&middot;&nbsp;Journey&nbsp;&middot;&nbsp;AirGents&nbsp;&middot;&nbsp;Spatial Intelligence
          </motion.p>
        </div>
      </Container>

      {/* single mounted 3D scene — only ONE WebGL context ever exists for the hero.
          Its position/size respond to breakpoint via CSS only: beside the copy on
          large screens, beneath it on smaller screens. Mounting more than one
          <Canvas> here exhausts the browser's WebGL context budget. */}
      <div
        className="relative mx-auto mt-10 h-64 w-full px-4
                   sm:h-72
                   md:h-80 md:max-w-3xl md:px-6
                   lg:absolute lg:inset-y-0 lg:right-0 lg:mt-0 lg:flex lg:h-auto lg:w-[52%] lg:max-w-none lg:items-center lg:px-0"
      >
        <div className="pointer-events-auto h-full w-full lg:h-[32rem] lg:translate-x-8">
          <Suspense fallback={<HeroSceneFallback />}>
            <AirGentEnsembleScene />
          </Suspense>
        </div>
      </div>
    </section>
  );
}
