// =====================================================================
// What each AirGent says when the patient reaches it, and the answers it
// accepts (tap a choice or say it). Answers are logged to the patient's
// journey so staff see them live in CLINOVA Command.
// =====================================================================
import type { AirGent, FloorPoint } from "./agents";

export type DialogAction = "help" | "switch-booking" | "verify-failed" | "pick-booking";

export interface Choice {
  label: string;
  /** Spoken words that select this choice (lower-case, whole words or phrases). */
  keywords: string[];
  reply?: string;
  /** Next turn id; omitted = conversation ends after the reply. */
  next?: string;
  /** For verification questions: false = wrong answer (re-asked once). */
  correct?: boolean;
  action?: DialogAction;
  value?: string;
}

export interface Turn {
  id: string;
  say: string;
  choices: Choice[];
  /** Said when a verification answer is wrong twice. */
  failSay?: string;
}

export interface VisitContext {
  firstName: string | null;
  department: string;
  date: string;
  time: string;
  pathTo: string | null;
  turn: "left" | "right" | "straight" | null;
  otherBooking: { appointmentId: string; department: string; date: string; time: string } | null;
}

const YES = ["yes", "yeah", "yep", "sure", "okay", "ok", "haan", "ha", "correct", "right"];
const NO = ["no", "nope", "nah", "nahi", "not"];

// ---------------------------------------------------------------------
// Spoken forms of times and dates, so "ten thirty" picks "10:30"
// ---------------------------------------------------------------------
const NUM = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
export function timeKeywords(hhmm: string): string[] {
  const [h, m] = hhmm.split(":").map(Number);
  const h12 = h % 12 || 12;
  const mm = String(m).padStart(2, "0");
  const words = [hhmm, `${h}:${mm}`, `${h12}:${mm}`, `${h} ${mm}`, `${h12} ${mm}`, `${h12}${mm}`];
  const hw = NUM[h12];
  if (m === 0) words.push(`${hw} o'clock`, `${hw} oclock`, `${h12} o'clock`, `${hw} am`, `${hw} pm`, `${h12} am`, `${h12} pm`);
  if (m === 30) words.push(`${hw} thirty`, `half past ${hw}`, `${h12} thirty`);
  if (m === 15) words.push(`${hw} fifteen`, `quarter past ${hw}`);
  if (m === 45) words.push(`${hw} forty five`, `${hw} forty-five`);
  return words.map((w) => w.toLowerCase());
}

export function spokenDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  return d.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" });
}

const DEPT_WORDS: Array<[RegExp, string[]]> = [
  [/gyn/i, ["gynaecology", "gynecology", "gynaec", "gynec", "gynac", "gyno", "women", "obstetrics"]],
  [/ortho/i, ["orthopaedics", "orthopedics", "ortho", "bone", "bones", "joint"]],
  [/cardi/i, ["cardiology", "cardio", "heart"]],
  [/paed|pedi/i, ["paediatrics", "pediatrics", "child", "children", "kids"]],
  [/general/i, ["general", "general medicine", "physician"]],
  [/diagn/i, ["diagnostics", "lab", "scan", "test"]],
];
export function departmentKeywords(dept: string): string[] {
  const extra = DEPT_WORDS.find(([re]) => re.test(dept))?.[1] ?? [];
  return [dept.toLowerCase(), ...extra];
}

/** Letter names, so saying "dee" picks "D". Non-Latin initials match as-is. */
const LETTER_NAMES: Record<string, string[]> = {
  a: ["a", "ay", "aye"], b: ["b", "bee", "be"], c: ["c", "see", "sea"], d: ["d", "dee", "di"], e: ["e", "ee"], f: ["f", "ef"], g: ["g", "gee", "ji"],
  h: ["h", "aitch", "edge"], i: ["i", "eye"], j: ["j", "jay"], k: ["k", "kay"], l: ["l", "el"], m: ["m", "em"], n: ["n", "en"], o: ["o", "oh"],
  p: ["p", "pee"], q: ["q", "queue"], r: ["r", "are"], s: ["s", "es", "ess"], t: ["t", "tee", "tea"], u: ["u", "you"], v: ["v", "vee"],
  w: ["w", "double u"], x: ["x", "ex"], y: ["y", "why"], z: ["z", "zed", "zee"],
};
function initialChoices(initial: string): string[] {
  const up = initial.toUpperCase();
  const code = up.charCodeAt(0);
  const latin = /^[A-Z]$/.test(up);
  const pool = latin ? "ABCDEFGHIJKLMNOPRSTVW".split("").filter((c) => c !== up) : [2, -3, 5].map((d) => String.fromCharCode(code + d));
  const decoys = latin ? shuffle(pool).slice(0, 2) : pool.slice(0, 2);
  return shuffle([up, ...decoys]);
}

function shuffle<T>(a: T[]): T[] {
  const x = [...a];
  for (let i = x.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [x[i], x[j]] = [x[j], x[i]];
  }
  return x;
}

