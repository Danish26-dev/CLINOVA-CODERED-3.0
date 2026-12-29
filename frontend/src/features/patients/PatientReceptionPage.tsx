import { Clock, PhoneCall } from "lucide-react";
import { usePortal } from "../../app/layouts/PatientLayout";

/** Call CLINOVA Reception: the hospital's real Reception number(s) from Command → Settings. */
export function PatientReceptionPage() {
  const { me, error } = usePortal();
  if (!me) return <div className="px-4 py-6 text-sm text-secondary-text">{error ?? "Loading…"}</div>;
  const numbers = me.hospital.receptionNumbers;

  return (
    <div className="px-4 py-6">
      <h1 className="text-xl font-semibold text-midnight-navy">Contact Reception</h1>
      <p className="mt-1 text-sm text-secondary-text">
        CLINOVA Reception answers 24×7 and speaks English, Hindi and Kannada. Call from {me.patient.phone} so it recognises you: book, reschedule or cancel appointments, or ask about the hospital.
      </p>
      <div className="mt-5 space-y-3">
        {numbers.map((n) => (
          <a key={n} href={`tel:${n}`} className="flex items-center justify-between rounded-2xl bg-midnight-navy p-5 text-soft-white">
            <span>
              <span className="block text-xs text-cool-grey">{me.hospital.name}</span>
              <span className="font-mono-clinova text-lg font-semibold">{n}</span>
            </span>
            <PhoneCall size={22} className="text-cobalt-blue" />
          </a>
        ))}
        {numbers.length === 0 && <p className="rounded-2xl border border-cool-grey bg-pure-white p-4 text-sm text-secondary-text">The hospital hasn't added its Reception number to the app yet.</p>}
      </div>
      {me.hospital.openingHours && (
        <p className="mt-5 flex items-center gap-2 text-sm text-body-text">
          <Clock size={15} className="text-cobalt-blue" /> Hospital hours: {me.hospital.openingHours}
        </p>
      )}
      <p className="mt-6 text-xs text-secondary-text">In an emergency, call 112 or go to the nearest emergency department.</p>
    </div>
  );
}
