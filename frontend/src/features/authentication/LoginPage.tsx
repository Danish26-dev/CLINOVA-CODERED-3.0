import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { useLocation, useNavigate } from "react-router-dom";
import { Building2, UserRound, ArrowRight } from "lucide-react";
import { useAppStore, type UserRole } from "../../store/useAppStore";
import { PrimaryButton, TextInput, FormField } from "../../components/ui/Form";
import { DemoBadge } from "../../components/ui/Badges";
import { patientPortalApi, patientToken } from "../../services/patientPortalApi";
import { usePatientPwa } from "../patients/patientPwa";

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const loginAs = useAppStore((s) => s.loginAs);
  // "Patient Login" on the landing page goes to /patient/connect: start on the patient card.
  const [selected, setSelected] = useState<UserRole>(location.pathname.startsWith("/patient") ? "patient" : null);
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  usePatientPwa(selected === "patient");

  // Already logged in on this phone: go straight to the app.
  useEffect(() => {
    if (selected === "patient" && patientToken.get()) navigate("/patient/home", { replace: true });
  }, [selected, navigate]);

  const handleHospital = () => {
    if (!email) return;
    loginAs("hospital", email);
    navigate("/hospital/onboarding/discover");
  };

  const handlePatient = async () => {
    setError(null);
    setBusy(true);
    try {
      const r = await patientPortalApi.login(phone, pin);
      patientToken.set(r.token);
      loginAs("patient", r.patient.phone);
      navigate("/patient/home");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Login failed. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-midnight-navy px-6 py-16">
      <div className="w-full max-w-lg">
        <div className="mb-8 text-center">
          <p className="font-heading text-xl font-bold tracking-tight text-pure-white">
            CLINOVA<span className="text-bright-red">.</span>
          </p>
          <h1 className="mt-6 text-2xl font-semibold text-pure-white md:text-3xl">
            Welcome to CLINOVA.
          </h1>
          <p className="mt-1 text-lg text-cool-grey">Who are you here as?</p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {(
            [
              {
                role: "hospital" as const,
                icon: Building2,
                title: "Hospital / Healthcare Provider",
                desc: "For hospital administrators, clinic owners and authorised staff.",
              },
              {
                role: "patient" as const,
                icon: UserRound,
                title: "Patient",
                desc: "Your appointments booked with CLINOVA Reception, and your AirGents at the hospital.",
              },
            ]
          ).map((opt) => {
            const Icon = opt.icon;
            const isSelected = selected === opt.role;
            return (
              <motion.button
                key={opt.role}
                onClick={() => {
                  setSelected(opt.role);
                  setError(null);
                }}
                whileTap={{ scale: 0.98 }}
                className={`rounded-2xl border-2 p-5 text-left transition-colors ${
                  isSelected
                    ? "border-cobalt-blue bg-cobalt-blue/10"
                    : "border-pure-white/15 bg-pure-white/[0.03] hover:border-pure-white/30"
                }`}
              >
                <Icon size={22} className={isSelected ? "text-cobalt-blue" : "text-pure-white/70"} />
                <p className="mt-3 text-sm font-semibold text-pure-white">{opt.title}</p>
                <p className="mt-1 text-xs leading-relaxed text-cool-grey">{opt.desc}</p>
              </motion.button>
            );
          })}
        </div>

        {selected === "hospital" && (
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mt-6 rounded-2xl border border-pure-white/15 bg-pure-white/[0.03] p-5">
            <FormField label="Email (demonstration login)">
              <TextInput type="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} className="bg-pure-white" />
            </FormField>
            <PrimaryButton onClick={handleHospital} disabled={!email} className="mt-4 w-full">
              Continue
              <ArrowRight size={16} />
            </PrimaryButton>
            <p className="mt-3 text-center text-[11px] text-cool-grey/70">This is a demonstration login. No account is created and no password is required.</p>
          </motion.div>
        )}

        {selected === "patient" && (
          <motion.form
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            onSubmit={(e) => {
              e.preventDefault();
              void handlePatient();
            }}
            className="mt-6 rounded-2xl border border-pure-white/15 bg-pure-white/[0.03] p-5"
          >
            <FormField label="Phone number you booked with">
              <TextInput
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                placeholder="+91 98765 43210"
                value={phone}
                onChange={(e) => setPhone(e.target.value.replace(/[^\d+\s-]/g, "").slice(0, 18))}
                className="bg-pure-white"
                aria-label="Phone number"
              />
            </FormField>
            <div className="mt-3">
              <FormField label="PIN (last 4 digits of that number)">
                <TextInput
                  type="password"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="••••"
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  className="bg-pure-white tracking-[0.5em]"
                  aria-label="PIN"
                />
              </FormField>
            </div>
            {error && <p className="mt-3 rounded-xl bg-bright-red/15 p-3 text-xs text-pure-white">{error}</p>}
            <PrimaryButton type="submit" disabled={busy || phone.replace(/\D/g, "").length < 10 || pin.length !== 4} className="mt-4 w-full">
              {busy ? "Checking…" : "Log in"}
              <ArrowRight size={16} />
            </PrimaryButton>
            <p className="mt-3 text-center text-[11px] text-cool-grey/70">
              No account yet? Call CLINOVA Reception to book; that number becomes your login.
            </p>
          </motion.form>
        )}

        <div className="mt-6 flex justify-center">
          <DemoBadge label="Demonstration Session" />
        </div>
      </div>
    </div>
  );
}
