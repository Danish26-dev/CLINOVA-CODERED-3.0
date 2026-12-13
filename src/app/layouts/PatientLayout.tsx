import { NavLink, Outlet } from "react-router-dom";
import { Home, CalendarCheck, Route as RouteIcon, MapPin, PhoneCall } from "lucide-react";
import { DemoBadge } from "../../components/ui/Badges";

const TABS = [
  { to: "/patient/home", label: "Home", icon: Home },
  { to: "/patient/appointments", label: "Appointments", icon: CalendarCheck },
  { to: "/patient/journey", label: "Journey", icon: RouteIcon },
  { to: "/patient/navigation", label: "Navigate", icon: MapPin },
  { to: "/patient/reception", label: "Reception", icon: PhoneCall },
];

export function PatientLayout() {
  return (
    <div className="flex min-h-screen flex-col bg-soft-white">
      <header className="flex items-center justify-between border-b border-cool-grey bg-pure-white px-4 py-3">
        <span className="font-heading text-base font-bold tracking-tight text-midnight-navy">
          CLINOVA<span className="text-bright-red">.</span>
        </span>
        <DemoBadge label="Demo Patient" />
      </header>

      <main className="flex-1 pb-20">
        <Outlet />
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-40 flex border-t border-cool-grey bg-pure-white px-2 py-2">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          return (
            <NavLink
              key={tab.to}
              to={tab.to}
              className={({ isActive }) =>
                `flex flex-1 flex-col items-center gap-1 rounded-xl py-1.5 text-[11px] font-medium transition-colors ${
                  isActive ? "text-cobalt-blue" : "text-secondary-text"
                }`
              }
            >
              <Icon size={19} />
              {tab.label}
            </NavLink>
          );
        })}
      </nav>
    </div>
  );
}
