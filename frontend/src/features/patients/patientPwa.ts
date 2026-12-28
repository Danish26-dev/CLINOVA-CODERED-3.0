import { useEffect } from "react";

/** Makes the patient app installable ("Add to Home screen" → CLINOVA Patient):
 *  swaps in its manifest and registers its service worker (scope /patient/). */
export function usePatientPwa(active = true): void {
  useEffect(() => {
    if (!active) return;
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    const previous = link?.getAttribute("href") ?? null;
    if (link) link.href = "/clinova-patient.webmanifest";
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/patient-sw.js", { scope: "/patient/" }).catch(() => undefined);
    return () => {
      if (link && previous) link.setAttribute("href", previous);
    };
  }, [active]);
}
