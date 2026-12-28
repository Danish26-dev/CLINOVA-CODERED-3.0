import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Menu, X } from "lucide-react";
import { useNavigate, useLocation, Link } from "react-router-dom";
import { NAV_LINKS } from "../../lib/content";
import { CtaButton } from "../shared/Primitives";

function Wordmark({ dark = false }: { dark?: boolean }) {
  return (
    <Link
      to="/"
      className={`font-heading text-xl font-bold tracking-tight ${
        dark ? "text-midnight-navy" : "text-soft-white"
      }`}
      aria-label="CLINOVA home"
    >
      CLINOVA
      <span className="text-cobalt-blue">.</span>
    </Link>
  );
}

export function Navigation() {
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // in-page anchors (Platform, Safety, About) only exist on the landing page itself.
  // AirGents and How It Works have their own dedicated pages.
  const handleNavClick = (href: string) => {
    setMobileOpen(false);
    if (href.startsWith("#")) {
      if (location.pathname !== "/") {
        navigate("/");
        // wait for the landing page to mount before scrolling to the section
        requestAnimationFrame(() => {
          setTimeout(() => document.querySelector(href)?.scrollIntoView({ behavior: "smooth" }), 50);
        });
      } else {
        document.querySelector(href)?.scrollIntoView({ behavior: "smooth" });
      }
    } else {
      navigate(href);
    }
  };

  return (
    <header
      className={`fixed top-0 left-0 right-0 z-50 transition-all duration-500 ${
        scrolled
          ? "bg-soft-white/85 backdrop-blur-md border-b border-midnight-navy/10 py-3"
          : "bg-transparent py-6"
      }`}
    >
      <nav className="mx-auto flex max-w-7xl items-center justify-between px-6 md:px-10 lg:px-16">
        <Wordmark dark={scrolled} />

        <div className="hidden md:flex items-center gap-9">
          {NAV_LINKS.map((link) => (
            <button
              key={link.href}
              onClick={() => handleNavClick(link.href)}
              className={`text-sm font-medium tracking-wide transition-colors cursor-pointer ${
                scrolled
                  ? "text-midnight-navy/80 hover:text-cobalt-blue"
                  : "text-soft-white/85 hover:text-cobalt-blue"
              }`}
            >
              {link.label}
            </button>
          ))}
        </div>

        <div className="hidden md:block">
          <CtaButton
            variant={scrolled ? "primary" : "ghost-light"}
            onClick={() => navigate("/login")}
          >
            Explore CLINOVA
          </CtaButton>
        </div>

        <button
          className={`md:hidden ${scrolled ? "text-midnight-navy" : "text-soft-white"}`}
          onClick={() => setMobileOpen((o) => !o)}
          aria-label={mobileOpen ? "Close menu" : "Open menu"}
          aria-expanded={mobileOpen}
        >
          {mobileOpen ? <X size={26} /> : <Menu size={26} />}
        </button>
      </nav>

      <AnimatePresence>
        {mobileOpen && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.3, ease: "easeInOut" }}
            className="md:hidden overflow-hidden bg-soft-white border-t border-midnight-navy/10"
          >
            <div className="flex flex-col gap-1 px-6 py-4">
              {NAV_LINKS.map((link) => (
                <button
                  key={link.href}
                  onClick={() => handleNavClick(link.href)}
                  className="text-left py-3 text-base font-medium text-midnight-navy/85 hover:text-cobalt-blue transition-colors"
                >
                  {link.label}
                </button>
              ))}
              <div className="pt-2">
                <CtaButton
                  variant="primary"
                  className="w-full"
                  onClick={() => {
                    setMobileOpen(false);
                    navigate("/login");
                  }}
                >
                  Explore CLINOVA
                </CtaButton>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
}
