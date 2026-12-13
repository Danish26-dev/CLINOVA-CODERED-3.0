import { useState } from "react";
import { motion } from "framer-motion";
import { useNavigate } from "react-router-dom";
import { Building2, UserRound, ArrowRight } from "lucide-react";
import { useAppStore, type UserRole } from "../../store/useAppStore";
import { PrimaryButton, TextInput, FormField } from "../../components/ui/Form";
import { DemoBadge } from "../../components/ui/Badges";

export function LoginPage() {
  const navigate = useNavigate();
  const loginAs = useAppStore((s) => s.loginAs);
  const [selected, setSelected] = useState<UserRole>(null);
  const [email, setEmail] = useState("");

  const handleContinue = () => {
    if (!selected || !email) return;
    loginAs(selected, email);
    navigate(selected === "hospital" ? "/hospital/onboarding/discover" : "/patient/home");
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
                desc: "For patients accessing their hospital journey.",
              },
            ]
          ).map((opt) => {
            const Icon = opt.icon;
            const isSelected = selected === opt.role;
            return (
              <motion.button
                key={opt.role}
                onClick={() => setSelected(opt.role)}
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

        {selected && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="mt-6 rounded-2xl border border-pure-white/15 bg-pure-white/[0.03] p-5"
          >
            <FormField label="Email (demonstration login)">
              <TextInput
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="bg-pure-white"
              />
            </FormField>
            <PrimaryButton onClick={handleContinue} disabled={!email} className="mt-4 w-full">
              Continue
              <ArrowRight size={16} />
            </PrimaryButton>
            <p className="mt-3 text-center text-[11px] text-cool-grey/70">
              This is a demonstration login. No account is created and no password is required.
            </p>
          </motion.div>
        )}

        <div className="mt-6 flex justify-center">
          <DemoBadge label="Demonstration Session" />
        </div>
      </div>
    </div>
  );
}
