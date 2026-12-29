// The judges' demo, end to end (compass mode, fake camera, simulated compass):
//  1. Two phone bookings from one number: Orthopaedics and "gynac" (alias).
//  2. Operator draws the Orthopaedics path live; Command adds a demo path
//     to Gynaecology (turns left).
//  3. Patient: last 4 digits → ARRIVA asks which booking → verifies the
//     initial → Path to Orthopaedics → walks; every AirGent talks and the
//     patient answers (CONSULTA verifies the time) → CONTINUA offers the
//     Gynaecology path → patient switches and walks it with the joystick.
//  4. Command shows the answers.
//
//   APP_URL=... API_URL=... VAPI_WEBHOOK_BEARER_TOKEN=... node tests/e2e-demo-journey.mjs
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
const choose = (page, label) => page.evaluate((l) => { const b = [...document.querySelectorAll("[data-choice]")].find((x) => x.dataset.choice.startsWith(l) && !x.disabled); b?.click(); return !!b; }, label);
const waitChoice = (page, label) => page.waitForFunction((l) => [...document.querySelectorAll("[data-choice]")].some((x) => x.dataset.choice.startsWith(l) && !x.disabled), { timeout: 20000, polling: 150 }, label).then(() => true, () => false);
const quietVoice = (page) => page.evaluateOnNewDocument(() => {
  if (window.speechSynthesis) {
    window.speechSynthesis.speak = (u) => { (window.__spoken ??= []).push(u.text); setTimeout(() => u.onend?.(new Event("end")), 30); };
    window.speechSynthesis.cancel = () => undefined;
  }
  for (const k of ["SpeechRecognition", "webkitSpeechRecognition"]) Object.defineProperty(window, k, { value: undefined, configurable: true });
});
const face = (page, heading) => page.evaluate((h) => {
  for (let i = 0; i < 15; i++) window.dispatchEvent(Object.assign(new Event("deviceorientationabsolute"), { alpha: (360 - h) % 360, beta: 90, gamma: 0, absolute: true }));
}, heading);

// On-screen compass: tap the ±90° buttons until the dial shows `deg`.
const turnTo = async (page, deg) => {
  for (let i = 0; i < 10; i++) {
    const cur = await page.evaluate(() => { const m = document.body.innerText.match(/(\d+)° · on-screen/); return m ? Number(m[1]) : null; });
    if (cur === deg) return true;
    if (cur === null) { await sleep(250); continue; }
    const diff = ((deg - cur + 540) % 360) - 180;
    await page.click(`[aria-label="${diff > 0 ? "Turn right 90°" : "Turn left 90°"}"]`).catch(() => undefined);
    await sleep(150);
  }
  return false;
};

