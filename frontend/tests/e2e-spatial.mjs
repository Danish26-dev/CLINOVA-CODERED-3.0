// End-to-end browser check of the real flow: Studio (desktop) -> mapping link -> phone page -> submit -> review -> publish -> route.
// Needs the spatial service on :8080 (dev auth, memory store) and the Vite dev server on :5173.
//   node tests/e2e-spatial.mjs "<path to chrome or edge>"
import puppeteer from "puppeteer";
import { mkdirSync } from "node:fs";

const exe = process.argv[2] || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const SHOTS = new URL("./shots/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, extra = "") => { results.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function clickText(page, text, sel = "button", exact = false) {
  const ok = await page.evaluate((text, sel, exact) => {
    const el = [...document.querySelectorAll(sel)].find((e) => (exact ? e.textContent.trim() === text : e.textContent.trim().toLowerCase().includes(text.toLowerCase())) && !e.disabled);
    if (!el) return false;
    el.click();
    return true;
  }, text, sel, exact);
  if (!ok) throw new Error(`No clickable "${text}" (${sel})`);
}
const waitText = (page, text, timeout = 8000) => page.waitForFunction((t) => document.body.innerText.toLowerCase().includes(t.toLowerCase()), { timeout, polling: 200 }, text);

let deskRef; const browser = await puppeteer.launch({ executablePath: exe, headless: "new", args: ["--no-sandbox"] });
try {
  // ---------------- desktop: studio ----------------
  const desk = await browser.newPage(); deskRef = desk;
  await desk.setViewport({ width: 1400, height: 1000 });
  desk.on("pageerror", (e) => console.log("desktop pageerror:", e.message));
  await desk.evaluateOnNewDocument(() => localStorage.setItem("clinova:session", JSON.stringify({ role: "hospital", email: "admin@test", demoMode: true, activeHospitalId: "SPATIAL-DEMO-HOSPITAL", activePatientId: null })));
  await desk.goto("http://localhost:5173/spatial-studio", { waitUntil: "networkidle0" });
  check("redirects /spatial-studio into Command", desk.url().includes("/hospital/command/spatial-studio"));
  await desk.type('input[type="password"]', "dev-admin-key");
  await clickText(desk, "Connect", "button", true);
  await waitText(desk, "Connected to the spatial service");
  check("connects with an API key", true);

  await desk.type('input[placeholder="New building name"]', "E2E Block");
  await clickText(desk, "Add", "button", true);
  await waitText(desk, "Building created");
  await desk.type('input[placeholder^="Floor name"]', "E2E Ground");
  await desk.type('input[placeholder="Elevation m"]', "0");
  await clickText(desk, "Add floor");
  await waitText(desk, "Floor created");
  check("creates a building and a floor from the UI", true);

  await clickText(desk, "Mapping sessions", "button");
  await clickText(desk, "Generate secure link");
  await waitText(desk, "Mapping link created");
  const link = await desk.evaluate(() => [...document.querySelectorAll("p")].map((p) => p.textContent).find((t) => t.includes("/spatial-map/")));
  check("generates a secure mapping link", !!link && /\/spatial-map\/msn_[a-z0-9]+\.[A-Za-z0-9_-]{40,}/.test(link), link ? link.slice(0, 70) + "…" : "");
  await desk.screenshot({ path: SHOTS + "1-desktop-session.png" });

  // ---------------- phone ----------------
  const phone = await browser.newPage(); await phone.bringToFront();
  await phone.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  phone.on("pageerror", (e) => console.log("phone pageerror:", e.message));
  const path = new URL(link.trim()).pathname;
  await phone.goto("http://localhost:5173" + path, { waitUntil: "networkidle0" });
  await waitText(phone, "You are mapping");
  const intro = await phone.evaluate(() => document.body.innerText);
  check("phone validates the session and shows building and floor", intro.includes("E2E Block") && intro.includes("E2E Ground"));
  check("phone says plainly that AR is unavailable and floor plan mode is used", /not augmented reality/i.test(intro));
  await phone.screenshot({ path: SHOTS + "2-phone-intro.png" });
  await clickText(phone, "Start mapping");
  await waitText(phone, "DRAW PATH");

  // draw: three points, then a destination
  const box = await (await phone.$("svg[aria-label='Floor map']")).boundingBox();
  const tap = async (fx, fy) => { await phone.mouse.click(box.x + box.width * fx, box.y + box.height * fy); await sleep(150); };
  await tap(0.3, 0.7); await tap(0.3, 0.45); await tap(0.6, 0.45);
  const nodeCount = () => phone.$$eval("[data-node]", (n) => n.length);
  check("draws a connected path (3 points, 2 segments)", (await nodeCount()) === 3 && (await phone.$$eval("[data-edge]", (e) => e.length)) === 2);
  await clickText(phone, "UNDO");
  check("undo removes the last point", (await nodeCount()) === 2);
  await clickText(phone, "REDO");
  check("redo restores it", (await nodeCount()) === 3);

  // first point -> entrance
  await clickText(phone, "SELECT", "button", true);
  const first = await phone.$("[data-node]");
  const fb = await first.boundingBox();
  await phone.mouse.click(fb.x + fb.width / 2, fb.y + fb.height / 2);
  await phone.select('select[aria-label="Point type"]', "ENTRANCE");
  await phone.type('input[aria-label="Point label"]', "Door");

  await clickText(phone, "ADD DESTINATION");
  await phone.select('select[aria-label="Destination type"]', "OPD");
  await tap(0.8, 0.45);
  await phone.waitForSelector('input[placeholder="e.g. Cardiology OPD"]');
  await phone.type('input[placeholder="e.g. Cardiology OPD"]', "Test OPD");
  await clickText(phone, "Save destination");
  await sleep(2600); // autosave debounce
  const status = await phone.evaluate(() => document.querySelector("[aria-live=polite]")?.textContent);
  check("autosaves the draft to the service", status === "Saved", `status=${status}`);
  await phone.screenshot({ path: SHOTS + "3-phone-mapping.png" });

  // reload resumes from the server draft
  await phone.reload({ waitUntil: "networkidle0" });
  await clickText(phone, "Start mapping");
  await waitText(phone, "DRAW PATH");
  await sleep(600);
  check("reloading the page resumes the saved draft", (await nodeCount()) === 4);

  await clickText(phone, "PREVIEW");
  await waitText(phone, "Everything is connected");
  check("preview confirms the path is connected", true);
  await clickText(phone, "SUBMIT MAPPING");
  await clickText(phone, "Submit mapping", "button", true);
  await waitText(phone, "Mapping submitted", 10000);
  check("submits the mapping from the phone", true);
  await phone.screenshot({ path: SHOTS + "4-phone-submitted.png" });
  await phone.reload({ waitUntil: "networkidle0" });
  const after = await phone.evaluate(() => document.body.innerText);
  check("a submitted link is closed and cannot be used again", /link is now closed/i.test(after) && !/Start mapping/.test(after));

  // ---------------- back on desktop ----------------
  await desk.bringToFront();
  await clickText(desk, "Review & publish", "button");
  await sleep(500);
  await clickText(desk, "Run validation");
  await waitText(desk, "passed");
  check("desktop validation passes", true);
  await clickText(desk, "Submit for review");
  await waitText(desk, "Submitted for review");
  await clickText(desk, "Approve", "button", true);
  await waitText(desk, "Approved.");
  await clickText(desk, "Publish", "button", true);
  await waitText(desk, "Publish this map?");
  check("publishing asks for confirmation in an accessible dialog", await desk.evaluate(() => !!document.querySelector("[role=dialog][aria-modal=true]")));
  await clickText(desk, "Publish", "[role=dialog] button", true);
  await waitText(desk, "Published.");
  check("approves and publishes the map", true);
  await desk.screenshot({ path: SHOTS + "5-desktop-published.png" });

  await clickText(desk, "Route simulation", "button");
  await sleep(300);
  const sel = await desk.$$("select");
  const optsOf = async (i) => desk.evaluate((el) => [...el.options].map((o) => [o.value, o.textContent]), sel[i]);
  // the two selects in the simulation card: From (nodes) and To (destinations)
  const all = await desk.$$eval("select", (s) => s.map((x) => [...x.options].map((o) => [o.value, o.textContent])));
  const fromIdx = all.findIndex((o) => o.some((x) => /Door/.test(x[1])));
  const toIdx = all.findLastIndex((o) => o.some((x) => /Test OPD/.test(x[1])));
  void optsOf; 
  const setSelect = (i, v) => desk.evaluate((i, v) => { const el = document.querySelectorAll("select")[i]; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(el, v); el.dispatchEvent(new Event("change", { bubbles: true })); }, i, v);
  await setSelect(fromIdx, all[fromIdx].find((x) => /Door/.test(x[1]))[0]);
  await setSelect(toIdx, all[toIdx].find((x) => /Test OPD/.test(x[1]))[0]);
  await sleep(300); 
  await clickText(desk, "Calculate route");
  await waitText(desk, "AVAILABLE");
  const sim = await desk.evaluate(() => document.body.innerText);
  check("route simulation returns a route from the published map", /AVAILABLE/.test(sim) && /arrived at Test OPD/.test(sim));
  await desk.screenshot({ path: SHOTS + "6-desktop-route.png" });

  // ---------------- Studio on a phone-sized screen ----------------
  const small = await browser.newPage(); await small.bringToFront();
  await small.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await small.evaluateOnNewDocument(() => localStorage.setItem("clinova:session", JSON.stringify({ role: "hospital", email: "admin@test", demoMode: true, activeHospitalId: "SPATIAL-DEMO-HOSPITAL", activePatientId: null })));
  await small.goto("http://localhost:5173/hospital/command/spatial-studio", { waitUntil: "networkidle0" });
  await small.type('input[type="password"]', "dev-admin-key");
  await clickText(small, "Connect", "button", true);
  await waitText(small, "Connected to the spatial service");
  await sleep(800);
  await small.screenshot({ path: SHOTS + "7-studio-phone.png" });
  const overflow = await small.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check("Studio has no horizontal overflow at 390 px", overflow <= 1, `overflow=${overflow}px`);
  check("hospital selector appears for a multi-hospital key", await small.evaluate(() => !!document.querySelector("select") && document.body.innerText.includes("Your key covers")));
  await small.close();

  // ---------------- AR device check page ----------------
  const dg = await browser.newPage(); await dg.bringToFront();
  await dg.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await dg.goto("http://localhost:5173/spatial-map/diagnostics", { waitUntil: "networkidle0" });
  await waitText(dg, "AR device check");
  const dtext = await dg.evaluate(() => document.body.innerText);
  check("AR device check page loads and reports immersive AR is unavailable in desktop Chrome", /does not offer immersive AR/.test(dtext));
  await dg.close();

  // ---------------- negative: bad and revoked links ----------------
  const bad = await browser.newPage(); await bad.bringToFront();
  await bad.setViewport({ width: 390, height: 800 });
  await bad.goto("http://localhost:5173/spatial-map/msn_bogus.notarealsecret", { waitUntil: "networkidle0" });
  await waitText(bad, "not valid");
  check("an invalid link is refused with a clear message", true);
} catch (e) {
  console.log("E2E ERROR:", e.message);
  if (deskRef) { await deskRef.screenshot({ path: SHOTS + "error-desktop.png" }); console.log((await deskRef.evaluate(() => document.body.innerText)).slice(0, 1500)); }
  results.push({ name: "e2e run", ok: false });
} finally {
  await browser.close();
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
