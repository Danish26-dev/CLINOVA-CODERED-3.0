import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { Stepper } from "../../components/ui/Form";
import { DemoBadge } from "../../components/ui/Badges";

const STEPS = [
  { path: "/hospital/onboarding/discover", label: "Discover" },
  { path: "/hospital/onboarding/verify", label: "Verify" },
  { path: "/hospital/onboarding/reception", label: "Reception" },
  { path: "/hospital/onboarding/airgents", label: "AirGents" },
  { path: "/hospital/onboarding/spatial", label: "Spatial" },
  { path: "/hospital/onboarding/review", label: "Review" },
];

export function OnboardingLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const currentIndex = Math.max(0, STEPS.findIndex((s) => location.pathname.startsWith(s.path)));

  return (
    <div className="min-h-screen bg-soft-white">
      <header className="border-b border-cool-grey bg-pure-white px-4 py-4 md:px-8">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4">
          <button
            onClick={() => navigate("/")}
            className="font-heading text-lg font-bold tracking-tight text-midnight-navy"
          >
            CLINOVA<span className="text-bright-red">.</span>
          </button>
          <DemoBadge label="Demo Onboarding" />
        </div>
        <div className="mx-auto mt-4 max-w-5xl">
          <Stepper steps={STEPS.map((s) => s.label)} currentIndex={currentIndex} />
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-10 md:px-8">
        <Outlet />
      </main>
    </div>
  );
}
