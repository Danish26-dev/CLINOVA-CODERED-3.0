import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { StatusPill } from "../../components/ui/Badges";
import { commandRequest, useCommandData, type StaffAppointment } from "../../services/commandApi";

type Filter = "upcoming" | "all" | "booked" | "rescheduled" | "cancelled" | "completed";
const FILTERS: Filter[] = ["upcoming", "all", "booked", "rescheduled", "cancelled", "completed"];
const BY: Record<string, string> = { "patient-app": "by patient (app)", "reception-call": "by phone (Reception)", staff: "by staff" };

/** Appointments booked by phone (CLINOVA Reception), from Firestore. Staff can cancel. */
export function AppointmentsPage() {
  const { data, error, reload } = useCommandData<{ appointments: StaffAppointment[] }>("/api/appointments", ["clinova:appointment:updated", "clinova:journey:updated", "clinova:call:completed"]);
  const [filter, setFilter] = useState<Filter>("upcoming");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const rows = useMemo(() => {
    const all = data?.appointments ?? [];
    const f = all.filter((a) => (filter === "all" ? true : filter === "upcoming" ? a.upcoming : a.status === filter));
    const n = q.trim().toLowerCase();
    const s = n ? f.filter((a) => [a.department, a.patientName ?? "", a.reference, a.patientPhone ?? "", a.date].some((x) => x.toLowerCase().includes(n))) : f;
    return filter === "upcoming" ? [...s].sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`)) : s;
  }, [data, filter, q]);

  const cancel = async (a: StaffAppointment) => {
    if (!confirm(`Cancel ${a.department} on ${a.date} at ${a.time} for ${a.patientName ?? "this patient"}? The slot becomes free again.`)) return;
    setBusy(a.appointmentId);
    setNotice(null);
    try {
      await commandRequest("POST", `/api/appointments/${a.appointmentId}/cancel`, {});
      setNotice(`Cancelled ${a.department} · ${a.date} ${a.time} (ref ${a.reference}).`);
      await reload();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Could not cancel.");
    } finally {
      setBusy(null);
    }
  };

  const count = (f: Filter) => (data?.appointments ?? []).filter((a) => (f === "all" ? true : f === "upcoming" ? a.upcoming : a.status === f)).length;

  return (
    <div>
      <h1 className="text-2xl font-semibold text-midnight-navy">Appointments</h1>
      <p className="mt-1 text-sm text-secondary-text">Booked, rescheduled and cancelled by phone with CLINOVA Reception, in the patient app, or here. Updates live.</p>
      {error && <p className="mt-4 rounded-xl bg-bright-red/5 p-3 text-sm text-bright-red">{error}</p>}
      {notice && <p className="mt-4 rounded-xl bg-cobalt-blue/5 p-3 text-sm text-body-text">{notice}</p>}

      <div className="mt-5 flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <button key={f} onClick={() => setFilter(f)} className={`rounded-full px-3 py-1.5 text-xs font-semibold capitalize ${filter === f ? "bg-midnight-navy text-pure-white" : "border border-cool-grey bg-pure-white text-secondary-text"}`}>
            {f} ({count(f)})
          </button>
        ))}
        <label className="ml-auto flex items-center gap-2 rounded-xl border border-cool-grey bg-pure-white px-3 py-1.5">
          <Search size={14} className="text-secondary-text" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search patient, department, reference" className="w-56 text-sm outline-none" />
        </label>
      </div>

      <div className="mt-4 overflow-x-auto rounded-2xl border border-cool-grey bg-pure-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-cool-grey text-xs uppercase tracking-wide text-secondary-text">
            <tr>
              <th className="px-4 py-3">Patient</th>
              <th className="px-4 py-3">Department</th>
              <th className="px-4 py-3">Date · time</th>
              <th className="px-4 py-3">Reference</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.appointmentId} className="border-b border-cool-grey/60 last:border-0">
                <td className="px-4 py-3">
                  <p className="font-semibold text-body-text">{a.patientName ?? "—"}</p>
                  <p className="font-mono-clinova text-xs text-secondary-text">{a.patientPhone ?? ""}</p>
                </td>
                <td className="px-4 py-3 text-body-text">{a.department}</td>
                <td className="px-4 py-3 text-body-text">{a.date} · {a.time}</td>
                <td className="px-4 py-3 font-mono-clinova text-xs text-secondary-text">{a.reference}</td>
                <td className="px-4 py-3">
                  <StatusPill status={a.status === "cancelled" ? "escalated" : a.upcoming ? "active" : a.status === "completed" ? "completed" : "pending"} labelOverride={a.status === "booked" && !a.upcoming ? "past" : a.status} />
                  {a.status === "cancelled" && a.cancelledBy && <p className="mt-1 text-[11px] text-secondary-text">{BY[a.cancelledBy] ?? a.cancelledBy}</p>}
                </td>
                <td className="px-4 py-3 text-right">
                  {a.upcoming && (
                    <button disabled={busy === a.appointmentId} onClick={() => cancel(a)} className="rounded-lg border border-bright-red/40 px-3 py-1 text-xs font-semibold text-bright-red disabled:opacity-50">
                      {busy === a.appointmentId ? "Cancelling…" : "Cancel"}
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {!data && !error && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-sm text-secondary-text">Loading appointments…</td>
              </tr>
            )}
            {data && rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-sm text-secondary-text">No appointments match.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
