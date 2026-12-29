import { useEffect, useRef, useState } from "react";
import { Mic, MicOff } from "lucide-react";
import { AgentAvatar } from "./AgentAvatar";
import { AGENT_COLOR, AGENT_ROLE, type AirGent } from "./agents";
import { matchChoice, type Choice, type Turn } from "./conversations";
import { listenOnce, speakAsync, stopSpeaking, voiceInputSupported } from "./pwa";

const VOICE_KEY = "clinova-voice-answers";

/**
 * An AirGent talking to the patient: it speaks each question, then listens
 * for the answer (Chrome speech recognition) while showing tap-able choices.
 * A wrong verification answer is asked once more; a second wrong answer ends
 * with the turn's failSay.
 */
export function AgentDialog({
  agent,
  turns: turnsProp,
  onAnswer,
  onAction,
  onDone,
  variant = "sheet",
  auto = false,
}: {
  agent: AirGent;
  turns: Turn[];
  onAnswer?: (turn: Turn, choice: Choice) => void;
  onAction?: (choice: Choice) => void;
  onDone: (result: { failed: boolean }) => void;
  variant?: "sheet" | "card";
  /** Laptop simulation: no speech, picks the expected answer by itself. */
  auto?: boolean;
}) {
  // Freeze the script when the agent starts talking: the parent re-renders
  // several times a second, and a rebuilt script would reshuffle the choices.
  const [turns] = useState(() => turnsProp);
  const [turnId, setTurnId] = useState(turnsProp[0]?.id ?? "");
  const [text, setText] = useState("");
  const [speaking, setSpeaking] = useState(false);
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState<string | null>(null);
  const [locked, setLockedState] = useState(false);
  // A ref, so async voice/auto answers never see a stale value.
  const lockedRef = useRef(false);
  const setLocked = (v: boolean) => {
    lockedRef.current = v;
    setLockedState(v);
  };
  const [voice, setVoice] = useState(() => voiceInputSupported() && localStorage.getItem(VOICE_KEY) !== "off");
  const attempts = useRef<Record<string, number>>({});
  const cancelListen = useRef<() => void>(() => undefined);
  const alive = useRef(true);
  const turn = turns.find((t) => t.id === turnId) ?? null;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      cancelListen.current();
      stopSpeaking();
    };
  }, []);

  const say = async (line: string) => {
    setText(line);
    setSpeaking(true);
    if (auto) await new Promise((r) => setTimeout(r, 350));
    else await speakAsync(line);
    if (alive.current) setSpeaking(false);
  };

  const listen = async (t: Turn) => {
    if (!voice || !alive.current) return;
    setHeard(null);
    setListening(true);
    const l = listenOnce(8000);
    cancelListen.current = l.cancel;
    const alts = await l.result;
    if (!alive.current) return;
    setListening(false);
    if (!alts.length) return;
    const c = matchChoice(alts, t.choices);
    if (c) void choose(t, c);
    else setHeard(alts[0]);
  };

  // Ask each turn when it becomes current.
  useEffect(() => {
    if (!turn) return;
    let cancelled = false;
    setLocked(false);
    void (async () => {
      await say(turn.say);
      if (cancelled) return;
      if (auto) {
        const pick = turn.choices.find((c) => c.correct !== false && !c.action) ?? turn.choices.find((c) => c.correct !== false) ?? turn.choices[0];
        return void choose(turn, pick);
      }
      await listen(turn);
    })();
    return () => {
      cancelled = true;
      cancelListen.current();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turnId]);

  const choose = async (t: Turn, c: Choice) => {
    if (lockedRef.current) return;
    setLocked(true);
    cancelListen.current();
    setListening(false);
    setHeard(null);
    onAnswer?.(t, c);
    if (c.action) onAction?.(c);
    if (c.reply) await say(c.reply);
    if (!alive.current) return;
    if (c.correct === false) {
      const n = (attempts.current[t.id] ?? 0) + 1;
      attempts.current[t.id] = n;
      if (n < 2) {
        setLocked(false);
        await say(t.say);
        void listen(t);
        return;
      }
      if (t.failSay) await say(t.failSay);
      return onDone({ failed: true });
    }
    if (c.action === "verify-failed") return onDone({ failed: true });
    if (c.next && turns.some((x) => x.id === c.next)) return setTurnId(c.next);
    setTimeout(() => alive.current && onDone({ failed: false }), 700);
  };

  const toggleVoice = () => {
    const v = !voice;
    setVoice(v);
    localStorage.setItem(VOICE_KEY, v ? "on" : "off");
    if (!v) {
      cancelListen.current();
      setListening(false);
    } else if (turn && !speaking) void listen(turn);
  };

  const color = AGENT_COLOR[agent];
  return (
    <div className={variant === "sheet" ? "rounded-3xl bg-pure-white/95 p-4 text-midnight-navy shadow-2xl" : "rounded-3xl bg-pure-white p-5 text-midnight-navy"}>
      <div className="flex items-center gap-4">
        <AgentAvatar agent={agent} size={variant === "sheet" ? 92 : 112} speaking={speaking} listening={listening} />
        <div className="min-w-0 flex-1">
          <p className="text-lg font-bold" style={{ color }}>{agent}</p>
          <p className="text-xs text-secondary-text">{AGENT_ROLE[agent]}</p>
          <p className="mt-1 text-[11px] font-semibold" style={{ color: listening ? "#16A34A" : "#64748B" }}>
            {speaking ? "Speaking…" : listening ? "Listening… say your answer" : voice ? "Tap an answer or the mic" : "Tap an answer"}
          </p>
        </div>
        {voiceInputSupported() && (
          <button onClick={toggleVoice} aria-label={voice ? "Turn voice answers off" : "Turn voice answers on"} className="rounded-full p-3" style={{ background: voice ? `${color}22` : "#F1F5F9", color: voice ? color : "#64748B" }}>
            {voice ? <Mic size={20} /> : <MicOff size={20} />}
          </button>
        )}
      </div>
      <p className="mt-3 rounded-2xl p-3 text-[15px] leading-snug" style={{ background: `${color}14` }}>{text}</p>
      {heard && <p className="mt-2 text-xs text-secondary-text">I heard “{heard}”. Please tap your answer, or tap the mic and say it again.</p>}
      {turn && (
        <div className="mt-3 grid gap-2">
          {turn.choices.map((c) => (
            <button key={c.label} data-choice={c.label} disabled={locked} onClick={() => choose(turn, c)} className="rounded-2xl border-2 px-4 py-3 text-left text-sm font-semibold disabled:opacity-50" style={{ borderColor: `${color}55` }}>
              {c.label}
            </button>
          ))}
        </div>
      )}
      {voice && !listening && !speaking && turn && !locked && (
        <button onClick={() => listen(turn)} className="mt-2 flex w-full items-center justify-center gap-2 rounded-2xl py-2 text-xs font-semibold text-pure-white" style={{ background: color }}>
          <Mic size={14} /> Say it
        </button>
      )}
    </div>
  );
}