function decoyTimes(t: string): string[] {
  const [h, m] = t.split(":").map(Number);
  const mins = h * 60 + m;
  const fmt = (v: number) => `${String(Math.floor(v / 60)).padStart(2, "0")}:${String(v % 60).padStart(2, "0")}`;
  return [mins + 60, mins - 90 >= 8 * 60 ? mins - 90 : mins + 150].map(fmt);
}

// ---------------------------------------------------------------------
// ARRIVA check-in: which booking + identity check
// ---------------------------------------------------------------------
export interface BookingOption {
  appointmentId: string;
  department: string;
  date: string;
  time: string;
  reference: string;
  patientInitial: string | null;
}

export function checkInScript(bookings: BookingOption[]): Turn[] {
  const turns: Turn[] = [];
  const verifyId = (b: BookingOption) => `verify-${b.appointmentId}`;
  if (bookings.length > 1) {
    const list = bookings.map((b) => `${b.department} at ${b.time} on ${spokenDate(b.date)}`).join(", and ");
    turns.push({
      id: "which",
      say: `I found ${bookings.length} bookings on this number: ${list}. Which one are you here for now?`,
      choices: bookings.map((b) => ({
        label: `${b.department} · ${b.time} · ${b.date}`,
        keywords: [...departmentKeywords(b.department), ...timeKeywords(b.time)],
        reply: `${b.department}. Got it.`,
        next: b.patientInitial ? verifyId(b) : undefined,
        action: "pick-booking",
        value: b.appointmentId,
      })),
    });
  } else {
    const b = bookings[0];
    turns.push({
      id: "which",
      say: `I found your ${b.department} booking at ${b.time} on ${spokenDate(b.date)}. Is that the one you're here for?`,
      choices: [
        { label: "Yes, that's mine", keywords: YES, next: b.patientInitial ? verifyId(b) : undefined, action: "pick-booking", value: b.appointmentId },
        { label: "No", keywords: NO, reply: "No problem. Please check the number you booked with, or ask at reception.", action: "verify-failed" },
      ],
    });
  }
  for (const b of bookings) {
    if (!b.patientInitial) continue;
    turns.push({
      id: verifyId(b),
      say: "To make sure it's you: what's the first letter of the patient's name?",
      failSay: "I couldn't verify that. Please check in at the reception desk and they'll help you.",
      choices: initialChoices(b.patientInitial).map((c) => ({
        label: c,
        keywords: LETTER_NAMES[c.toLowerCase()] ?? [c.toLowerCase()],
        correct: c === b.patientInitial!.toUpperCase(),
        reply: c === b.patientInitial!.toUpperCase() ? "Thank you, you're verified." : "That doesn't match my records.",
      })),
    });
  }
  return turns;
}

