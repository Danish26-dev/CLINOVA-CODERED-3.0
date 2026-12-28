import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";

export function QrImage({ value, size = 220 }: { value: string; size?: number }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let live = true;
    QRCode.toDataURL(value, { width: size, margin: 1, errorCorrectionLevel: "M" }).then((u) => live && setSrc(u));
    return () => { live = false; };
  }, [value, size]);
  return src ? <img src={src} width={size} height={size} alt="QR code" className="rounded-lg border border-cool-grey bg-pure-white" /> : <div style={{ width: size, height: size }} className="rounded-lg bg-cool-grey" />;
}

interface BarcodeDetectorLike { detect(v: HTMLVideoElement): Promise<Array<{ rawValue: string }>> }

/** Scans a QR code with the camera where BarcodeDetector exists; otherwise the code is typed in. */
export function QrScanner({ supported, onCode, onCancel }: { supported: boolean; onCode: (payload: string) => void; onCancel: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState("");
  const [manual, setManual] = useState("");
  const [scanning, setScanning] = useState(false);

  useEffect(() => () => stop(), []);
  const streamRef = useRef<MediaStream | null>(null);
  const stop = () => { streamRef.current?.getTracks().forEach((t) => t.stop()); streamRef.current = null; };

  const start = async () => {
    setError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      streamRef.current = stream;
      setScanning(true);
      const v = videoRef.current!;
      v.srcObject = stream;
      await v.play();
      const Ctor = (window as unknown as { BarcodeDetector: new (o: { formats: string[] }) => BarcodeDetectorLike }).BarcodeDetector;
      const det = new Ctor({ formats: ["qr_code"] });
      const tick = async () => {
        if (!streamRef.current) return;
        try {
          const found = await det.detect(v);
          if (found[0]) { stop(); setScanning(false); onCode(found[0].rawValue); return; }
        } catch { /* keep scanning */ }
        setTimeout(tick, 250);
      };
      tick();
    } catch {
      setError("Camera access was denied or is unavailable. Type the code printed under the QR instead.");
      setScanning(false);
    }
  };

  return (
    <div className="space-y-3 rounded-2xl bg-pure-white p-4 text-body-text">
      <p className="text-sm font-semibold">Scan a CLINOVA QR marker</p>
      {supported ? (
        <>
          <video ref={videoRef} playsInline muted className={`aspect-square w-full rounded-xl bg-black object-cover ${scanning ? "" : "hidden"}`} />
          {!scanning && <button type="button" onClick={start} className="w-full rounded-full bg-midnight-navy py-3 text-sm font-semibold text-pure-white">Open camera to scan</button>}
        </>
      ) : <p className="text-xs text-secondary-text">This browser cannot scan QR codes. Type the code instead.</p>}
      {error && <p className="text-xs text-bright-red">{error}</p>}
      <div className="flex gap-2">
        <input value={manual} onChange={(e) => setManual(e.target.value)} placeholder="cla_… or clinova://anchor/…" className="min-w-0 flex-1 rounded-xl border border-cool-grey px-3 py-2 text-sm" />
        <button type="button" disabled={manual.trim().length < 8} onClick={() => { stop(); onCode(manual.trim()); }} className="rounded-full bg-cobalt-blue px-4 text-sm font-semibold text-pure-white disabled:opacity-40">Use</button>
      </div>
      <button type="button" onClick={() => { stop(); onCancel(); }} className="w-full text-sm text-secondary-text">Cancel</button>
    </div>
  );
}
