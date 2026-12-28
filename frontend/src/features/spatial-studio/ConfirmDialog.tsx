import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

interface Ask { title: string; body: ReactNode; confirmLabel: string; danger?: boolean }

/** Accessible replacement for window.confirm. `ask()` resolves true or false. Esc cancels. */
export function useConfirm() {
  const [state, setState] = useState<(Ask & { resolve: (v: boolean) => void }) | null>(null);
  const ask = useCallback((a: Ask) => new Promise<boolean>((resolve) => setState({ ...a, resolve })), []);
  const done = (v: boolean) => { state?.resolve(v); setState(null); };
  const btn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!state) return;
    btn.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { state.resolve(false); setState(null); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state]);

  const dialog = state && (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-midnight-navy/50 p-4 sm:items-center" onClick={() => done(false)}>
      <div role="dialog" aria-modal="true" aria-labelledby="confirm-title" className="w-full max-w-md rounded-2xl bg-pure-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <h2 id="confirm-title" className="font-heading text-base font-bold text-midnight-navy">{state.title}</h2>
        <div className="mt-2 text-sm text-body-text">{state.body}</div>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={() => done(false)} className="rounded-full border border-cool-grey px-5 py-2.5 text-sm font-semibold">Cancel</button>
          <button ref={btn} type="button" onClick={() => done(true)} className={`rounded-full px-5 py-2.5 text-sm font-semibold text-pure-white ${state.danger ? "bg-bright-red" : "bg-midnight-navy"}`}>{state.confirmLabel}</button>
        </div>
      </div>
    </div>
  );
  return [ask, dialog] as const;
}