// ---------------------------------------------------------------------
// Along the path
// ---------------------------------------------------------------------
export function agentScript(agent: AirGent, ctx: VisitContext): Turn[] {
  const hi = ctx.firstName ? `, ${ctx.firstName}` : "";
  const dept = ctx.department;
  switch (agent) {
    case "ARRIVA":
      return [
        {
          id: "start",
          say: `Hi${hi}, I'm ARRIVA. You're checked in for ${dept} at ${ctx.time}. I've lit your path${ctx.pathTo ? ` to ${ctx.pathTo}` : ""}. Shall we start?`,
          choices: [
            { label: "Yes, let's go", keywords: [...YES, "go", "start", "ready", "lets go", "let's go"], reply: "Great! Follow the glowing line on the floor. NAVIX is waiting just ahead." },
            { label: "I need assistance", keywords: ["help", "assist", "assistance", "wheelchair", "support"], reply: "I've let the desk know you need assistance. Someone will come to you. You can follow the line meanwhile.", action: "help" },
          ],
        },
      ];
    case "NAVIX": {
      const where = ctx.turn === "right" ? `to your right. Turn right after me` : ctx.turn === "left" ? `to your left. Turn left after me` : `straight ahead. Keep going after me`;
      return [
        {
          id: "route",
          say: `I'm NAVIX, your navigator. ${dept} is ${where}. Do you need a step-free route?`,
          choices: [
            { label: "Step-free, please", keywords: ["step free", "step-free", "wheelchair", "lift", "elevator", "ramp", ...YES], reply: "Done. Your line now keeps you on the step-free route." },
            { label: "No, I'm fine", keywords: ["fine", "walk", "i'm fine", "no thanks", ...NO], reply: `Great. Follow the line ${ctx.turn === "right" ? "to the right" : ctx.turn === "left" ? "to the left" : "ahead"}. CONSULTA is next.` },
          ],
        },
      ];
    }
    case "CONSULTA": {
      const options = shuffle([ctx.time, ...decoyTimes(ctx.time)]);
      return [
        {
          id: "verify",
          say: `I'm CONSULTA, at ${dept}. Before I tell the doctor you're here, a quick check: what time is your appointment?`,
          failSay: "That still doesn't match. I've asked the desk to confirm your booking with you.",
          choices: options.map((t) => ({
            label: t,
            keywords: timeKeywords(t),
            correct: t === ctx.time,
            reply: t === ctx.time ? "Thank you, verified. I've told the doctor you've arrived." : "Hmm, that doesn't match my records.",
            next: t === ctx.time ? "reports" : undefined,
          })),
        },
        {
          id: "reports",
          say: "Please take a seat; the doctor will call you shortly. Do you have any previous reports with you?",
          choices: [
            { label: "Yes, I have reports", keywords: ["report", "reports", "have", ...YES], reply: "Please keep them ready. I've noted it for the doctor." },
            { label: "No reports", keywords: ["none", "don't", "dont", ...NO], reply: "No problem. The doctor will take it from here." },
          ],
        },
      ];
    }
    case "SERVIX":
      return [
        {
          id: "next",
          say: "I'm SERVIX. If your doctor orders tests or medicines, I'll guide you there. Where would you like to go after your consultation?",
          choices: [
            { label: "Lab tests", keywords: ["lab", "test", "tests", "blood", "scan", "x-ray"], reply: "Noted: lab tests. When you're ready, I'll light the line to the lab." },
            { label: "Pharmacy", keywords: ["pharmacy", "medicine", "medicines", "chemist", "pharma"], reply: "Noted: pharmacy. I'll guide you there after the consultation." },
            { label: "Nothing for now", keywords: ["nothing", "later", "not now", ...NO], reply: "Alright. I'm right here if you need me." },
          ],
        },
      ];
    case "CONTINUA": {
      const o = ctx.otherBooking;
      return [
        {
          id: "pay",
          say: "I'm CONTINUA. I look after billing and follow-ups. How would you like to pay?",
          choices: [
            { label: "Pay at the counter", keywords: ["counter", "cash", "desk", "card"], reply: "The billing counter is right beside me.", next: "after" },
            { label: "Send me a payment link", keywords: ["link", "online", "upi", "phone", "send"], reply: "Noted. Reception will send the payment link to your registered number.", next: "after" },
          ],
        },
        o
          ? {
              id: "after",
              say: `You also have ${/^[aeiou]/i.test(o.department) ? "an" : "a"} ${o.department} appointment at ${o.time} on ${spokenDate(o.date)}. Shall I show you that path?`,
              choices: [
                { label: `Yes, show the ${o.department} path`, keywords: ["show", "path", "go", ...departmentKeywords(o.department), ...YES], reply: `Okay! Your ${o.department} path starts at ARRIVA by the entrance. Head back there and follow the new line.`, action: "switch-booking", value: o.appointmentId },
                { label: "Not now", keywords: ["later", "not now", ...NO], reply: "Alright. Take care, and see you soon." },
              ],
            }
          : {
              id: "after",
              say: "Would you like a reminder for your follow-up visit?",
              choices: [
                { label: "Yes, remind me", keywords: ["remind", ...YES], reply: "Noted. Reception will confirm your follow-up and remind you." },
                { label: "No, thanks", keywords: ["thanks", ...NO], reply: "Take care! It was lovely guiding you today." },
              ],
            },
      ];
    }
  }
}

/** Which way the path turns just after point `index` (for NAVIX's directions). */
export function turnAfter(path: FloorPoint[], index: number | null): "left" | "right" | "straight" | null {
  if (index == null || path.length < 3) return null;
  const at = path[Math.min(index, path.length - 1)];
  const back = path[Math.max(0, index - 6)];
  // Look ahead ~3 m along the path.
  let ahead = at;
  for (let i = index + 1; i < path.length; i++) {
    ahead = path[i];
    if (Math.hypot(ahead[0] - at[0], ahead[2] - at[2]) > 3) break;
  }
  const ax = at[0] - back[0], az = at[2] - back[2];
  const bx = ahead[0] - at[0], bz = ahead[2] - at[2];
  const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
  if (la < 0.3 || lb < 0.3) return "straight";
  const cross = (ax * bz - az * bx) / (la * lb);
  if (cross > 0.5) return "right";
  if (cross < -0.5) return "left";
  return "straight";
}

/** Match what was heard to a choice: whole-word / phrase match, longest keyword wins. */
export function matchChoice(heard: string[], choices: Choice[]): Choice | null {
  for (const raw of heard) {
    const h = ` ${raw.replace(/[.,!?]/g, " ").replace(/\s+/g, " ").trim()} `;
    let bestChoice: Choice | null = null;
    let bestLen = 0;
    for (const c of choices) {
      for (const k of [c.label.toLowerCase(), ...c.keywords]) {
        if (h.includes(` ${k} `) && k.length > bestLen) {
          bestChoice = c;
          bestLen = k.length;
        }
      }
    }
    if (bestChoice) return bestChoice;
  }
  return null;
}
