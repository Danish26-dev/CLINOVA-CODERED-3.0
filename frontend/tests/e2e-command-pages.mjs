// CLINOVA Command pages render real data (no demo badges), and the patient
// app can cancel an appointment that Command then shows as cancelled.
//   APP_URL=... API_URL=... VAPI_WEBHOOK_BEARER_TOKEN=... node tests/e2e-command-pages.mjs
import puppeteer from "puppeteer";
import { mkdirSync } from "node:fs";

const APP = process.env.APP_URL;
const API = process.env.API_URL || APP;
const VAPI = process.env.VAPI_WEBHOOK_BEARER_TOKEN;
const SHOTS = process.env.SHOTS_DIR || "./shots";
mkdirSync(SHOTS, { recursive: true });
let failures = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} - ${name}${extra ? ` (${String(extra).slice(0, 160)})` : ""}`);
  if (!ok) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const has = (page, t, timeout = 30000) => page.waitForFunction((s) => document.body.innerText.toLowerCase().includes(s.toLowerCase()), { timeout, polling: 250 }, t).then(() => true, () => false);
const click = (page, label) => page.evaluate((l) => { const b = [...document.querySelectorAll("button,a")].find((x) => x.textContent.toLowerCase().includes(l.toLowerCase()) && !x.disabled); b?.click(); return !!b; }, label);

// A booking to cancel in the patient app.
const run = Date.now();
const local10 = `73${String(run).slice(-8)}`;
const caller = { id: `e2e-app-cmd-${run}`, customer: { number: `+91${local10}` } };
const vapi = (message) => fetch(`${API}/api/vapi/webhook`, { method: "POST", headers: { "content-type": "application/json", Authorization: `Bearer ${VAPI}` }, body: JSON.stringify({ message }) }).then((r) => r.json());
const tool = async (name, args) => (await vapi({ type: "tool-calls", call: caller, toolCallList: [{ id: `t-${Math.random().toString(36).slice(2)}`, type: "function", function: { name, arguments: args } }] })).results?.[0];
const d = new Date();
d.setUTCDate(d.getUTCDate() + 4);
while (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
const date = d.toISOString().slice(0, 10);
await vapi({ type: "status-update", status: "in-progress", call: caller });
const av = await tool("check_appointment_availability", { department: "Cardiology", preferredDate: date });
const slot = (av?.result ?? "").match(/\b\d{2}:\d{2}\b/)?.[0];
const b = await tool("book_appointment", { department: "Cardiology", date, time: slot, patientName: "Asha Rao" });
check("booked Cardiology by phone", /Booking reference/.test(b?.result ?? ""), b?.result ?? b?.error);
const ref = (b?.result ?? "").match(/Booking reference (\w+)/)?.[1];
await vapi({ type: "end-of-call-report", endedReason: "customer-ended-call", durationSeconds: 20, call: caller });

const browser = await puppeteer.launch({ headless: "new" });
const errors = [];
try {
  // ---- patient app: cancel ----
  const p = await browser.newPage();
  p.on("pageerror", (e) => errors.push(`patient: ${e.message}`));
  p.on("dialog", (dlg) => dlg.accept());
  await p.setViewport({ width: 390, height: 844, isMobile: true });
  await p.goto(`${APP}/patient/connect`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await has(p, "Phone number you booked with");
  await p.type('input[aria-label="Phone number"]', local10);
  await p.type('input[aria-label="PIN"]', local10.slice(-4));
  await click(p, "Log in");
  await has(p, "Hi, Asha");
  await p.goto(`${APP}/patient/appointments`, { waitUntil: "domcontentloaded" });
  check("patient sees the booking with a Cancel button", await has(p, "Cardiology") && await has(p, "Cancel appointment"));
  await click(p, "Cancel appointment");
  check("patient is asked to confirm", await has(p, "Cancel this appointment?"));
  await click(p, "Yes, cancel it");
  check("patient cancels it", await has(p, "Cancelled your Cardiology appointment") && await has(p, "cancelled"));
  await p.goto(`${APP}/patient/reception`, { waitUntil: "domcontentloaded" });
  check("patient Reception tab is real (no demo badge)", await has(p, "Contact Reception") && !(await p.evaluate(() => /demo mode|number not yet provisioned/i.test(document.body.innerText))));

  // ---- Command ----
  const c = await browser.newPage();
  c.on("pageerror", (e) => errors.push(`command: ${e.message}`));
  c.on("dialog", (dlg) => dlg.accept());
  await c.setViewport({ width: 1366, height: 900 });
  await c.goto(`${APP}/login`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await has(c, "Hospital / Healthcare Provider");
  await click(c, "Hospital / Healthcare Provider");
  await sleep(300);
  await c.type('input[type="email"]', "demo.admin@sanjeevani.example.org");
  await click(c, "Continue");
  await sleep(800);
  const page = async (path, expect, shot) => {
    await c.goto(`${APP}/hospital/command${path}`, { waitUntil: "domcontentloaded", timeout: 60000 });
    const ok = (await Promise.all(expect.map((t) => has(c, t, 20000)))).every(Boolean);
    // Wait for the data to arrive (no "…" placeholders or loading rows) before the screenshot.
    await c.waitForFunction(() => !/Loading appointments…|\n…\n/.test(document.body.innerText), { timeout: 20000, polling: 300 }).catch(() => undefined);
    await sleep(800);
    const demo = await c.evaluate(() => /demo mode|local demo|fictional seeded|frontend-only build|simulator|preview mode/i.test(document.body.innerText));
    await c.screenshot({ path: `${SHOTS}/cmd-${shot}.png`, fullPage: true });
    return ok && !demo;
  };
  check("Overview shows live KPIs", await page("", ["Upcoming appointments", "Open escalations", "Recent calls"], "overview"));
  check("Reception shows real setup and call stats", await page("/reception", ["Calls today", "Emergency transfer to", "What Reception did"], "reception"));
  check("AirGents shows real activity", await page("/airgents", ["Patients today", "Deployed paths"], "airgents"));
  check("Appointments lists real bookings (incl. the patient's cancellation)", await page("/appointments", ["upcoming (", "cancelled (", "Reference"], "appointments"));
  await click(c, "cancelled (");
  check("…the cancelled Cardiology booking, by patient (app)", await has(c, ref ?? "????") && await has(c, "by patient (app)"));
  check("Call Centre has no simulator", await page("/call-centre", ["Live Reception"], "call-centre"));
  check("Escalations shows real escalations", await page("/escalations", ["Raised by CLINOVA Guard"], "escalations"));
  check("Staff directory is real", await page("/staff", ["Add a staff member"], "staff"));
  check("Settings edits the real hospital record", await page("/settings", ["Departments", "Emergency / escalation desk number", "System status"], "settings"));
  check("Sidebar has no demo items", !(await c.evaluate(() => /Spatial Atlas \(demo\)|Demo Reset/.test(document.body.innerText))));
  check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
} finally {
  await browser.close();
}
console.log(`\n${failures === 0 ? "All Command page checks passed." : `${failures} check(s) failed.`}`);
process.exit(failures === 0 ? 0 : 1);
