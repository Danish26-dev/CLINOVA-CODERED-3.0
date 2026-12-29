// Cancellation (by phone / Reception tool and by staff) + the Command data endpoints.
//   SMOKE_TEST_BASE_URL=http://localhost:8080 VAPI_WEBHOOK_BEARER_TOKEN=... node scripts/cancel-and-command-test.mjs
const BASE = process.env.SMOKE_TEST_BASE_URL || "http://localhost:8080";
const TOKEN = process.env.VAPI_WEBHOOK_BEARER_TOKEN;
let failures = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} - ${name}${extra ? ` (${String(extra).slice(0, 160)})` : ""}`);
  if (!ok) failures++;
};
const json = (method, path, body) => fetch(`${BASE}${path}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));

const run = Date.now();
const caller = { id: `e2e-cancel-${run}`, customer: { number: `+9174${String(run).slice(-8)}` } };
const vapi = (message) => fetch(`${BASE}/api/vapi/webhook`, { method: "POST", headers: { "content-type": "application/json", Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ message }) }).then((r) => r.json());
const tool = async (name, args) => (await vapi({ type: "tool-calls", call: caller, toolCallList: [{ id: `t-${Math.random().toString(36).slice(2)}`, type: "function", function: { name, arguments: args } }] })).results?.[0];
const text = (r) => r?.result ?? r?.error ?? "";

const d = new Date();
d.setUTCDate(d.getUTCDate() + 3);
while (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
const date = d.toISOString().slice(0, 10);
await vapi({ type: "status-update", status: "in-progress", call: caller });
const slots = {};
for (const dept of ["Orthopaedics", "Gynaecology"]) {
  const av = await tool("check_appointment_availability", { department: dept, preferredDate: date });
  slots[dept] = [...text(av).matchAll(/\b\d{2}:\d{2}\b/g)].map((m) => m[0]).find((t) => !Object.values(slots).includes(t));
  const b = await tool("book_appointment", { department: dept, date, time: slots[dept], patientName: "Asha Rao" });
  check(`booked ${dept}`, /Booking reference/.test(text(b)), text(b));
}

// --- Reception (voice) cancel ---
const ask = await tool("cancel_appointment", {});
check("cancel with two bookings and no details asks which (changes nothing)", /2 active bookings/.test(text(ask)) && /Nothing has been changed/.test(text(ask)), text(ask));
const wrong = await tool("cancel_appointment", { department: "Cardiology" });
check("cancel for a department with no booking lists the real ones", /couldn't find a booking matching/.test(text(wrong)), text(wrong));
const resAsk = await tool("reschedule_appointment", { newDate: date, newTime: "15:00" });
check("reschedule with two bookings asks which", /2 active bookings/.test(text(resAsk)), text(resAsk));
const res = await tool("reschedule_appointment", { newDate: date, newTime: "15:00", department: "Orthopaedics" });
check("reschedule the chosen booking (Orthopaedics)", /Rescheduled your Orthopaedics appointment/.test(text(res)), text(res));
const cancelled = await tool("cancel_appointment", { department: "gynac" });
check("cancel by department (spoken 'gynac') cancels Gynaecology", /^Cancelled: Gynaecology/.test(text(cancelled)) && /Still booked: Orthopaedics/.test(text(cancelled)), text(cancelled));
const again = await tool("cancel_appointment", { department: "Gynaecology" });
check("a cancelled booking can't be cancelled again", /couldn't find a booking matching/.test(text(again)), text(again));
const av2 = await tool("check_appointment_availability", { department: "Gynaecology", preferredDate: date });
check("the cancelled slot is free again", text(av2).includes(slots.Gynaecology), text(av2));
await vapi({ type: "end-of-call-report", endedReason: "customer-ended-call", durationSeconds: 60, call: caller });

// --- Command: appointments + staff cancel ---
const list = await json("GET", "/api/appointments");
const mine = (list.body.appointments ?? []).filter((a) => a.patientPhone?.endsWith(caller.customer.number.slice(-4)));
check("Command lists the caller's appointments with masked phone", mine.length === 2 && mine.every((a) => /•/.test(a.patientPhone)), JSON.stringify(mine.map((a) => [a.department, a.status])));
check("Command shows the phone cancellation", mine.some((a) => a.department === "Gynaecology" && a.status === "cancelled" && a.cancelledBy === "reception-call"));
const ortho = mine.find((a) => a.department === "Orthopaedics");
const sc = await json("POST", `/api/appointments/${ortho?.appointmentId}/cancel`, {});
check("staff cancel from Command", sc.status === 200, JSON.stringify(sc.body));
const sc2 = await json("POST", `/api/appointments/${ortho?.appointmentId}/cancel`, {});
check("cancelling twice returns 409", sc2.status === 409);
const none = await tool("cancel_appointment", {});
check("with no bookings left, Reception says so", /no active appointment/i.test(text(none)), text(none));

// --- Command: other endpoints ---
const ov = await json("GET", "/api/overview");
check("overview KPIs", ov.status === 200 && typeof ov.body.appointments?.upcoming === "number" && typeof ov.body.calls?.today === "number", JSON.stringify(ov.body.appointments));
const h = await json("GET", "/api/hospital");
check("hospital settings readable", h.status === 200 && Array.isArray(h.body.hospital?.departments) && h.body.hospital.departments.includes("Gynaecology"));
const bad = await json("PATCH", "/api/hospital", { escalationContact: "12345" });
check("invalid escalation number is rejected", bad.status === 400);
const before = h.body.hospital.operatingHours;
const p = await json("PATCH", "/api/hospital", { operatingHours: `${before ?? ""} (test)` });
const h2 = await json("GET", "/api/hospital");
check("hospital settings save", p.status === 200 && h2.body.hospital.operatingHours === `${before ?? ""} (test)`);
await json("PATCH", "/api/hospital", { operatingHours: before });
const st = await json("POST", "/api/staff", { name: "E2E Test Nurse", role: "Front desk", phone: "+919900000002", escalationResponder: true });
check("staff added", st.status === 201 && st.body.staff?.staffId);
const sl = await json("GET", "/api/staff");
check("staff listed", (sl.body.staff ?? []).some((s) => s.staffId === st.body.staff?.staffId));
const sp = await json("PATCH", `/api/staff/${st.body.staff?.staffId}`, { onDuty: false });
check("staff updated", sp.status === 200);
const sd = await json("DELETE", `/api/staff/${st.body.staff?.staffId}`);
check("staff removed", sd.status === 200);
const rc = await json("GET", "/api/reception/status");
check("reception status from real calls", rc.status === 200 && typeof rc.body.callsThisWeek === "number" && (rc.body.toolUsage?.cancel_appointment ?? 0) >= 1, JSON.stringify(rc.body.toolUsage));
const ag = await json("GET", "/api/airgents/activity");
check("AirGent activity", ag.status === 200 && ag.body.agents?.length === 5);
const pt = await json("GET", "/api/patients");
check("patients list (masked)", pt.status === 200 && (pt.body.patients ?? []).every((x) => !x.phone || /•/.test(x.phone)));

console.log(`\n${failures === 0 ? "All cancel + Command checks passed." : `${failures} check(s) failed.`}`);
process.exit(failures === 0 ? 0 : 1);
