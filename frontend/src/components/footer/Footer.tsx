import { Link } from "react-router-dom";
import { Container } from "../shared/Primitives";

const FOOTER_LINKS = [
  { label: "Platform", to: "/product" },
  { label: "AirGents", to: "/airgents" },
  { label: "Hospital Login", to: "/login" },
  { label: "Patient Login", to: "/patient/connect" },
];

export function Footer() {
  return (
    <footer className="bg-midnight-navy border-t border-pure-white/10 py-10">
      <Container>
        <div className="flex flex-col items-center justify-between gap-6 sm:flex-row sm:items-start">
          <div className="text-center sm:text-left">
            <Link to="/" className="text-sm font-semibold text-pure-white">
              CLINOVA<span className="text-cobalt-blue">.</span>
            </Link>
            <p className="mt-2 max-w-xs text-xs text-secondary-text">
              Beyond Reception. Into Every Patient Journey.
            </p>
          </div>

          <nav className="flex flex-wrap items-center justify-center gap-5 sm:justify-end">
            {FOOTER_LINKS.map((link) => (
              <Link
                key={link.to}
                to={link.to}
                className="text-xs font-medium text-secondary-text transition-colors hover:text-cobalt-blue"
              >
                {link.label}
              </Link>
            ))}
          </nav>
        </div>

        <p className="mt-8 border-t border-pure-white/10 pt-6 text-center text-xs text-secondary-text sm:text-left">
          CODERED'26 · Cassette Labs · PS 01 — Demonstration interface, not a deployed hospital
          system.
        </p>
      </Container>
    </footer>
  );
}
