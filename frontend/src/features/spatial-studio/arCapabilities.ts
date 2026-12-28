// Capability detection for the AR Pencil. Pure and injectable so it can be tested without a browser.

export type MappingMode = "WEBXR_AR" | "FLOOR_PLAN";

export interface CapabilityReport {
  secureContext: boolean;
  camera: boolean;
  webxr: boolean;
  immersiveAr: boolean;
  qrScan: boolean;
  geolocation: boolean;
  /** The authoring mode the device can actually do. Never WEBXR_AR unless immersive-ar is confirmed. */
  mode: MappingMode;
  /** Plain-language reasons, shown to the administrator. */
  notes: string[];
}

export interface CapabilityEnv {
  isSecureContext?: boolean;
  navigator?: {
    mediaDevices?: { getUserMedia?: unknown };
    geolocation?: unknown;
    xr?: { isSessionSupported?: (mode: string) => Promise<boolean> };
    userAgent?: string;
  };
  BarcodeDetector?: unknown;
}

export async function detectCapabilities(env: CapabilityEnv): Promise<CapabilityReport> {
  const nav = env.navigator ?? {};
  const secureContext = env.isSecureContext === true;
  const camera = !!nav.mediaDevices?.getUserMedia;
  const webxr = !!nav.xr && typeof nav.xr.isSessionSupported === "function";
  const notes: string[] = [];

  let immersiveAr = false;
  if (!secureContext) notes.push("This page is not served over HTTPS, so camera and AR are blocked by the browser.");
  else if (!webxr) {
    const ios = /iPhone|iPad|iPod/.test(nav.userAgent ?? "");
    notes.push(ios ? "iPhone and iPad browsers do not support WebXR augmented reality." : "This browser does not support WebXR. Chrome on an ARCore Android phone does.");
  } else {
    try {
      immersiveAr = (await nav.xr!.isSessionSupported!("immersive-ar")) === true;
    } catch {
      immersiveAr = false;
    }
    if (!immersiveAr) notes.push("WebXR is present but this device does not offer immersive AR.");
  }

  const mode: MappingMode = secureContext && immersiveAr ? "WEBXR_AR" : "FLOOR_PLAN";
  if (mode === "FLOOR_PLAN") notes.push("Using floor plan mode: you place points on a floor-relative plan. This is not augmented reality and it is not tracked in 3D.");
  if (!camera) notes.push("No camera access is available. Photos can still be added from the photo library.");

  return { secureContext, camera, webxr, immersiveAr, qrScan: !!env.BarcodeDetector, geolocation: !!nav.geolocation, mode, notes };
}

export const browserEnv = (): CapabilityEnv => ({
  isSecureContext: window.isSecureContext,
  navigator: navigator as unknown as CapabilityEnv["navigator"],
  BarcodeDetector: (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector,
});
