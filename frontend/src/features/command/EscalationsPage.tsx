import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, PhoneForwarded } from "lucide-react";
import { commandRequest, toDate, useCommandData, type StaffEscalation, type StaffMember } from "../../services/commandApi";

type Filter = "open" | "acknowledged" | "resolved" | "all";
const URGENCY: Record<string, string> = { emergency: "bg-bright-red text-pure-white", high: "bg-bright-red/15 text-bright-red", medium: "bg-amber-100 text-amber-800", low: "bg-soft-white text-secondary-text" };

/** Escalations raised by CLINOVA Guard and Reception (escalate_to_staff), from Firestore. */
export function EscalationsPage() {
  const navigate = useNavigate();
  const { data, error, reload } = useCommandData<{ escalations: StaffEscalation[] }>("/api/escalations?limit=100", ["clinova:escalation:created", "clinova:escalation:updated"], 15_000);
  const { data: staff } = useCommandData<{ staff: StaffMember[] }>("/api/staff");
  const [filter, setFilter] = useState<Filter>("open");
  const [responder, setResponder] = useState<string>("");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const rows = useMemo(() => (data?.escalations ?? []).filter((e) => filter === "all" || e.status === filter), [data, filter]);
  const name = (id: string | null) => staff?.staff.find((s) => s.staffId === id)?.name ?? null;

  const act = async (e: StaffEscalation, action: "acknowledge" | "resolve") => {
    setBusy(e.escalationId);
    setNotice(null);
    try {
      await commandRequest("POST", `/api/escalations/${e.escalationId}`, { action, ...(responder ? { staffId: responder } : {}) });
      await reload();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Could not update.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <h1 className="text-2xl font-semibold text-midnight-navy">Escalations</h1>
      <p className="mt-1 text-sm text-secondary-text">Raised by CLINOVA Guard (emergency words on a call) and by Reception when a caller needs a person. Emergency and high-urgency calls are transferred to the escalation desk.</p>
      {error && <p className="mt-4 rounded-xl bg-bright-red/5 p-3 text-sm text-bright-red">{error}</p>}
      {notice && <p className="mt-4 rounded-xl bg-bright-red/5 p-3 text-sm text-bright-red">{notice}</p>}

      <div className="mt-5 flex flex-wrap items-center gap-2">
        {(["open", "acknowledged", "resolved", "all"] as Filter[]).map((f) => (
          <button key={f} onClick={() => setFilter(f)} className={`rounded-full px-3 py-1.5 text-xs font-semibold capitalize ${filter === f ? "bg-midnight-navy text-pure-white" : "border border-cool-grey bg-pure-white text-secondary-text"}`}>
            {f} ({(data?.escalations ?? []).filter((e) => f === "all" || e.status === f).length})
          </button>
        ))}
        <label className="ml-auto flex items-center gap-2 text-xs text-secondary-text">
          Handled by
          <select value={responder} onChange={(e) => setResponder(e.target.value)} className="rounded-lg border border-cool-grey bg-pure-white px-2 py-1 text-sm text-body-text">
            <option value="">(not recorded)</option>
            {staff?.staff.map((s) => <option key={s.staffId} value={s.staffId}>{s.name} · {s.role}</option>)}
          </select>
        </label>
      </div>

      <ul className="mt-4 space-y-3">
        {rows.map((e) => (
          <li key={e.escalationId} className={`rounded-2xl border bg-pure-white p-4 ${e.urgency === "emergency" && e.status === "open" ? "border-bright-red" : "border-cool-grey"}`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${URGENCY[e.urgency] ?? URGENCY.low}`}>{e.urgency}</span>
                  <span className="text-xs capitalize text-secondary-text">{e.status}{name(e.assignedStaffId) ? ` · ${name(e.assignedStaffId)}` : ""}</span>
                  <span className="text-xs text-secondary-text">· {toDate(e.createdAt)?.toLocaleString() ?? ""}</span>
                </div>
                <p className="mt-1 flex items-center gap-1 text-sm font-semibold text-body-text">
                  {e.reason.startsWith("guard:") ? <><AlertTriangle size={14} className="text-bright-red" /> CLINOVA Guard: emergency language</> : e.reason}
                </p>
                <p className="mt-1 text-xs text-secondary-text">{e.summary}</p>
              </div>
              <div className="flex shrink-0 gap-2">
                {e.callId && (
                  <button onClick={() => navigate(`/hospital/command/call-centre?call=${encodeURIComponent(e.callId!)}`)} className="flex items-center gap-1 rounded-lg border border-cool-grey px-3 py-1 text-xs font-semibold text-body-text">
                    <PhoneForwarded size={12} /> Call
                  </button>
                )}
                {e.status === "open" && <button disabled={busy === e.escalationId} onClick={() => act(e, "acknowledge")} className="rounded-lg bg-cobalt-blue px-3 py-1 text-xs font-semibold text-pure-white disabled:opacity-50">Acknowledge</button>}
                {e.status !== "resolved" && <button disabled={busy === e.escalationId} onClick={() => act(e, "resolve")} className="rounded-lg border border-cobalt-blue px-3 py-1 text-xs font-semibold text-cobalt-blue disabled:opacity-50">Resolve</button>}
              </div>
            </div>
          </li>
        ))}
        {data && rows.length === 0 && <li className="rounded-2xl border border-cool-grey bg-pure-white p-8 text-center text-sm text-secondary-text">No {filter === "all" ? "" : filter} escalations.</li>}
      </ul>
    </div>
  );
}
