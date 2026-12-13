import { motion, type HTMLMotionProps } from "framer-motion";
import type { ReactNode } from "react";

export function Container({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`mx-auto w-full max-w-7xl px-6 md:px-10 lg:px-16 ${className}`}>
      {children}
    </div>
  );
}

export function Eyebrow({ children, light = false }: { children: ReactNode; light?: boolean }) {
  return (
    <span
      className={`inline-block text-xs md:text-sm font-semibold uppercase tracking-[0.18em] ${
        light ? "text-cool-grey" : "text-cobalt-blue"
      }`}
    >
      {children}
    </span>
  );
}

interface CtaButtonProps extends HTMLMotionProps<"button"> {
  variant?: "primary" | "secondary" | "ghost-light";
  children: ReactNode;
}

export function CtaButton({
  variant = "primary",
  children,
  className = "",
  ...rest
}: CtaButtonProps) {
  const base =
    "inline-flex items-center justify-center gap-2 rounded-full px-7 py-3.5 text-sm font-semibold tracking-wide transition-colors duration-300 cursor-pointer";

  const variants: Record<string, string> = {
    primary: "bg-midnight-navy text-soft-white hover:bg-cobalt-blue",
    secondary:
      "border border-midnight-navy/25 text-midnight-navy hover:border-cobalt-blue hover:text-cobalt-blue",
    "ghost-light":
      "border border-soft-white/30 text-soft-white hover:border-cobalt-blue hover:text-cobalt-blue",
  };

  return (
    <motion.button
      whileHover={{ scale: 1.03 }}
      whileTap={{ scale: 0.97 }}
      transition={{ type: "spring", stiffness: 400, damping: 25 }}
      className={`${base} ${variants[variant]} ${className}`}
      {...rest}
    >
      {children}
    </motion.button>
  );
}

export function SectionHeading({
  eyebrow,
  lines,
  light = false,
  align = "left",
}: {
  eyebrow?: string;
  lines: string[];
  light?: boolean;
  align?: "left" | "center";
}) {
  return (
    <div className={align === "center" ? "text-center" : "text-left"}>
      {eyebrow && (
        <div className="mb-4">
          <Eyebrow light={light}>{eyebrow}</Eyebrow>
        </div>
      )}
      <h2
        className={`text-3xl md:text-4xl lg:text-5xl font-semibold leading-[1.12] ${
          light ? "text-soft-white" : "text-midnight-navy"
        }`}
      >
        {lines.map((line, i) => (
          <span key={i} className="block">
            {line}
          </span>
        ))}
      </h2>
    </div>
  );
}
