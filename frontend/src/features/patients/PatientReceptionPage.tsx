import { useAppStore } from "../../store/useAppStore";
import { DemoBadge } from "../../components/ui/Badges";
import { PhoneCall } from "lucide-react";

export function PatientReceptionPage() {
  const session = useAppStore((s) => s.session);
  const reception = useAppStore((s) => s.receptionConfigs.find((r) => r.hospitalId === session.activeHospitalId));

  const canCall = !!reception?.importedPhoneNumber;

  return (
    <div className="px-4 py-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-midnight-navy">CLINOVA Reception</h1>
        <DemoBadge />
      </div>

      <div className="mt-5 rounded-2xl bg-midnight-navy p-6 text-center text-soft-white">
        <PhoneCall size={28} className="mx-auto text-cobalt-blue" />
        <p className="mt-3 text-sm font-semibold">{reception?.identityName ?? "CLINOVA Reception"}</p>
        <p className="mt-1 text-xs text-cool-grey">
          Languages: {reception?.supportedLanguages.join(", ").toUpperCase() ?? "—"}
        </p>
        <a
          href={canCall ? `tel:${reception?.importedPhoneNumber}` : undefined}
          aria-disabled={!canCall}
          className={`mt-5 inline-flex items-center justify-center gap-2 rounded-full px-6 py-3 text-sm font-semibold ${
            canCall ? "bg-cobalt-blue text-pure-white" : "cursor-not-allowed bg-pure-white/10 text-cool-grey"
          }`}
        >
          <PhoneCall size={15} />
          {canCall ? "Call Hospital" : "Number not yet provisioned"}
        </a>
      </div>

      <p className="mt-4 text-center text-xs text-secondary-text">
        For urgent medical concerns, contact your hospital's emergency line directly. CLINOVA does
        not provide clinical advice.
      </p>
    </div>
  );
}
