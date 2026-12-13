import type { InputHTMLAttributes, SelectHTMLAttributes, ReactNode } from "react";

export function FormField({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-body-text">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-secondary-text">{hint}</span>}
    </label>
  );
}

export function TextInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={`w-full rounded-xl border border-cool-grey bg-pure-white px-4 py-2.5 text-sm text-body-text outline-none transition-colors placeholder:text-secondary-text/60 focus:border-cobalt-blue focus:ring-2 focus:ring-cobalt-blue/15 ${
        props.className ?? ""
      }`}
    />
  );
}

export function SelectInput(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={`w-full rounded-xl border border-cool-grey bg-pure-white px-4 py-2.5 text-sm text-body-text outline-none transition-colors focus:border-cobalt-blue focus:ring-2 focus:ring-cobalt-blue/15 ${
        props.className ?? ""
      }`}
    />
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-2xl border border-cool-grey bg-pure-white p-6 ${className}`}>
      {children}
    </div>
  );
}

export function Stepper({
  steps,
  currentIndex,
}: {
  steps: string[];
  currentIndex: number;
}) {
  return (
    <ol className="flex items-center gap-2 overflow-x-auto pb-1">
      {steps.map((step, i) => {
        const state = i < currentIndex ? "done" : i === currentIndex ? "active" : "upcoming";
        return (
          <li key={step} className="flex items-center gap-2 whitespace-nowrap">
            <span
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                state === "done"
                  ? "bg-cobalt-blue text-pure-white"
                  : state === "active"
                    ? "bg-midnight-navy text-pure-white"
                    : "bg-cool-grey text-secondary-text"
              }`}
            >
              {i + 1}
            </span>
            <span
              className={`text-xs font-semibold ${
                state === "upcoming" ? "text-secondary-text" : "text-body-text"
              }`}
            >
              {step}
            </span>
            {i < steps.length - 1 && <span className="mx-1 h-px w-6 bg-cool-grey" />}
          </li>
        );
      })}
    </ol>
  );
}

export function PrimaryButton({
  children,
  onClick,
  type = "button",
  disabled,
  className = "",
}: {
  children: ReactNode;
  onClick?: () => void;
  type?: "button" | "submit";
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex items-center justify-center gap-2 rounded-full bg-midnight-navy px-6 py-3 text-sm font-semibold text-pure-white transition-colors hover:bg-cobalt-blue disabled:cursor-not-allowed disabled:opacity-40 ${className}`}
    >
      {children}
    </button>
  );
}

export function SecondaryButton({
  children,
  onClick,
  className = "",
}: {
  children: ReactNode;
  onClick?: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center justify-center gap-2 rounded-full border border-cool-grey px-6 py-3 text-sm font-semibold text-body-text transition-colors hover:border-cobalt-blue hover:text-cobalt-blue ${className}`}
    >
      {children}
    </button>
  );
}
