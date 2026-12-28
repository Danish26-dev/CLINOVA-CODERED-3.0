// Browser test of the CLINOVA AirGent PWA in SIMULATION mode (no AR in a
// headless browser): operator deploys five agents on a path, a patient with
// two bookings from the same number checks in with the last 4 digits, picks
// a booking, walks the path, and meets every agent. Then CLINOVA Command.
//
//   APP_URL=http://localhost:5173 API_URL=http://localhost:8080 VAPI_WEBHOOK_BEARER_TOKEN=... node tests/e2e-airgent-app.mjs
import puppeteer from "puppeteer";
import { mkdirSync, writeFileSync } from "node:fs";

const APP = process.env.APP_URL;
const API = process.env.API_URL || APP;
const VAPI = process.env.VAPI_WEBHOOK_BEARER_TOKEN;
const SHOTS = process.env.SHOTS_DIR || new URL("./shots/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
mkdirSync(SHOTS, { recursive: true });
let failures = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} - ${name}${extra ? ` (${extra})` : ""}`);
  if (!ok) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const has = (page, t, timeout = 30000) => page.waitForFunction((s) => document.body.innerText.toLowerCase().includes(s.toLowerCase()), { timeout, polling: 200 }, t).then(() => true, () => false);
const click = (page, label) => page.evaluate((l) => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent.toLowerCase().includes(l.toLowerCase()) && !x.disabled); b?.click(); return !!b; }, label);

// ---- two bookings from one number (Reception tools, as a real call would) ----
const run = Date.now();
const number = `+9178${String(run).slice(-8)}`;
const last4 = number.slice(-4);
const caller = { id: `e2e-app-${run}`, customer: { number } };
const vapi = (message) => fetch(`${API}/api/vapi/webhook`, { method: "POST", headers: { "content-type": "application/json", Authorization: `Bearer ${VAPI}` }, body: JSON.stringify({ message }) }).then((r) => r.json());
const tool = async (name, args) => (await vapi({ type: "tool-calls", call: caller, toolCallList: [{ id: `t-${name}-${Math.random().toString(36).slice(2)}`, type: "function", function: { name, arguments: args } }] })).results?.[0];
const d = new Date();
d.setUTCDate(d.getUTCDate() + 2);
while (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
const date = d.toISOString().slice(0, 10);
await vapi({ type: "status-update", status: "in-progress", call: caller });
const usedSlots = [];
for (const dept of ["Orthopaedics", "Cardiology"]) {
  const av = await tool("check_appointment_availability", { department: dept, preferredDate: date });
  const slot = [...(av?.result ?? "").matchAll(/\b\d{2}:\d{2}\b/g)].map((m) => m[0]).find((t) => !usedSlots.includes(t));
  usedSlots.push(slot); // one caller can't hold two bookings at the same time
  const b = await tool("book_appointment", { department: dept, date, time: slot, patientName: "Asha Rao" });
  check(`booked ${dept} by phone`, /Booking reference/.test(b?.result ?? ""), b?.result ?? b?.error);
}
await vapi({ type: "end-of-call-report", endedReason: "customer-ended-call", durationSeconds: 30, call: caller });

const browser = await puppeteer.launch({ headless: "new" });
const errors = [];
try {
  // ---- staff creates the deployment link ----
  const created = await (await fetch(`${API}/api/airgent-deployments`, { method: "POST" })).json();
  check("staff creates a deployment link", created.path?.startsWith("/app/deploy/"), created.path);

  // ---- operator PWA ----
  const op = await browser.newPage();
  op.on("pageerror", (e) => errors.push(`operator: ${e.message}`));
  await op.setViewport({ width: 390, height: 844, isMobile: true });
  await op.goto(`${APP}/app/`, { waitUntil: "domcontentloaded", timeout: 60000 });
  check("PWA home shows patient + staff options", await has(op, "I'm visiting the hospital") && await has(op, "Hospital staff"));
  check("PWA manifest is the CLINOVA app manifest", await op.evaluate(() => document.querySelector('link[rel="manifest"]')?.getAttribute("href")) === "/clinova-app.webmanifest");
  await op.type('input[placeholder="Paste deployment link"]', `${APP}${created.path}`);
  await click(op, "Open");
  check("pasted link opens the deployment", await has(op, "Set up this path", 40000));
  await op.goto(`${op.url()}?simulate=1`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await has(op, "Set up this path");
  await op.select("select", "Orthopaedics");
  const photo = `${SHOTS}/arriva-spot.jpg`;
  writeFileSync(photo, await op.screenshot({ type: "jpeg", quality: 70 }));
  const inputs = await op.$$('input[type="file"]');
  await inputs[0].uploadFile(photo); // ARRIVA
  check("ARRIVA photo uploaded", await has(op, "Retake"));
  await inputs[2].uploadFile(photo); // CONSULTA
  await sleep(1500);
  await op.screenshot({ path: `${SHOTS}/app-1-operator-setup.png`, fullPage: true });
  await click(op, "Open camera");
  check("camera view opens with Start", await has(op, "Press Start"));
  await click(op, "Start");
  check("drawing starts and ARRIVA is placed at the start", await has(op, "Drawing") && await has(op, "1/5 agents"));
  for (const [agent, wait] of [["NAVIX", 600], ["CONSULTA", 600], ["SERVIX", 400], ["CONTINUA", 400]]) {
    await sleep(wait);
    if (agent === "SERVIX") {
      await click(op, "Pause");
      check("pause stops drawing", await has(op, "Paused"));
      await click(op, "Resume");
    }
    await click(op, `Place ${agent}`);
  }
  check("all five agents placed while drawing", await has(op, "5/5 agents"));
  await op.screenshot({ path: `${SHOTS}/app-2-operator-drawing.png` });
  await sleep(500);
  await click(op, "Stop");
  check("review shows the path", await has(op, "Review the path"));
  await click(op, "Deploy AirGents");
  check("AirGents deployed", await has(op, "AirGents deployed"));

  // ---- patient PWA ----
  const hospitalId = (await (await fetch(`${API}/api/config/public`)).json()).hospitalId;
  const pt = await browser.newPage();
  pt.on("pageerror", (e) => errors.push(`patient: ${e.message}`));
  await pt.setViewport({ width: 390, height: 844, isMobile: true });
  await pt.goto(`${APP}/app/visit/${hospitalId}?simulate=1`, { waitUntil: "domcontentloaded", timeout: 60000 });
  check("ARRIVA greets the patient", await has(pt, "I'm ARRIVA"));
  await pt.type('input[inputmode="numeric"]', "0000");
  await click(pt, "Find my booking");
  check("unknown digits find no booking", await has(pt, "couldn't find a booking"));
  await pt.evaluate(() => { const i = document.querySelector('input[inputmode="numeric"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, ""); i.dispatchEvent(new Event("input", { bubbles: true })); });
  await pt.type('input[inputmode="numeric"]', last4);
  await click(pt, "Find my booking");
  check("two bookings on one number: ARRIVA asks which", await has(pt, "Which booking are you here for?") && await has(pt, "Orthopaedics") && await has(pt, "Cardiology"));
  await pt.screenshot({ path: `${SHOTS}/app-3-patient-pick.png` });
  await pt.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Orthopaedics"))?.click());
  check("checked in for the chosen booking", await has(pt, "You're checked in") && await has(pt, "Orthopaedics"));
  check("ARRIVA's photo shown to align the start", await pt.evaluate(() => !!document.querySelector('img[alt="ARRIVA\'s spot"]')));
  await click(pt, "Open camera");
  for (const a of ["NAVIX", "CONSULTA", "SERVIX", "CONTINUA"]) check(`${a} greets the patient inside its 200-inch radius`, await has(pt, `I'm ${a}`, 20000));
  await pt.screenshot({ path: `${SHOTS}/app-4-patient-walk.png` });

  // ---- CLINOVA Command ----
  const cmd = await browser.newPage();
  await cmd.setViewport({ width: 1280, height: 900 });
  await cmd.goto(`${APP}/login`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await has(cmd, "Hospital / Healthcare Provider");
  await click(cmd, "Hospital / Healthcare Provider");
  await sleep(300);
  await cmd.type('input[type="email"]', "demo.admin@sanjeevani.example.org");
  await click(cmd, "Continue");
  await sleep(800);
  await cmd.goto(`${APP}/hospital/command/journeys`, { waitUntil: "domcontentloaded", timeout: 60000 });
  check("Command shows the patient on site", await has(cmd, "Asha Rao"));
  check("Command shows the last AirGent met", await has(cmd, "CONTINUA"));
  await cmd.screenshot({ path: `${SHOTS}/app-5-command-journeys.png` });
  await cmd.goto(`${APP}/hospital/command/deploy-airgents`, { waitUntil: "domcontentloaded", timeout: 60000 });
  check("Deploy AirGents page lists the deployed path", await has(cmd, "To Orthopaedics"));
  await cmd.screenshot({ path: `${SHOTS}/app-6-command-deploy.png` });
  check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
} finally {
  await browser.close();
}
console.log(`\n${failures === 0 ? "All AirGent app checks passed." : `${failures} check(s) failed.`}`);
process.exit(failures === 0 ? 0 : 1);