// ---- 1. two bookings by phone ----
const run = Date.now();
const number = `+9177${String(run).slice(-8)}`;
const caller = { id: `e2e-app-demo-${run}`, customer: { number } };
const vapi = (message) => fetch(`${API}/api/vapi/webhook`, { method: "POST", headers: { "content-type": "application/json", Authorization: `Bearer ${VAPI}` }, body: JSON.stringify({ message }) }).then((r) => r.json());
const tool = async (name, args) => (await vapi({ type: "tool-calls", call: caller, toolCallList: [{ id: `t-${Math.random().toString(36).slice(2)}`, type: "function", function: { name, arguments: args } }] })).results?.[0];
const d = new Date();
d.setUTCDate(d.getUTCDate() + 2);
while (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
const date = d.toISOString().slice(0, 10);
await vapi({ type: "status-update", status: "in-progress", call: caller });
const times = {};
for (const [said, dept] of [["Orthopaedics", "Orthopaedics"], ["gynac", "Gynaecology"]]) {
  const av = await tool("check_appointment_availability", { department: said, preferredDate: date });
  const slot = [...(av?.result ?? "").matchAll(/\b\d{2}:\d{2}\b/g)].map((m) => m[0]).find((t) => !Object.values(times).includes(t));
  const b = await tool("book_appointment", { department: said, date, time: slot, patientName: "Asha Rao" });
  times[dept] = slot;
  check(`booked ${dept} by phone (said "${said}")`, /Booking reference/.test(b?.result ?? "") && (b?.result ?? "").includes(dept), b?.result ?? b?.error);
}
await vapi({ type: "end-of-call-report", endedReason: "customer-ended-call", durationSeconds: 40, call: caller });

const browser = await puppeteer.launch({ headless: "new", args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
const errors = [];
try {
  // ---- 2a. operator draws the Orthopaedics path ----
  const created = await (await fetch(`${API}/api/airgent-deployments`, { method: "POST" })).json();
  const op = await browser.newPage();
  op.on("pageerror", (e) => errors.push(`operator: ${e.message}`));
  await op.setViewport({ width: 390, height: 844, isMobile: true });
  await op.goto(`${APP}${created.path}`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await has(op, "Set up this path");
  await op.select("select", "Orthopaedics");
  await (await op.$$('input[type="file"]'))[0].uploadFile(await (async () => { const p = `${SHOTS}/demo-arriva.jpg`; await op.screenshot({ path: p, type: "jpeg", quality: 60 }); return p; })());
  await has(op, "Retake");
  await click(op, "Open camera");
  await op.waitForFunction(() => { const v = document.querySelector("video"); return !!v && v.readyState >= 2; }, { timeout: 20000 }).catch(() => undefined);
  await face(op, 0);
  await click(op, "Start");
  await has(op, "1/5 agents");
  const opSteps = async (n) => { for (let i = 0; i < n; i++) { await click(op, "+1 step"); await sleep(50); } };
  await face(op, 0); await opSteps(12); await click(op, "Place NAVIX");
  check("operator turns with the on-screen compass", await turnTo(op, 90));
  await opSteps(12); await click(op, "Place CONSULTA");
  await opSteps(12); await click(op, "Place SERVIX");
  await opSteps(12); await click(op, "Place CONTINUA");
  await sleep(500);
  await click(op, "Stop");
  await has(op, "Review the path");
  await click(op, "Deploy AirGents");
  check("operator deployed the Orthopaedics path (compass mode)", await has(op, "AirGents deployed"));

  // ---- 2b. Command: demo path to Gynaecology ----
  const demo = await fetch(`${API}/api/airgent-deployments/demo-path`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ destinationName: "Gynaecology", turn: "left" }) });
  const demoBody = await demo.json();
  check("demo path to Gynaecology created", demo.status === 201 && demoBody.deployment?.destinationName === "Gynaecology" && demoBody.deployment?.demo === true, `${demo.status} ${demoBody.deployment?.pointCount ?? demoBody.message}`);

  // ---- 3. patient ----
  const hospitalId = (await (await fetch(`${API}/api/config/public`)).json()).hospitalId;
  const pt = await browser.newPage();
  await quietVoice(pt);
  pt.on("pageerror", (e) => errors.push(`patient: ${e.message}`));
  await pt.setViewport({ width: 390, height: 844, isMobile: true });
  await pt.goto(`${APP}/app/visit/${hospitalId}`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await has(pt, "I'm ARRIVA");
  await pt.type('input[inputmode="numeric"]', number.slice(-4));
  await click(pt, "Find my booking");
  check("ARRIVA lists both bookings and asks which", await has(pt, "Which one are you here for now?") && await has(pt, "Orthopaedics") && await has(pt, "Gynaecology"));
  await pt.screenshot({ path: `${SHOTS}/demo-1-arriva-which.png` });
  await waitChoice(pt, "Orthopaedics");
  await choose(pt, "Orthopaedics");
  check("ARRIVA verifies the patient's initial", await waitChoice(pt, "A"));
  await choose(pt, "A");
  check("checked in; Path to Orthopaedics", await has(pt, "You're checked in") && await has(pt, "Path to Orthopaedics"));
  check("Gynaecology booking offered as the other path", await has(pt, "Your other booking on this number"));

  await pt.evaluate(() => {
    window.__seen = new Set();
    window.__said = [];
    const scan = () => {
      for (const m of document.body.innerText.matchAll(/I'm (ARRIVA|NAVIX|CONSULTA|SERVIX|CONTINUA)/g)) window.__seen.add(m[1]);
      const t = document.querySelector("p.rounded-2xl")?.textContent;
      if (t && window.__said.at(-1) !== t) window.__said.push(t);
    };
    new MutationObserver(scan).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  // Answer whatever the AirGent asks: the right time for CONSULTA, otherwise the first choice
  // (or the "show path" choice when `switchPath`).
  let stableChecked = false;
  const choiceLabels = () => pt.evaluate(() => [...document.querySelectorAll("[data-choice]")].map((b) => b.dataset.choice).join("|"));
  const answerAll = async (time, switchPath = false) => {
    // CONSULTA's time options must not reshuffle while the question is showing.
    if (!stableChecked && (await pt.evaluate(() => document.body.innerText.includes("what time is your appointment")))) {
      stableChecked = true;
      const before = await choiceLabels();
      await sleep(2000);
      const after = await choiceLabels();
      check("CONSULTA's time options stay put while asking", before === after && before.split("|").length === 3, `${before} / ${after}`);
    }
    for (let i = 0; i < 30; i++) {
      const picked = await pt.evaluate((t, sw) => {
        const bs = [...document.querySelectorAll("[data-choice]")].filter((b) => !b.disabled);
        if (!bs.length) return document.querySelector("[data-choice]") ? "busy" : null;
        const b = bs.find((x) => x.dataset.choice === t) ?? (sw ? bs.find((x) => x.dataset.choice.startsWith("Yes, show")) : null) ?? bs.find((x) => !x.dataset.choice.startsWith("Yes, show")) ?? bs[0];
        b.click();
        return b.dataset.choice;
      }, time, switchPath);
      if (picked === null) return;
      await sleep(picked === "busy" ? 250 : 400);
    }
  };
  const walk = async (heading, steps, time, switchPath) => {
    await answerAll(time, switchPath);
    await turnTo(pt, heading);
    for (let i = 0; i < steps; i++) {
      await answerAll(time, switchPath);
      await click(pt, "+1 step");
      await sleep(60);
    }
    await sleep(500);
    await answerAll(time, switchPath);
  };

  await click(pt, "Open camera");
  await pt.waitForFunction(() => { const v = document.querySelector("video"); return !!v && v.readyState >= 2; }, { timeout: 20000 }).catch(() => undefined);
  await face(pt, 0);
  check("ARRIVA talks first at the start", await has(pt, "Shall we start?", 10000));
  const spoken = await pt.evaluate(() => window.__spoken ?? []);
  check("agent names are spoken as words, not letters", spoken.some((t) => t.includes("I'm Arreeva")) && !spoken.some((t) => /\b(ARRIVA|NAVIX|CONSULTA|SERVIX|CONTINUA)\b/.test(t)), spoken.slice(-1)[0]?.slice(0, 80));
  check("on-screen compass starts along the path", await pt.evaluate(() => /\d+° · on-screen/.test(document.body.innerText)));
  await pt.screenshot({ path: `${SHOTS}/demo-2-arriva-talking.png` });
  await answerAll(times.Orthopaedics);
  await walk(0, 12, times.Orthopaedics);
  check("NAVIX gives directions (turn right)", await pt.evaluate(() => window.__said.some((s) => s.includes("I'm NAVIX") && s.includes("right"))));
  await walk(90, 12, times.Orthopaedics);
  check("CONSULTA verifies the appointment time", await pt.evaluate(() => window.__said.some((s) => s.includes("what time is your appointment"))) && await pt.evaluate(() => window.__said.some((s) => s.includes("verified"))));
  await walk(90, 24, times.Orthopaedics, true);
  const seen1 = await pt.evaluate(() => [...window.__seen]);
  check("all five AirGents talked on the Orthopaedics path", ["ARRIVA", "NAVIX", "CONSULTA", "SERVIX", "CONTINUA"].every((a) => seen1.includes(a)), seen1.join(","));
  check("CONTINUA switched the patient to the Gynaecology path", await has(pt, "Path to Gynaecology", 15000));
  await pt.screenshot({ path: `${SHOTS}/demo-3-switched.png` });

  // Gynaecology demo path with the joystick: 8 m north, then west.
  await pt.evaluate(() => { window.__seen.clear(); window.__said = []; });
  await click(pt, "Open camera");
  await pt.waitForFunction(() => { const v = document.querySelector("video"); return !!v && v.readyState >= 2; }, { timeout: 20000 }).catch(() => undefined);
  await face(pt, 0);
  check("ARRIVA talks first on the Gynaecology path", await has(pt, "lit your path to Gynaecology", 15000));
  await answerAll(times.Gynaecology);
  const joystick = async (heading, seconds) => {
    await answerAll(times.Gynaecology);
    await turnTo(pt, heading);
    const box = await (await pt.$('[aria-label="Move joystick"]')).boundingBox();
    await pt.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await pt.mouse.down();
    await pt.mouse.move(box.x + box.width / 2, box.y + 4, { steps: 4 });
    const end = Date.now() + seconds * 1000;
    while (Date.now() < end) {
      await sleep(400);
      await pt.mouse.up();
      await answerAll(times.Gynaecology);
      const b = await (await pt.$('[aria-label="Move joystick"]')).boundingBox();
      await pt.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await pt.mouse.down();
      await pt.mouse.move(b.x + b.width / 2, b.y + 4, { steps: 2 });
    }
    await pt.mouse.up();
    await answerAll(times.Gynaecology);
  };
  await joystick(0, 9);
  await pt.screenshot({ path: `${SHOTS}/demo-4-gynae-navix.png` });
  check("NAVIX says turn left on the Gynaecology path", await pt.evaluate(() => window.__said.some((s) => s.includes("I'm NAVIX") && s.includes("left"))));
  await joystick(270, 34);
  await sleep(800);
  await answerAll(times.Gynaecology);
  const seen2 = await pt.evaluate(() => [...window.__seen]);
  check("NAVIX to CONTINUA talked on the Gynaecology path (joystick)", ["NAVIX", "CONSULTA", "SERVIX", "CONTINUA"].every((a) => seen2.includes(a)), seen2.join(","));

  // ---- 4. Command ----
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
  check("Command shows the patient now on Gynaecology", await has(cmd, "Asha Rao") && await has(cmd, "Gynaecology"));
  await cmd.screenshot({ path: `${SHOTS}/demo-5-command.png` });
  await cmd.goto(`${APP}/hospital/command/deploy-airgents`, { waitUntil: "domcontentloaded", timeout: 60000 });
  check("Deploy page lists both paths, the demo one marked", await has(cmd, "To Orthopaedics") && await has(cmd, "To Gynaecology") && await has(cmd, "DEMO"));
  check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
} finally {
  await browser.close();
}
console.log(`\n${failures === 0 ? "All demo-journey checks passed." : `${failures} check(s) failed.`}`);
process.exit(failures === 0 ? 0 : 1);
