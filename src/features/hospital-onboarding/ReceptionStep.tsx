import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { CheckCircle2, Loader2, PhoneOff } from "lucide-react";
import { useOnboardingStore, SUPPORTED_LANGUAGES, DEFAULT_RECEPTION_TEMPLATE } from "../../store/useOnboardingStore";
import { useAppStore } from "../../store/useAppStore";
import { FormField, TextInput, PrimaryButton, SecondaryButton, Card } from "../../components/ui/Form";
import type { Language, ReceptionConfiguration } from "../../models";

const ACTIVATION_STEPS = [
  "Creating receptionist identity",
  "Connecting hospital profile",
  "Preparing communication channel",
  "Initialising Reception configuration",
];

export function ReceptionStep() {
  const navigate = useNavigate();
  const { draft, generateHospitalId, setReceptionConfig } = useOnboardingStore();
  const hospitals = useAppStore((s) => s.hospitals);

  const [identityName, setIdentityName] = useState(`CLINOVA Reception — ${draft.name || "Your Hospital"}`);
  const [greeting, setGreeting] = useState(`Thank you for calling ${draft.name || "us"}. How can I help you today?`);
  const [languages, setLanguages] = useState<Language[]>(["en"]);
  const [vapiAssistantId, setVapiAssistantId] = useState("");
  const [importedNumber, setImportedNumber] = useState("");

  const [activating, setActivating] = useState(false);
  const [activeStep, setActiveStep] = useState(0);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!draft.hospitalId) {
      generateHospitalId(hospitals.map((h) => h.id));
    }
  }, [draft.hospitalId, generateHospitalId, hospitals]);

  const toggleLanguage = (lang: Language) => {
    setLanguages((prev) => (prev.includes(lang) ? prev.filter((l) => l !== lang) : [...prev, lang]));
  };

  const runActivation = () => {
    setActivating(true);
    setActiveStep(0);
    let step = 0;
    const interval = setInterval(() => {
      step += 1;
      if (step >= ACTIVATION_STEPS.length) {
        clearInterval(interval);
        setDone(true);
        const config: ReceptionConfiguration = {
          ...DEFAULT_RECEPTION_TEMPLATE,
          hospitalId: draft.hospitalId ?? "CLN-HOSP-0000",
          identityName,
          greeting,
          supportedLanguages: languages,
          vapiAssistantId: vapiAssistantId || undefined,
          importedPhoneNumber: importedNumber || undefined,
          integrationStatus: vapiAssistantId ? "configured-in-vapi" : "frontend-preview",
        };
        setReceptionConfig(config);
      } else {
        setActiveStep(step);
      }
    }, 650);
  };

  return (
    <div>
      <h1 className="text-2xl font-semibold text-midnight-navy md:text-3xl">
        Meet your hospital's new receptionist.
      </h1>
      <p className="mt-2 max-w-xl text-secondary-text">
        Your CLINOVA Hospital ID has been generated for this demonstration.
      </p>

      <Card className="mt-6 inline-block">
        <p className="text-xs font-medium uppercase tracking-wide text-secondary-text">CLINOVA Hospital ID</p>
        <p className="font-mono-clinova mt-1 text-lg font-bold text-midnight-navy">
          {draft.hospitalId ?? "Generating…"}
        </p>
        <p className="mt-1 text-[11px] text-secondary-text">
          Demonstration-generated identifier. A production deployment would assign this through
          backend registration.
        </p>
      </Card>

      {!activating && !done && (
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card>
            <FormField label="Reception Identity">
              <TextInput value={identityName} onChange={(e) => setIdentityName(e.target.value)} />
            </FormField>
            <FormField label="Greeting" hint="What callers hear first">
              <textarea
                value={greeting}
                onChange={(e) => setGreeting(e.target.value)}
                rows={3}
                className="w-full rounded-xl border border-cool-grey bg-pure-white px-4 py-2.5 text-sm text-body-text outline-none focus:border-cobalt-blue focus:ring-2 focus:ring-cobalt-blue/15"
              />
            </FormField>
            <div className="mt-4">
              <p className="mb-1.5 text-sm font-medium text-body-text">Supported Languages</p>
              <div className="flex gap-2">
                {SUPPORTED_LANGUAGES.map((l) => (
                  <button
                    key={l.id}
                    onClick={() => toggleLanguage(l.id)}
                    className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                      languages.includes(l.id)
                        ? "border-cobalt-blue bg-cobalt-blue text-pure-white"
                        : "border-cool-grey text-secondary-text"
                    }`}
                  >
                    {l.label}
                  </button>
                ))}
              </div>
            </div>
          </Card>

          <Card>
            <p className="text-sm font-semibold text-body-text">Vapi Assistant Configuration</p>
            <p className="mt-1 text-xs text-secondary-text">
              If a CLINOVA Reception assistant already exists in Vapi with an imported Twilio
              number, enter its identifiers below. This is a frontend preview only — no live
              dashboard or webhook connection exists in this build.
            </p>
            <FormField label="Vapi Assistant ID" hint="Optional">
              <TextInput
                value={vapiAssistantId}
                onChange={(e) => setVapiAssistantId(e.target.value)}
                placeholder="asst_..."
              />
            </FormField>
            <FormField label="Imported Phone Number" hint="Optional">
              <TextInput
                value={importedNumber}
                onChange={(e) => setImportedNumber(e.target.value)}
                placeholder="+91 ..."
              />
            </FormField>
            <div className="mt-3 flex items-center gap-2 rounded-xl bg-cool-grey p-3 text-xs text-secondary-text">
              <PhoneOff size={14} />
              {importedNumber
                ? "Number entered — status: configured in Vapi (frontend record only)."
                : "No number provisioned yet. Status: not yet provisioned."}
            </div>
          </Card>
        </div>
      )}

      {activating && (
        <Card className="mt-6">
          <ul className="space-y-3">
            {ACTIVATION_STEPS.map((step, i) => (
              <li key={step} className="flex items-center gap-3 text-sm">
                {i < activeStep || done ? (
                  <CheckCircle2 size={18} className="text-cobalt-blue" />
                ) : i === activeStep ? (
                  <Loader2 size={18} className="animate-spin text-midnight-navy" />
                ) : (
                  <span className="h-[18px] w-[18px] rounded-full border-2 border-cool-grey" />
                )}
                <span className={i <= activeStep ? "text-body-text" : "text-secondary-text"}>{step}</span>
              </li>
            ))}
          </ul>

          <AnimatePresence>
            {done && (
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="mt-6 rounded-xl border border-cobalt-blue/30 bg-cobalt-blue/5 p-4"
              >
                <p className="font-mono-clinova text-sm font-bold text-midnight-navy">CLINOVA RECEPTION</p>
                <p className="font-mono-clinova text-xs text-cobalt-blue">STATUS: DEMONSTRATION READY</p>
                <p className="mt-2 text-xs text-secondary-text">
                  Phone number: {importedNumber || "NOT YET PROVISIONED"}
                </p>
              </motion.div>
            )}
          </AnimatePresence>
        </Card>
      )}

      <div className="mt-8 flex justify-between">
        <SecondaryButton onClick={() => navigate("/hospital/onboarding/verify")}>Back</SecondaryButton>
        {!activating ? (
          <PrimaryButton onClick={runActivation}>Activate CLINOVA Reception</PrimaryButton>
        ) : (
          <PrimaryButton
            onClick={() => navigate("/hospital/onboarding/airgents")}
            disabled={!done}
          >
            Continue to AirGent Deployment
          </PrimaryButton>
        )}
      </div>
    </div>
  );
}
