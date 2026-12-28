// Browser check of the integrated app against a deployed CLINOVA + spatial
// service. Not part of the spatial-owned e2e-spatial.mjs (local only).
//
// Covers: sidebar -> Spatial Studio (no typed URL), connect with a Studio
// key, mapping link generation (revoked afterwards), validation, submit,
// approve, publish, route simulation (wheelchair), the live spatial
// activity feed in CLINOVA Command, and the patient navigation page.
//
//   APP_URL=https://... SPATIAL_ADMIN_KEY=... VAPI_WEBHOOK_BEARER_TOKEN=... QR_ANCHORS_FILE=... \
//     node tests/e2e-navix-production.mjs
import puppeteer from "puppeteer";
import { readFileSync, mkdirSync } from "node:fs";

const APP = process.env.APP_URL;
const ADMIN = process.env.SPATIAL_ADMIN_KEY;
const VAPI = process.env.VAPI_WEBHOOK_BEARER_TOKEN;
const QR = JSON.parse(readFileSync(process.env.QR_ANCHORS_FILE, "utf8")).anchors;
const SHOTS = process.env.SHOTS_DIR || new URL("./shots/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
mkdirSync(SHOTS, { recursive: true });
let failures = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} - ${name}${extra ? ` (${extra})` : ""}`);
  if (!ok) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (page) => page.evaluate(() => document.body.innerText);
const waitText = (page, t, timeout = 15000) => page.waitForFunction((s) => document.body.innerText.toLowerCase().includes(s.toLowerCase()), { timeout, polling: 250 }, t).then(() => true, () => false);
async function click(page, label, sel = "button", exact = false) {
  return page.evaluate((label, sel, exact) => {
    // Case-insensitive: several labels are lower-case in markup and capitalised by CSS.
    const norm = (s) => s.trim().toLowerCase();
    const el = [...document.querySelectorAll(sel)].find((e) => (exact ? norm(e.textContent) === norm(label) : norm(e.textContent).includes(norm(label))) && !e.disabled);
    if (el) el.click();
    return !!el;
  }, label, sel, exact);
}
async function typeInto(page, placeholderOrLabel, value) {
  return page.evaluate((key, value) => {
    const byPh = [...document.querySelectorAll("input")].find((i) => i.placeholder === key);
    const byLabel = [...document.querySelectorAll("label")].find((l) => l.textContent.includes(key))?.querySelector("input");
    const input = byPh || byLabel;
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  }, placeholderOrLabel, value);
}
async function selectOption(page, label, optionText) {
  return page.evaluate((label, optionText) => {
    const sel = [...document.querySelectorAll("label")].find((l) => l.textContent.includes(label))?.querySelector("select");
    const opt = sel && [...sel.options].find((o) => o.textContent.includes(optionText));
    if (!opt) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
    setter.call(sel, opt.value);
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }, label, optionText);
}

const browser = await puppeteer.launch({ headless: "new", defaultViewport: { width: 1440, height: 1000 } });
const errors = [];
try {
  const page = await browser.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept());

  // ---- login ----
  await page.goto(`${APP}/login`, { waitUntil: "networkidle2" });
  await click(page, "Hospital / Healthcare Provider");
  await sleep(400);
  await page.type('input[type="email"]', "demo.admin@sanjeevani.example.org");
  await click(page, "Continue");
  await sleep(1000);
  await page.goto(`${APP}/hospital/command`, { waitUntil: "networkidle2" });

  // ---- sidebar -> Spatial Studio ----
  const href = await page.evaluate(() => [...document.querySelectorAll("nav a")].find((a) => a.textContent.trim() === "Spatial Studio")?.getAttribute("href"));
  check("sidebar has Spatial Studio pointing to the spatial-service Studio", href === "/hospital/command/spatial-studio", href);
  await click(page, "Spatial Studio", "nav a", true);
  await sleep(1500);
  check("Spatial Studio opens from the sidebar", page.url().endsWith("/hospital/command/spatial-studio"));
  check("Studio is built against the deployed spatial service", (await text(page)).includes("clinova-spatial-service-501587788016"));

  // ---- connect ----
  await typeInto(page, "Hospital ID", "CLN-HOSP-0001");
  await typeInto(page, "Spatial service key", ADMIN);
  await click(page, "Connect", "button");
  check("Studio connects and loads the published map", await waitText(page, "published v"));
  await page.screenshot({ path: `${SHOTS}/navix-1-studio.png` });

  // ---- mapping link (then revoked) ----
  await click(page, "Mapping Sessions", "button[role=tab]");
  await sleep(500);
  await click(page, "Generate secure link");
  check("mapping link generated", await waitText(page, "/spatial-map/"));
  await sleep(1000);
  const revoked = await click(page, "Revoke");
  await sleep(1500);
  check("mapping link revoked again", revoked);

  // ---- validation + publishing ----
  await click(page, "Review & Publish", "button[role=tab]");
  await sleep(800);
  await click(page, "Run validation");
  check("validation report shown", await waitText(page, "warning"));
  await click(page, "Submit for review");
  check("map submitted for review", await waitText(page, "Submitted for review."));
  await click(page, "Approve", "button", true);
  check("map approved", await waitText(page, "Status: APPROVED"));
  await click(page, "Publish", "button", true);
  // Studio v1.1 asks in an accessible dialog before replacing the live version.
  await sleep(500);
  const confirmed = await click(page, "Replace live version", "[role=dialog] button");
  check("publish asks for confirmation before replacing the live version", confirmed);
  check("map published", await waitText(page, "Published. NAVIX will use this version."));
  await page.screenshot({ path: `${SHOTS}/navix-2-published.png` });

  // ---- route simulation ----
  await click(page, "Route Simulation", "button[role=tab]");
  await sleep(800);
  await selectOption(page, "From", "Main Entrance");
  await selectOption(page, "To", "Cardiology");
  await page.evaluate(() => {
    const cb = [...document.querySelectorAll("label")].find((l) => l.textContent.includes("Wheelchair accessible only"))?.querySelector("input");
    if (cb && !cb.checked) cb.click();
  });
  await sleep(300);
  const pressed = await page.evaluate(() => {
    const b = [...document.querySelectorAll("button")].filter((x) => !x.disabled && /route|calculate|simulate/i.test(x.textContent) && x.getAttribute("role") !== "tab");
    b.at(-1)?.click();
    return b.at(-1)?.textContent ?? null;
  });
  await sleep(2500);
  const sim = await text(page);
  check("route simulation runs on the published map", /AVAILABLE/.test(sim), pressed);
  check("wheelchair simulation routes via the elevator", /elevator/i.test(sim) && !/take the stairs/i.test(sim));
  await page.screenshot({ path: `${SHOTS}/navix-3-simulation.png` });

  // ---- CLINOVA Command: live journeys + spatial activity ----
  const cmd = await browser.newPage();
  cmd.on("pageerror", (e) => errors.push(e.message));
  await cmd.setViewport({ width: 1440, height: 1600 });
  await cmd.goto(`${APP}/hospital/command/journeys`, { waitUntil: "networkidle2" });
  check("Patient Journeys shows the live on-site panel", await waitText(cmd, "Live on-site journeys"));
  check("spatial service status shown as ok", await waitText(cmd, "Spatial service: ok"));
  await sleep(1500);
  // A genuine spatial event while the page is open: validate (read-only).
  await click(page, "Review & Publish", "button[role=tab]");
  await sleep(500);
  await click(page, "Run validation");
  check("spatial event appears live in CLINOVA Command", await waitText(cmd, "route.validated", 15000));

  // ---- patient navigation page ----
  const run = Date.now();
  const caller = { id: `navix-ui-${run}`, customer: { number: `+9176${String(run).slice(-8)}` } };
  const vapi = (message) => fetch(`${APP}/api/vapi/webhook`, { method: "POST", headers: { "content-type": "application/json", Authorization: `Bearer ${VAPI}` }, body: JSON.stringify({ message }) }).then((r) => r.json());
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 3);
  while (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
  const date = d.toISOString().slice(0, 10);
  await vapi({ type: "status-update", status: "in-progress", call: caller });
  const av = await vapi({ type: "tool-calls", call: caller, toolCallList: [{ id: `ui-a-${run}`, type: "function", function: { name: "check_appointment_availability", arguments: { department: "Orthopaedics", preferredDate: date } } }] });
  const slot = (av.results?.[0]?.result ?? "").match(/\b\d{2}:\d{2}\b/)?.[0];
  await vapi({ type: "tool-calls", call: caller, toolCallList: [{ id: `ui-b-${run}`, type: "function", function: { name: "book_appointment", arguments: { department: "Orthopaedics", date, time: slot, patientName: "Navix Demo" } } }] });
  await vapi({ type: "end-of-call-report", endedReason: "customer-ended-call", durationSeconds: 20, call: caller });
  const patientId = (await (await fetch(`${APP}/api/calls/${caller.id}`)).json()).session?.patientId;
  const link = await (await fetch(`${APP}/api/journeys/${encodeURIComponent(patientId)}/navigation-link`, { method: "POST" })).json();

  const phone = await browser.newPage();
  phone.on("pageerror", (e) => errors.push(e.message));
  await phone.setViewport({ width: 390, height: 844, isMobile: true });
  await phone.goto(`${APP}${link.path}`, { waitUntil: "networkidle2" });
  check("patient page opens from the navigation link", await waitText(phone, "Orthopaedics"));
  await click(phone, "I'm near the hospital");
  check("geofence shown as near, not arrived", await waitText(phone, "You're near the hospital"));
  await click(phone, "Scan entrance QR");
  await sleep(500);
  await typeInto(phone, "cla_… or clinova://anchor/…", QR["G-ENTRANCE"].payload.replace("clinova://anchor/", ""));
  await click(phone, "Use", "button", true);
  check("arrival confirmed by entrance code: route to Orthopaedics shown", await waitText(phone, "Route to"));
  const before = await text(phone);
  check("directions include a floor change", /stairs|elevator/i.test(before));
  await phone.screenshot({ path: `${SHOTS}/navix-4-patient-route.png`, fullPage: true });
  await click(phone, "wheelchair-accessible route");
  await sleep(2500);
  const wc = await text(phone);
  check("wheelchair toggle recalculates via the elevator", /elevator/i.test(wc) && !/take the stairs/i.test(wc));
  await click(phone, "I've arrived");
  await sleep(500);
  await typeInto(phone, "cla_… or clinova://anchor/…", QR["F-ORTHO"].payload);
  await click(phone, "Use", "button", true);
  check("destination reached: CONSULTA takes over", await waitText(phone, "CONSULTA has you"));
  await phone.screenshot({ path: `${SHOTS}/navix-5-patient-reached.png`, fullPage: true });

  await cmd.reload({ waitUntil: "networkidle2" });
  check("journey shown in CLINOVA Command with CONSULTA active", await waitText(cmd, "Navix Demo"));
  // Screenshots of a background tab can hang in headless Chrome.
  await cmd.bringToFront();
  await cmd.screenshot({ path: `${SHOTS}/navix-6-command-journeys.png` }).catch(() => console.log("(screenshot skipped)"));
  check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
} finally {
  await browser.close();
}
console.log(`\n${failures === 0 ? "All production UI checks passed." : `${failures} check(s) failed.`}`);
process.exit(failures === 0 ? 0 : 1);
