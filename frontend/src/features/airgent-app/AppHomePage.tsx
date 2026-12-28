import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AgentAvatar } from "./AgentAvatar";
import { AGENTS } from "./agents";
import { setupPwa } from "./pwa";
import { Shell } from "./DeployPage";

/** /app — the installable CLINOVA PWA home: patient visit, or paste a deployment link. */
export function AppHomePage() {
  const navigate = useNavigate();
  const [hospitalId, setHospitalId] = useState<string | null>(null);
  const [link, setLink] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setupPwa();
    fetch(`${import.meta.env.VITE_BACKEND_URL || ""}/api/config/public`)
      .then((r) => r.json())
      .then((c: { hospitalId: string }) => setHospitalId(c.hospitalId))
      .catch(() => setHospitalId(null));
  }, []);

  const openLink = () => {
    const text = link.trim();
    // Accept the full link (…/app/deploy/<token>) or just the token.
    const m = text.match(/\/app\/deploy\/([A-Za-z0-9_.-]+)/) ?? text.match(/^(dep_[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/);
    if (!m) return setError("That doesn't look like a CLINOVA deployment link.");
    navigate(`/app/deploy/${m[1]}`);
  };

  return (
    <Shell>
      <div className="flex gap-1">{AGENTS.map((a) => <AgentAvatar key={a} agent={a} size={46} />)}</div>
      <h1 className="mt-5 text-2xl font-semibold">Your AirGents</h1>
      <p className="mt-1 text-sm text-pure-white/70">Five agents that check you in, guide you and look after your visit.</p>

      <button disabled={!hospitalId} onClick={() => navigate(`/app/visit/${hospitalId}`)} className="mt-8 w-full rounded-2xl bg-pure-white py-4 text-base font-semibold text-midnight-navy disabled:opacity-50">
        I'm visiting the hospital
      </button>

      <div className="mt-10 rounded-2xl bg-pure-white/10 p-4">
        <p className="text-sm font-semibold">Hospital staff</p>
        <p className="mt-1 text-xs text-pure-white/60">Paste the deployment link from CLINOVA Command to place AirGents and draw a path.</p>
        <input value={link} onChange={(e) => { setLink(e.target.value); setError(null); }} placeholder="Paste deployment link" className="mt-3 w-full rounded-xl px-3 py-3 text-sm text-midnight-navy" />
        <button disabled={!link.trim()} onClick={openLink} className="mt-2 w-full rounded-xl bg-pure-white/20 py-3 text-sm font-semibold disabled:opacity-40">Open</button>
        {error && <p className="mt-2 text-xs text-bright-red">{error}</p>}
      </div>
      <p className="mt-6 text-center text-[11px] text-pure-white/50">Tip: in Chrome, use "Add to Home screen" to install CLINOVA.</p>
      <button onClick={() => navigate("/app/ar-test")} className="mt-2 w-full text-center text-[11px] text-pure-white/50 underline">Camera not working? Run the AR test</button>
    </Shell>
  );
}
