// Patient app from the landing page: log in with the phone number used to
// book by phone + its last 4 digits as PIN, see the real bookings, then
// "I'm at the hospital" hands over to ARRIVA's check-in.
//
//   APP_URL=... API_URL=... VAPI_WEBHOOK_BEARER_TOKEN=... node tests/e2e-patient-portal.mjs
import puppeteer from "puppeteer";
import { mkdirSync } from "node:fs";

const APP = process.env.APP_URL;
const API = process.env.API_URL || APP;
const VAPI = process.env.VAPI_WEBHOOK_BEARER_TOKEN;
const SHOTS = process.env.SHOTS_DIR || "./shots";
mkdirSync(SHOTS, { recursive: true });
let failures = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} - ${name}${extra ? ` (${extra})` : ""}`);
  if (!ok) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const has = (page, t, timeout = 30000) => page.waitForFunction((s) => document.body.innerText.toLowerCase().includes(s.toLowerCase()), { timeout, polling: 200 }, t).then(() => true, () => false);
const click = (page, label) => page.evaluate((l) => { const b = [...document.querySelectorAll("button,a")].find((x) => x.textContent.toLowerCase().includes(l.toLowerCase()) && !x.disabled); b?.click(); return !!b; }, label);
const choose = (page, label) => page.evaluate((l) => { const b = [...document.querySelectorAll("[data-choice]")].find((x) => x.dataset.choice.startsWith(l) && !x.disabled); b?.click(); return !!b; }, label);
const waitChoice = (page, label) => page.waitForFunction((l) => [...document.querySelectorAll("[data-choice]")].some((x) => x.dataset.choice.startsWith(l) && !x.disabled), { timeout: 20000, polling: 150 }, label).then(() => true, () => false);
const setInput = (page, selector, value) => page.evaluate((sel, v) => { const i = document.querySelector(sel); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, ""); i.dispatchEvent(new Event("input", { bubbles: true })); }, selector, value);

// ---- two bookings by phone from one number ----
const run = Date.now();
const local10 = `76${String(run).slice(-8)}`;
const number = `+91${local10}`;
const caller = { id: `e2e-app-portal-${run}`, customer: { number } };
const vapi = (message) => fetch(`${API}/api/vapi/webhook`, { method: "POST", headers: { "content-type": "application/json", Authorization: `Bearer ${VAPI}` }, body: JSON.stringify({ message }) }).then((r) => r.json());
const tool = async (name, args) => (await vapi({ type: "tool-calls", call: caller, toolCallList: [{ id: `t-${Math.random().toString(36).slice(2)}`, type: "function", function: { name, arguments: args } }] })).results?.[0];
const d = new Date();
d.setUTCDate(d.getUTCDate() + 2);
while (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
const date = d.toISOString().slice(0, 10);
await vapi({ type: "status-update", status: "in-progress", call: caller });
const used = [];
for (const dept of ["Orthopaedics", "Gynaecology"]) {
  const av = await tool("check_appointment_availability", { department: dept, preferredDate: date });
  const slot = [...(av?.result ?? "").matchAll(/\b\d{2}:\d{2}\b/g)].map((m) => m[0]).find((t) => !used.includes(t));
  used.push(slot);
  const b = await tool("book_appointment", { department: dept, date, time: slot, patientName: "Asha Rao" });
  check(`booked ${dept} by phone`, /Booking reference/.test(b?.result ?? ""), b?.result ?? b?.error);
}
await vapi({ type: "end-of-call-report", endedReason: "customer-ended-call", durationSeconds: 30, call: caller });

// ---- API guards ----
check("/api/patient/me needs a session", (await fetch(`${API}/api/patient/me`)).status === 401);

const browser = await puppeteer.launch({ headless: "new" });
const errors = [];
try {
  const p = await browser.newPage();
  await p.evaluateOnNewDocument(() => {
    if (window.speechSynthesis) {
      window.speechSynthesis.speak = (u) => setTimeout(() => u.onend?.(new Event("end")), 30);
      window.speechSynthesis.cancel = () => undefined;
    }
    for (const k of ["SpeechRecognition", "webkitSpeechRecognition"]) Object.defineProperty(window, k, { value: undefined, configurable: true });
  });
  p.on("pageerror", (e) => errors.push(e.message));
  await p.setViewport({ width: 390, height: 844, isMobile: true });

  // Landing page → footer "Patient Login"
  await p.goto(`${APP}/`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await has(p, "Patient Login");
  await p.evaluate(() => [...document.querySelectorAll("a")].find((a) => a.textContent.trim() === "Patient Login")?.click());
  check("landing → Patient Login opens the phone + PIN login", await has(p, "Phone number you booked with") && await has(p, "last 4 digits"));
  check("patient app manifest is installable", (await p.evaluate(() => document.querySelector('link[rel="manifest"]')?.getAttribute("href"))) === "/clinova-patient.webmanifest");

  await p.type('input[aria-label="Phone number"]', local10);
  await p.type('input[aria-label="PIN"]', String((Number(local10.slice(-4)) + 1) % 10000).padStart(4, "0"));
  await click(p, "Log in");
  check("wrong PIN is refused", await has(p, "couldn't find a booking for that number and PIN"));
  await setInput(p, 'input[aria-label="PIN"]', "");
  await p.type('input[aria-label="PIN"]', local10.slice(-4));
  await click(p, "Log in");
  check("phone + last 4 digits logs in", await has(p, "Hi, Asha"));
  check("home shows both phone bookings", await has(p, "Orthopaedics") && await has(p, "Gynaecology"));
  await p.screenshot({ path: `${SHOTS}/portal-1-home.png`, fullPage: true });

  await p.goto(`${APP}/patient/appointments`, { waitUntil: "domcontentloaded" });
  check("Appointments tab lists the real bookings with references", await has(p, "Booking reference") && await has(p, "Gynaecology") && await has(p, "Orthopaedics"));
  await p.goto(`${APP}/patient/home`, { waitUntil: "domcontentloaded" });
  check("session survives a reload", await has(p, "Hi, Asha"));

  // Hand-off to ARRIVA
  await click(p, "I'm at the hospital");
  check("ARRIVA opens straight on 'which booking' (no digits needed)", await has(p, "Which one are you here for now?"));
  await p.screenshot({ path: `${SHOTS}/portal-2-arriva.png` });
  await waitChoice(p, "Gynaecology");
  await choose(p, "Gynaecology");
  await waitChoice(p, "A");
  await choose(p, "A");
  const checkedIn = await has(p, "You're checked in", 20000);
  check("checked in for Gynaecology", checkedIn && await has(p, "Gynaecology"), checkedIn ? "" : (await p.evaluate(() => document.body.innerText)).replace(/\s+/g, " ").slice(0, 300));
  await click(p, "Back to my CLINOVA");
  check("patient app shows the live visit", await has(p, "You're checked in for Gynaecology") && await has(p, "Continue my visit (Gynaecology)"));
  // Already checked in: a new visit must still have ARRIVA list every booking.
  await click(p, "Check in for another booking");
  check("already checked in: ARRIVA still asks which booking, listing both", await has(p, "Which one are you here for now?") && await has(p, "Orthopaedics") && await has(p, "Gynaecology"));
  await waitChoice(p, "Orthopaedics");
  await choose(p, "Orthopaedics");
  await waitChoice(p, "A");
  await choose(p, "A");
  check("re-checked in for Orthopaedics", await has(p, "You're checked in") && await has(p, "Orthopaedics"));
  check("visit screen lists the other booking + 'ask ARRIVA again'", await has(p, "Your other booking on this number") && await has(p, "Ask ARRIVA again"));
  await click(p, "Ask ARRIVA again");
  check("'Ask ARRIVA again' brings back the booking question", await has(p, "Which one are you here for now?"));
  await click(p, "Back to my CLINOVA");
  if (!(await has(p, "Hi, Asha", 5000))) await p.goto(`${APP}/patient/home`, { waitUntil: "domcontentloaded" });
  await click(p, "Continue my visit");
  check("'Continue my visit' resumes without asking again", await has(p, "You're checked in"));
  await click(p, "Back to my CLINOVA");
  await has(p, "Hi, Asha", 10000);
  await p.goto(`${APP}/patient/journey`, { waitUntil: "domcontentloaded" });
  check("Journey tab: ARRIVA is with the patient", await has(p, "with you now"));
  await p.screenshot({ path: `${SHOTS}/portal-3-journey.png`, fullPage: true });

  // Log out
  await click(p, "Log out");
  check("log out returns to the login", await has(p, "Phone number you booked with"));
  await p.goto(`${APP}/patient/home`, { waitUntil: "domcontentloaded" });
  check("patient pages need a login again", await has(p, "Phone number you booked with"));
  check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
} finally {
  await browser.close();
}

// ---- lockout after repeated wrong PINs (unknown number, so no real patient is locked) ----
const stranger = `+9170${String(run).slice(-8)}`;
let last = 0;
for (let i = 0; i < 6; i++) last = (await fetch(`${API}/api/patient/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ phone: stranger, pin: "0000" }) })).status;
check("5 wrong PINs lock the number", last === 429, String(last));

console.log(`\n${failures === 0 ? "All patient-app checks passed." : `${failures} check(s) failed.`}`);
process.exit(failures === 0 ? 0 : 1);
