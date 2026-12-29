import { useNavigate } from "react-router-dom";
import { CheckCircle2, PhoneCall, XCircle } from "lucide-react";
import { useCommandData, type ReceptionStatus } from "../../services/commandApi";

const TOOL_LABEL: Record<string, string> = {
  lookup_patient: "Patient verified",
  check_appointment_availability: "Availability checked",
  book_appointment: "Appointments booked",
  reschedule_appointment: "Appointments rescheduled",
  cancel_appointment: "Appointments cancelled",
  get_department_information: "Hospital questions answered",
  get_queue_status: "Queue status",
  get_administrative_status: "Billing / report status",
  escalate_to_staff: "Escalated to staff",
};
const LANG: Record<string, string> = { en: "English", hi: "Hindi", kn: "Kannada", ta: "Tamil", te: "Telugu", mr: "Marathi" };

/** CLINOVA Reception (Vapi voice agent): configuration and what it did, from real calls. */
export function ReceptionPage() {
  const navigate = useNavigate();
  const { data, error } = useCommandData<ReceptionStatus>("/api/reception/status", ["clinova:call:completed", "clinova:call:incoming"], 30_000);
  const mins = (s: number) => `${Math.floor(s / 60)}m ${s % 60}s`;

  return (
    <div>
      <h1 className="text-2xl font-semibold text-midnight-navy">CLINOVA Reception</h1>
      <p className="mt-1 text-sm text-secondary-text">The voice receptionist patients call: books, reschedules and cancels appointments, answers hospital questions, and escalates urgent calls.</p>
      {error && <p className="mt-4 rounded-xl bg-bright-red/5 p-3 text-sm text-bright-red">{error}</p>}

      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Calls today" value={data?.callsToday} />
        <Stat label="Calls in the last 7 days" value={data?.callsThisWeek} />
        <Stat label="Escalated calls" value={data?.escalatedCalls} />
        <Stat label="Average call" value={data ? mins(data.averageDurationSeconds) : undefined} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-cool-grey bg-pure-white p-5">
          <p className="text-sm font-semibold text-body-text">Setup</p>
          <ul className="mt-3 space-y-2 text-sm">
            <Check ok={!!data?.configured.assistant} label={`Voice assistant (Vapi) ${data?.assistantId ?? ""}`} />
            <Check ok={!!data?.configured.phoneNumber} label="Phone number connected (Twilio via Vapi)" />
            <Check ok={!!data?.configured.webhookAuth} label="Secure connection to CLINOVA (webhook token)" />
            <Check ok={!!data?.configured.escalationNumber} label={`Emergency transfer to ${data?.escalationNumber ?? "(not set)"}`} />
          </ul>
          {data && data.receptionNumbers.length > 0 && <p className="mt-3 text-sm text-body-text">Patients call: <span className="font-mono-clinova">{data.receptionNumbers.join(", ")}</span></p>}
          <p className="mt-3 text-xs text-secondary-text">Last call: {data?.lastCallAt ? new Date(data.lastCallAt).toLocaleString() : "none yet"}</p>
          <button onClick={() => navigate("/hospital/command/settings")} className="mt-2 text-xs font-semibold text-cobalt-blue">Edit numbers and hospital settings →</button>
        </div>

        <div className="rounded-2xl border border-cool-grey bg-pure-white p-5">
          <p className="text-sm font-semibold text-body-text">What Reception did (last 100 calls)</p>
          <ul className="mt-3 space-y-1.5 text-sm">
            {data && Object.keys(data.toolUsage).length === 0 && <li className="text-xs text-secondary-text">No tool activity yet.</li>}
            {data &&
              Object.entries(data.toolUsage)
                .sort((a, b) => b[1] - a[1])
                .map(([k, v]) => (
                  <li key={k} className="flex justify-between">
                    <span className="text-body-text">{TOOL_LABEL[k] ?? k}</span>
                    <span className="font-semibold text-midnight-navy">{v}</span>
                  </li>
                ))}
          </ul>
          <p className="mt-4 text-sm font-semibold text-body-text">Languages heard</p>
          <p className="mt-1 text-sm text-body-text">
            {data && Object.keys(data.languages).length
              ? Object.entries(data.languages).map(([k, v]) => `${LANG[k] ?? k} (${v})`).join(", ")
              : "—"}
          </p>
          <p className="mt-1 text-xs text-secondary-text">Supported: {data?.supportedLanguages.map((l) => LANG[l] ?? l).join(", ")}</p>
        </div>
      </div>
      <button onClick={() => navigate("/hospital/command/call-centre")} className="mt-6 flex items-center gap-2 rounded-xl bg-cobalt-blue px-4 py-2 text-sm font-semibold text-pure-white">
        <PhoneCall size={15} /> Open the live Call Centre
      </button>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number | string | undefined }) {
  return (
    <div className="rounded-2xl border border-cool-grey bg-pure-white p-5">
      <p className="text-2xl font-bold text-midnight-navy">{value ?? "…"}</p>
      <p className="mt-1 text-xs text-secondary-text">{label}</p>
    </div>
  );
}

function Check({ ok, label }: { ok: boolean; label: string }) {
  return (
    <li className="flex items-center gap-2">
      {ok ? <CheckCircle2 size={16} className="text-cobalt-blue" /> : <XCircle size={16} className="text-bright-red" />}
      <span className="text-body-text">{label}</span>
    </li>
  );
}
