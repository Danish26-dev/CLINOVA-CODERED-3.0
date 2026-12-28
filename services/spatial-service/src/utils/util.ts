import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";

export const newId = (prefix: string) => `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
export const nowIso = () => new Date().toISOString();
export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function log(severity: "INFO" | "WARNING" | "ERROR", message: string, fields: Record<string, unknown> = {}): void {
  if (process.env.SPATIAL_LOG_LEVEL === "silent") return;
  // Cloud Logging parses single-line JSON with `severity` and `message`.
  const line = JSON.stringify({ severity, message, service: "clinova-spatial-service", time: nowIso(), ...fields });
  (severity === "ERROR" ? console.error : console.log)(line);
}
