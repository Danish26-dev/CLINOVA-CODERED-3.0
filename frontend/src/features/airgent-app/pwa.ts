// PWA helpers for the /app pages: manifest + service worker (scope /app/),
// notifications, speech and vibration.

let registration: ServiceWorkerRegistration | null = null;

export function setupPwa(): void {
  const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
  if (link && !link.href.endsWith("/clinova-app.webmanifest")) link.href = "/clinova-app.webmanifest";
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker
      .register("/app-sw.js", { scope: "/app/" })
      .then((r) => (registration = r))
      .catch(() => undefined);
  }
}

export function notificationsState(): NotificationPermission | "unsupported" {
  return "Notification" in window ? Notification.permission : "unsupported";
}

export async function enableNotifications(): Promise<NotificationPermission | "unsupported"> {
  if (!("Notification" in window)) return "unsupported";
  return Notification.requestPermission();
}

/** System notification (via the service worker on Android) plus vibration. */
export async function notify(title: string, body: string, tag: string): Promise<void> {
  navigator.vibrate?.([120, 60, 120]);
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    const reg = registration ?? (await navigator.serviceWorker?.getRegistration("/app/"));
    if (reg) await reg.showNotification(title, { body, tag, icon: "/app-icon.svg", badge: "/app-icon.svg" });
    else new Notification(title, { body, tag, icon: "/app-icon.svg" });
  } catch {
    /* notification not allowed in this context: vibration + in-app message still happen */
  }
}

export function speak(text: string): void {
  try {
    if (!("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 1;
    u.pitch = 1.1;
    window.speechSynthesis.speak(u);
  } catch {
    /* speech unavailable */
  }
}

/** Distance in metres between two GPS points (haversine). */
export function gpsDistanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Resize a photo so it uploads quickly and fits the server limit. */
export async function compressPhoto(file: File, maxSide = 1280): Promise<Blob> {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
  for (const q of [0.75, 0.6, 0.45]) {
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", q));
    if (blob && blob.size < 850_000) return blob;
  }
  throw new Error("Could not make the photo small enough. Try another photo.");
}

/** True when running as the installed home-screen app (not a Chrome tab). */
export function isInstalledApp(): boolean {
  return window.matchMedia?.("(display-mode: standalone)").matches || window.matchMedia?.("(display-mode: fullscreen)").matches || false;
}

/** Android intent link that opens the current page in a normal Chrome tab. */
export function openInChromeHref(): string {
  const u = new URL(window.location.href);
  return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=https;package=com.android.chrome;end`;
}

/** Speak and resolve when finished (or after a timeout if the phone has no voice). */
export function speakAsync(text: string): Promise<void> {
  return new Promise((resolve) => {
    const fallback = setTimeout(resolve, Math.min(12000, 900 + text.length * 70));
    try {
      if (!("speechSynthesis" in window)) return;
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 1;
      u.pitch = 1.1;
      u.onend = u.onerror = () => {
        clearTimeout(fallback);
        resolve();
      };
      window.speechSynthesis.speak(u);
    } catch {
      /* fallback timer resolves */
    }
  });
}

export function stopSpeaking(): void {
  try {
    window.speechSynthesis?.cancel();
  } catch {
    /* ignore */
  }
}

type Recognition = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
};

export function voiceInputSupported(): boolean {
  const w = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  return !!(w.SpeechRecognition || w.webkitSpeechRecognition);
}

/** Listen once (Chrome on Android uses Google speech). Resolves with what was
 *  heard (all alternatives, lower-case), or [] on silence / error. */
export function listenOnce(timeoutMs = 7000): { result: Promise<string[]>; cancel: () => void } {
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  if (!Ctor) return { result: Promise.resolve([]), cancel: () => undefined };
  const rec = new Ctor();
  rec.lang = navigator.language || "en-IN";
  rec.interimResults = false;
  rec.maxAlternatives = 4;
  rec.continuous = false;
  let done = false;
  let timer: ReturnType<typeof setTimeout>;
  const result = new Promise<string[]>((resolve) => {
    const finish = (v: string[]) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        rec.abort();
      } catch {
        /* ignore */
      }
      resolve(v);
    };
    rec.onresult = (e) => {
      const alts: string[] = [];
      for (let i = 0; i < e.results.length; i++) for (let j = 0; j < e.results[i].length; j++) alts.push(e.results[i][j].transcript.toLowerCase());
      finish(alts);
    };
    rec.onerror = () => finish([]);
    rec.onend = () => finish([]);
    timer = setTimeout(() => finish([]), timeoutMs);
    try {
      rec.start();
    } catch {
      finish([]);
    }
  });
  return {
    result,
    cancel: () => {
      done = true;
      clearTimeout(timer);
      try {
        rec.abort();
      } catch {
        /* ignore */
      }
    },
  };
}
