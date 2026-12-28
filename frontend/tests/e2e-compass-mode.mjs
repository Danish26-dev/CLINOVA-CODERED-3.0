// Browser test of COMPASS mode (phones without ARCore): fake camera, fake
// compass and simulated steps. Operator draws a path heading north then
// east and places all five agents; a patient with one booking walks it.
//
//   APP_URL=... API_URL=... VAPI_WEBHOOK_BEARER_TOKEN=... node tests/e2e-compass-mode.mjs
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
const click = (page, label) => page.evaluate((l) => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent.toLowerCase().includes(l.toLowerCase()) && !x.disabled); b?.click(); return !!b; }, label);
// Phone held upright (beta 90) facing `heading` degrees: alpha = 360 - heading.
const face = (page, heading) => page.evaluate((h) => {
  const e = new Event("deviceorientationabsolute");
  Object.assign(e, { alpha: (360 - h) % 360, beta: 90, gamma: 0, absolute: true });
  window.dispatchEvent(e);
}, heading);
const steps = async (page, n) => { for (let i = 0; i < n; i++) { await click(page, "+1 step"); await sleep(60); } };

// ---- a booking by phone ----
const run = Date.now();
const number = `+9179${String(run).slice(-8)}`;
const caller = { id: `e2e-app-compass-${run}`, customer: { number } };
const vapi = (message) => fetch(`${API}/api/vapi/webhook`, { method: "POST", headers: { "content-type": "application/json", Authorization: `Bearer ${VAPI}` }, body: JSON.stringify({ message }) }).then((r) => r.json());
const tool = async (name, args) => (await vapi({ type: "tool-calls", call: caller, toolCallList: [{ id: `t-${Math.random().toString(36).slice(2)}`, type: "function", function: { name, arguments: args } }] })).results?.[0];
const d = new Date();
d.setUTCDate(d.getUTCDate() + 2);
while (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
const date = d.toISOString().slice(0, 10);
await vapi({ type: "status-update", status: "in-progress", call: caller });
const av = await tool("check_appointment_availability", { department: "Paediatrics", preferredDate: date });
const slot = (av?.result ?? "").match(/\b\d{2}:\d{2}\b/)?.[0];
const b = await tool("book_appointment", { department: "Paediatrics", date, time: slot, patientName: "Asha Rao" });
check("booked Paediatrics by phone", /Booking reference/.test(b?.result ?? ""), b?.result ?? b?.error);
await vapi({ type: "end-of-call-report", endedReason: "customer-ended-call", durationSeconds: 20, call: caller });

const browser = await puppeteer.launch({ headless: "new", args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
const errors = [];
try {
  const created = await (await fetch(`${API}/api/airgent-deployments`, { method: "POST" })).json();
  const op = await browser.newPage();
  op.on("pageerror", (e) => errors.push(`operator: ${e.message}`));
  await op.setViewport({ width: 390, height: 844, isMobile: true });
  await op.goto(`${APP}${created.path}`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await has(op, "Set up this path");
  check("compass mode is offered and chosen on a phone without AR", await has(op, "Compass mode") && await op.evaluate(() => [...document.querySelectorAll("button")].find((x) => x.textContent.includes("Compass mode"))?.className.includes("bg-pure-white text-midnight-navy")));
  await op.select("select", "Paediatrics");
  const photo = `${SHOTS}/compass-arriva.jpg`;
  await op.screenshot({ path: photo, type: "jpeg", quality: 60 });
  await (await op.$$('input[type="file"]'))[0].uploadFile(photo);
  await has(op, "Retake");
  await click(op, "Open camera");
  check("camera view opens", await has(op, "hold the phone upright"));
  check("live camera stream attached", await op.waitForFunction(() => { const v = document.querySelector("video"); return !!v && !!v.srcObject && v.readyState >= 2; }, { timeout: 20000, polling: 200 }).then(() => true, () => false));
  await face(op, 0);
  check("compass heading is read", await op.waitForFunction(() => { window.dispatchEvent(Object.assign(new Event("deviceorientationabsolute"), { alpha: 0, beta: 90, gamma: 0, absolute: true })); return document.body.innerText.includes("compass absolute 0°"); }, { timeout: 15000, polling: 300 }).then(() => true, () => false));
  await click(op, "Start");
  check("drawing started, ARRIVA placed", await has(op, "1/5 agents"));
  await face(op, 0); await steps(op, 4); await click(op, "Place NAVIX");
  await steps(op, 3); await face(op, 90); await sleep(200); await face(op, 90); await sleep(200);
  for (let i = 0; i < 12; i++) await face(op, 90);
  await steps(op, 4); await click(op, "Place CONSULTA");
  await click(op, "Pause"); check("pause works", await has(op, "Paused")); await click(op, "Resume");
  await steps(op, 4); await click(op, "Place SERVIX");
  await steps(op, 4); await click(op, "Place CONTINUA");
  await sleep(500);
  check("five agents placed, path measured from steps", await has(op, "5/5 agents") && await op.evaluate(() => parseFloat(document.body.innerText.match(/([\d.]+) m · 5\/5/)?.[1] ?? "0") > 8));
  // Phone laid flat (beta 0): this used to produce NaN positions.
  await op.evaluate(() => window.dispatchEvent(Object.assign(new Event("deviceorientationabsolute"), { alpha: 270, beta: 0, gamma: 0, absolute: true })));
  await steps(op, 2);
  // Joystick: hold forward for ~1.5 s.
  const before = await op.evaluate(() => parseFloat(document.body.innerText.match(/([\d.]+) m · 5\/5/)?.[1] ?? "NaN"));
  const joy = await op.$('[aria-label="Move joystick"]');
  const box = await joy.boundingBox();
  await op.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await op.mouse.down();
  await op.mouse.move(box.x + box.width / 2, box.y + 4, { steps: 5 });
  await sleep(1500);
  await op.mouse.up();
  await sleep(500);
  const after = await op.evaluate(() => parseFloat(document.body.innerText.match(/([\d.]+) m · 5\/5/)?.[1] ?? "NaN"));
  check("no NaN after the phone is laid flat", Number.isFinite(after) && !(await op.evaluate(() => document.body.innerText.includes("NaN"))), `${before} -> ${after}`);
  check("joystick moves the position", after - before > 0.8, `${before} -> ${after}`);
  await op.screenshot({ path: `${SHOTS}/compass-1-operator-camera.png` });
  await click(op, "Stop");
  check("Stop opens Review (does not exit)", await has(op, "Review the path"));
  await op.reload({ waitUntil: "domcontentloaded" });
  check("Review survives a reload (draft saved)", await has(op, "Review the path"));
  await click(op, "Deploy AirGents");
  check("deployed", await has(op, "AirGents deployed"));

  // ---- patient ----
  const hospitalId = (await (await fetch(`${API}/api/config/public`)).json()).hospitalId;
  const pt = await browser.newPage();
  pt.on("pageerror", (e) => errors.push(`patient: ${e.message}`));
  await pt.setViewport({ width: 390, height: 844, isMobile: true });
  await pt.goto(`${APP}/app/visit/${hospitalId}`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await has(pt, "I'm ARRIVA");
  await pt.type('input[inputmode="numeric"]', number.slice(-4));
  await click(pt, "Find my booking");
  await has(pt, "Paediatrics");
  await pt.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Paediatrics"))?.click());
  check("patient checked in", await has(pt, "You're checked in"));
  await click(pt, "Open camera");
  await sleep(1500);
  await face(pt, 0);
  await sleep(300);
  // Agents are ~2.8 m apart and each has a 5.08 m radius, so several can greet
  // at once: record every greeting that appears.
  await pt.evaluate(() => {
    window.__seen = new Set();
    const scan = () => { for (const m of document.body.innerText.matchAll(/I'm (NAVIX|CONSULTA|SERVIX|CONTINUA)/g)) window.__seen.add(m[1]); };
    new MutationObserver(scan).observe(document.body, { subtree: true, childList: true, characterData: true });
    scan();
  });
  for (let i = 0; i < 12; i++) await face(pt, 0);
  await steps(pt, 7); // north
  for (let i = 0; i < 12; i++) await face(pt, 90);
  await steps(pt, 12); // east
  await sleep(800);
  const seen = await pt.evaluate(() => [...window.__seen]);
  for (const a of ["NAVIX", "CONSULTA", "SERVIX", "CONTINUA"]) check(`${a} notifies the patient within 200 inches`, seen.includes(a), seen.join(","));
  await pt.screenshot({ path: `${SHOTS}/compass-2-patient-camera.png` });
  check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
} finally {
  await browser.close();
}
console.log(`\n${failures === 0 ? "All compass-mode checks passed." : `${failures} check(s) failed.`}`);
process.exit(failures === 0 ? 0 : 1);
