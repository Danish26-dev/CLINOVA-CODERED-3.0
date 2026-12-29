import { useEffect, useState } from "react";
import { CheckCircle2, XCircle } from "lucide-react";
import { commandRequest, useCommandData, type HospitalSettings, type Readiness } from "../../services/commandApi";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const listOf = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

/** Hospital settings used by CLINOVA Reception and the AirGents (Firestore `hospitals`). */
export function SettingsPage() {
  const { data, error, reload } = useCommandData<{ hospital: HospitalSettings }>("/api/hospital", [], 120_000);
  const { data: ready } = useCommandData<Readiness>("/api/ready", [], 60_000);
  const [f, setF] = useState<{ name: string; departments: string; slots: string; days: number[]; hours: string; escalation: string; reception: string; languages: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    const h = data?.hospital;
    if (!h || f) return;
    setF({
      name: h.name,
      departments: h.departments.join(", "),
      slots: h.appointmentSlots.join(", "),
      days: h.workingDays,
      hours: h.operatingHours ?? "",
      escalation: h.escalationContact ?? "",
      reception: h.receptionNumbers.join(", "),
      languages: h.supportedLanguages.join(", "),
    });
  }, [data, f]);

  const save = async () => {
    if (!f) return;
    setBusy(true);
    setNotice(null);
    try {
      await commandRequest("PATCH", "/api/hospital", {
        name: f.name,
        departments: listOf(f.departments),
        appointmentSlots: listOf(f.slots),
        workingDays: f.days,
        operatingHours: f.hours || null,
        escalationContact: f.escalation ? f.escalation.replace(/[\s-]/g, "") : null,
        receptionNumbers: listOf(f.reception).map((n) => n.replace(/[\s-]/g, "")),
        supportedLanguages: listOf(f.languages),
      });
      setNotice({ ok: true, text: "Saved. Reception and the AirGents use these settings from the next call." });
      setF(null);
      await reload();
    } catch (e) {
      setNotice({ ok: false, text: e instanceof Error ? e.message : "Could not save." });
    } finally {
      setBusy(false);
    }
  };

  const h = data?.hospital;
  return (
    <div>
      <h1 className="text-2xl font-semibold text-midnight-navy">Settings</h1>
      <p className="mt-1 text-sm text-secondary-text">{h ? `${h.name} · ${h.hospitalId}` : "…"}</p>
      {error && <p className="mt-4 rounded-xl bg-bright-red/5 p-3 text-sm text-bright-red">{error}</p>}

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <div className="space-y-4 rounded-2xl border border-cool-grey bg-pure-white p-5 lg:col-span-2">
          <p className="text-sm font-semibold text-body-text">Hospital configuration</p>
          {f && (
            <>
              <Field label="Hospital name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className="input" /></Field>
              <Field label="Departments (comma separated): Reception books these; AirGent paths lead to them">
                <textarea value={f.departments} onChange={(e) => setF({ ...f, departments: e.target.value })} rows={2} className="input" />
              </Field>
              <Field label="Bookable appointment slots (HH:mm, comma separated)">
                <textarea value={f.slots} onChange={(e) => setF({ ...f, slots: e.target.value })} rows={2} className="input font-mono-clinova" />
              </Field>
              <Field label="Working days">
                <div className="flex flex-wrap gap-2">
                  {DAYS.map((d, i) => {
                    const n = i + 1;
                    const on = f.days.includes(n);
                    return (
                      <button key={d} onClick={() => setF({ ...f, days: on ? f.days.filter((x) => x !== n) : [...f.days, n].sort() })} className={`rounded-full px-3 py-1 text-xs font-semibold ${on ? "bg-midnight-navy text-pure-white" : "border border-cool-grey text-secondary-text"}`}>
                        {d}
                      </button>
                    );
                  })}
                </div>
              </Field>
              <Field label="Opening hours (said by Reception)"><input value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value })} className="input" /></Field>
              <Field label="Emergency / escalation desk number: urgent calls are transferred here">
                <input value={f.escalation} onChange={(e) => setF({ ...f, escalation: e.target.value })} placeholder={h?.escalationContactSource === "deployment" ? `Using the deployment number ${h.escalationContactEffective ?? ""}` : "+919876543210"} className="input font-mono-clinova" />
              </Field>
              <Field label="Reception phone numbers patients call (shown in the patient app)"><input value={f.reception} onChange={(e) => setF({ ...f, reception: e.target.value })} placeholder="+1…, +91…" className="input font-mono-clinova" /></Field>
              <Field label="Languages (codes)"><input value={f.languages} onChange={(e) => setF({ ...f, languages: e.target.value })} className="input" /></Field>
              {notice && <p className={`rounded-xl p-3 text-sm ${notice.ok ? "bg-cobalt-blue/5 text-body-text" : "bg-bright-red/5 text-bright-red"}`}>{notice.text}</p>}
              <button disabled={busy} onClick={save} className="rounded-xl bg-cobalt-blue px-5 py-2 text-sm font-semibold text-pure-white disabled:opacity-50">{busy ? "Saving…" : "Save settings"}</button>
            </>
          )}
        </div>

        <div className="rounded-2xl border border-cool-grey bg-pure-white p-5">
          <p className="text-sm font-semibold text-body-text">System status</p>
          <ul className="mt-3 space-y-2 text-sm">
            <Status ok={ready?.firestore === "connected"} label="Firestore database" />
            <Status ok={ready?.vertexAi === "configured"} label={`Vertex AI (${ready?.vertexAiModel ?? "…"})`} />
            <Status ok={ready?.vapiWebhookAuth === "configured"} label="Vapi webhook authentication" />
            <Status ok={!!h?.escalationContactEffective} label={`Escalation desk ${h?.escalationContactEffective ?? "not set"}`} />
            <Status ok={ready?.spatialEvents === "configured"} label="Spatial service events" />
          </ul>
        </div>
      </div>
      <style>{".input{width:100%;border:1px solid #D6DCE5;border-radius:12px;padding:8px 12px;font-size:14px}"}</style>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-semibold text-secondary-text">{label}</span>
      {children}
    </label>
  );
}

function Status({ ok, label }: { ok: boolean; label: string }) {
  return (
    <li className="flex items-center gap-2">
      {ok ? <CheckCircle2 size={16} className="text-cobalt-blue" /> : <XCircle size={16} className="text-bright-red" />}
      <span className="text-body-text">{label}</span>
    </li>
  );
}
