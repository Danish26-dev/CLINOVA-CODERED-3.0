import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useState } from "react";
import {
  LayoutGrid,
  PhoneCall,
  Bot,
  Route as RouteIcon,
  MapPinned,
  Sparkles,
  CalendarClock,
  Headset,
  AlertTriangle,
  Users,
  Settings as SettingsIcon,
  LogOut,
  Menu,
  X,
} from "lucide-react";
import { useAppStore } from "../../store/useAppStore";
import { useCommandData } from "../../services/commandApi";

const NAV_ITEMS = [
  { to: "/hospital/command", label: "Overview", icon: LayoutGrid, end: true },
  { to: "/hospital/command/reception", label: "Reception", icon: PhoneCall },
  { to: "/hospital/command/airgents", label: "AirGents", icon: Bot },
  { to: "/hospital/command/journeys", label: "Patient Journeys", icon: RouteIcon },
  { to: "/hospital/command/deploy-airgents", label: "Deploy AirGents", icon: Sparkles },
  { to: "/hospital/command/spatial-studio", label: "Spatial Studio", icon: MapPinned },
  { to: "/hospital/command/appointments", label: "Appointments", icon: CalendarClock },
  { to: "/hospital/command/call-centre", label: "Call Centre", icon: Headset },
  { to: "/hospital/command/escalations", label: "Escalations", icon: AlertTriangle },
  { to: "/hospital/command/staff", label: "Staff", icon: Users },
  { to: "/hospital/command/settings", label: "Settings", icon: SettingsIcon },
];

export function CommandLayout() {
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const session = useAppStore((s) => s.session);
  const hospitals = useAppStore((s) => s.hospitals);
  const logout = useAppStore((s) => s.logout);

  const activeHospital = hospitals.find((h) => h.id === session.activeHospitalId);
  // The real hospital record (Firestore) names the dashboard.
  const { data: real } = useCommandData<{ hospital: { name: string } }>("/api/hospital", [], 300_000);
  const hospitalName = real?.hospital.name ?? activeHospital?.name ?? null;

  const handleLogout = () => {
    logout();
    navigate("/login");
  };

  const sidebarContent = (
    <>
      <div className="px-5 pb-6 pt-5">
        <a href="/" className="font-heading text-lg font-bold tracking-tight text-pure-white">
          CLINOVA<span className="text-bright-red">.</span>
        </a>
        {hospitalName && <p className="mt-2 truncate text-xs text-pure-white/60">{hospitalName}</p>}
        <span className="mt-2 inline-block rounded-full bg-cobalt-blue/20 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-pure-white">Live system</span>
      </div>

      <nav className="flex-1 space-y-0.5 px-3">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={() => setMobileOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                  isActive
                    ? "bg-cobalt-blue text-pure-white"
                    : "text-pure-white/70 hover:bg-pure-white/5 hover:text-pure-white"
                }`
              }
            >
              <Icon size={17} />
              {item.label}
            </NavLink>
          );
        })}
      </nav>

      <div className="space-y-1 border-t border-pure-white/10 px-3 py-4">
        <button
          onClick={handleLogout}
          className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-pure-white/70 transition-colors hover:bg-pure-white/5 hover:text-pure-white"
        >
          <LogOut size={17} />
          Log Out
        </button>
      </div>
    </>
  );

  return (
    <div className="flex min-h-screen bg-soft-white">
      {/* desktop sidebar */}
      <aside className="hidden w-64 flex-col bg-midnight-navy lg:flex">{sidebarContent}</aside>

      {/* mobile top bar + drawer */}
      <div className="flex min-h-screen flex-1 flex-col">
        <div className="flex items-center justify-between border-b border-cool-grey bg-pure-white px-4 py-3 lg:hidden">
          <a href="/" className="font-heading text-base font-bold tracking-tight text-midnight-navy">
            CLINOVA<span className="text-bright-red">.</span>
          </a>
          <button onClick={() => setMobileOpen(true)} aria-label="Open navigation">
            <Menu size={22} className="text-midnight-navy" />
          </button>
        </div>

        {mobileOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <div className="flex w-72 flex-col bg-midnight-navy">
              <div className="flex items-center justify-end px-4 pt-4">
                <button onClick={() => setMobileOpen(false)} aria-label="Close navigation">
                  <X size={22} className="text-pure-white" />
                </button>
              </div>
              {sidebarContent}
            </div>
            <div className="flex-1 bg-midnight-navy/40" onClick={() => setMobileOpen(false)} />
          </div>
        )}

        <main className="flex-1 p-4 md:p-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
