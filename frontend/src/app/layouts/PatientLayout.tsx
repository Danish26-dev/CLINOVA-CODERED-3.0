import { useCallback } from "react";
import { NavLink, Outlet, useNavigate, useOutletContext } from "react-router-dom";
import { Home, CalendarCheck, Route as RouteIcon, MapPin, PhoneCall, LogOut } from "lucide-react";
import { useAppStore } from "../../store/useAppStore";
import { patientPortalApi, patientToken, usePatientPortal, type PortalMe } from "../../services/patientPortalApi";
import { usePatientPwa } from "../../features/patients/patientPwa";

const TABS = [
  { to: "/patient/home", label: "Home", icon: Home },
  { to: "/patient/appointments", label: "Appointments", icon: CalendarCheck },
  { to: "/patient/journey", label: "Journey", icon: RouteIcon },
  { to: "/patient/navigation", label: "Visit", icon: MapPin },
  { to: "/patient/reception", label: "Reception", icon: PhoneCall },
];

export interface PatientPortalContext {
  me: PortalMe | null;
  error: string | null;
  reload: () => Promise<void>;
}
export const usePortal = () => useOutletContext<PatientPortalContext>();

export function PatientLayout() {
  const navigate = useNavigate();
  const logout = useAppStore((s) => s.logout);
  usePatientPwa();
  const signOut = useCallback(() => {
    patientToken.clear();
    logout();
    navigate("/patient/connect", { replace: true });
  }, [logout, navigate]);
  const { me, error, reload } = usePatientPortal(signOut);

  return (
    <div className="flex min-h-screen flex-col bg-soft-white">
      <header className="flex items-center justify-between border-b border-cool-grey bg-pure-white px-4 py-3">
        <span className="font-heading text-base font-bold tracking-tight text-midnight-navy">
          CLINOVA<span className="text-bright-red">.</span>
        </span>
        <div className="flex items-center gap-3">
          {me && <span className="text-xs text-secondary-text">{me.patient.phone}</span>}
          <button
            onClick={() => {
              void patientPortalApi.logout();
              signOut();
            }}
            className="flex items-center gap-1 rounded-full border border-cool-grey px-3 py-1 text-xs font-semibold text-body-text"
          >
            <LogOut size={13} /> Log out
          </button>
        </div>
      </header>

      <main className="flex-1 pb-20">
        <Outlet context={{ me, error, reload } satisfies PatientPortalContext} />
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
