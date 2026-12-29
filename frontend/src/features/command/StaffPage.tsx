import { useState } from "react";
import { ShieldCheck, Trash2, UserPlus } from "lucide-react";
import { commandRequest, useCommandData, type StaffMember } from "../../services/commandApi";

const EMPTY = { name: "", role: "", department: "", phone: "", escalationResponder: false };

/** Staff directory (Firestore `staff`): who is on duty and who handles escalations. */
export function StaffPage() {
  const { data, error, reload } = useCommandData<{ staff: StaffMember[] }>("/api/staff");
  const { data: hosp } = useCommandData<{ hospital: { departments: string[] } }>("/api/hospital");
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const add = async () => {
    setBusy(true);
    setNotice(null);
    try {
      await commandRequest("POST", "/api/staff", {
        name: form.name,
        role: form.role,
        department: form.department || null,
        phone: form.phone ? form.phone.replace(/[\s-]/g, "") : null,
        onDuty: true,
        escalationResponder: form.escalationResponder,
      });
      setForm(EMPTY);
      await reload();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Could not add.");
    } finally {
      setBusy(false);
    }
  };
  const patch = async (m: StaffMember, p: Partial<StaffMember>) => {
    await commandRequest("PATCH", `/api/staff/${m.staffId}`, p).catch((e) => setNotice(e.message));
    await reload();
  };
  const remove = async (m: StaffMember) => {
    if (!confirm(`Remove ${m.name} from the staff directory?`)) return;
    await commandRequest("DELETE", `/api/staff/${m.staffId}`).catch((e) => setNotice(e.message));
    await reload();
  };

  return (
    <div>
      <h1 className="text-2xl font-semibold text-midnight-navy">Staff</h1>
      <p className="mt-1 text-sm text-secondary-text">Your team. Escalation responders can be recorded when an escalation is acknowledged or resolved.</p>
      {(error || notice) && <p className="mt-4 rounded-xl bg-bright-red/5 p-3 text-sm text-bright-red">{error ?? notice}</p>}

      <div className="mt-5 rounded-2xl border border-cool-grey bg-pure-white p-4">
        <p className="flex items-center gap-2 text-sm font-semibold text-body-text"><UserPlus size={16} className="text-cobalt-blue" /> Add a staff member</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Name" className="rounded-xl border border-cool-grey px-3 py-2 text-sm" />
          <input value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} placeholder="Role (e.g. Front desk nurse)" className="rounded-xl border border-cool-grey px-3 py-2 text-sm" />
          <select value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} className="rounded-xl border border-cool-grey px-3 py-2 text-sm">
            <option value="">No department</option>
            {hosp?.hospital.departments.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
          <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="Phone (+91…)" className="rounded-xl border border-cool-grey px-3 py-2 text-sm" />
          <label className="flex items-center gap-2 text-xs text-body-text">
            <input type="checkbox" checked={form.escalationResponder} onChange={(e) => setForm({ ...form, escalationResponder: e.target.checked })} /> Escalation responder
          </label>
        </div>
        <button disabled={busy || form.name.trim().length < 2 || form.role.trim().length < 2} onClick={add} className="mt-3 rounded-xl bg-cobalt-blue px-4 py-2 text-sm font-semibold text-pure-white disabled:opacity-50">{busy ? "Adding…" : "Add"}</button>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {data?.staff.map((m) => (
          <div key={m.staffId} className="rounded-2xl border border-cool-grey bg-pure-white p-5">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-sm font-semibold text-body-text">{m.name}</p>
                <p className="text-xs text-secondary-text">{m.role}{m.department ? ` · ${m.department}` : ""}</p>
              </div>
              <button onClick={() => remove(m)} aria-label={`Remove ${m.name}`} className="text-secondary-text hover:text-bright-red"><Trash2 size={15} /></button>
            </div>
            {m.phone && <p className="font-mono-clinova mt-2 text-xs text-secondary-text">{m.phone}</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              <button onClick={() => patch(m, { onDuty: !m.onDuty })} className={`rounded-full px-3 py-1 text-[11px] font-semibold ${m.onDuty ? "bg-cobalt-blue/10 text-cobalt-blue" : "bg-soft-white text-secondary-text"}`}>
                {m.onDuty ? "● On duty" : "○ Off duty"}
              </button>
              <button onClick={() => patch(m, { escalationResponder: !m.escalationResponder })} className={`flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold ${m.escalationResponder ? "bg-bright-red/10 text-bright-red" : "bg-soft-white text-secondary-text"}`}>
                <ShieldCheck size={12} /> {m.escalationResponder ? "Escalation responder" : "Not a responder"}
              </button>
            </div>
          </div>
        ))}
        {data && data.staff.length === 0 && <p className="text-sm text-secondary-text">No staff added yet.</p>}
      </div>
    </div>
  );
}
