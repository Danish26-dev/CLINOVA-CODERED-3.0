import { z } from "zod";

const bool = (v: string | undefined, d = false) => (v === undefined || v === "" ? d : ["1", "true", "yes"].includes(v.toLowerCase()));

export interface Config {
  nodeEnv: string;
  port: number;
  version: string;
  projectId: string | undefined;
  /** "firestore" in production, "memory" for local development and tests. */
  persistence: "firestore" | "memory";
  storageBucket: string | undefined;
  /** "gcs" or "memory" (no local disk persistence is ever used). */
  objectStore: "gcs" | "memory";
  allowedOrigins: string[];
  /** Public base URL of the CLINOVA frontend, used to build mapping links. */
  frontendBaseUrl: string;
  sessionTtlMinutes: number;
  sessionMaxTtlMinutes: number;
  /** JSON array of { name, key, role, hospitalIds }. Comes from Secret Manager in production. */
  apiKeysJson: string | undefined;
  /** Enables a built-in development key. Refused when NODE_ENV=production. */
  devAuth: boolean;
  eventWebhookUrl: string | undefined;
  eventWebhookToken: string | undefined;
  /** HMAC-SHA256 secret used to sign webhook bodies. */
  eventWebhookSecret: string | undefined;
  maxUploadBytes: number;
  walkingSpeedMps: number;
  rateLimitPerMinute: number;
  /** Failed credential attempts per IP per minute before 429. */
  authFailureLimitPerMinute: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const nodeEnv = env.NODE_ENV || "development";
  const production = nodeEnv === "production";
  const persistence = (env.SPATIAL_PERSISTENCE || (production ? "firestore" : "memory")) as Config["persistence"];
  const objectStore = (env.SPATIAL_OBJECT_STORE || (production ? "gcs" : "memory")) as Config["objectStore"];
  z.enum(["firestore", "memory"]).parse(persistence);
  z.enum(["gcs", "memory"]).parse(objectStore);
  const devAuth = bool(env.SPATIAL_DEV_AUTH, !production);
  if (production && bool(env.SPATIAL_DEV_AUTH, false)) {
    throw new Error("SPATIAL_DEV_AUTH must not be enabled when NODE_ENV=production");
  }
  if (env.SPATIAL_EVENT_WEBHOOK_URL) {
    const u = new URL(env.SPATIAL_EVENT_WEBHOOK_URL);
    if (production && u.protocol !== "https:") throw new Error("SPATIAL_EVENT_WEBHOOK_URL must be https in production");
    if (production && !env.SPATIAL_EVENT_WEBHOOK_SECRET) throw new Error("SPATIAL_EVENT_WEBHOOK_SECRET is required when a webhook URL is set in production");
  }
  if (production && persistence === "memory") {
    throw new Error("SPATIAL_PERSISTENCE=memory is not allowed in production");
  }
  return {
    nodeEnv,
    port: Number(env.PORT) || 8080,
    version: env.SPATIAL_SERVICE_VERSION || "1.0.0",
    projectId: env.GOOGLE_CLOUD_PROJECT || env.FIREBASE_PROJECT_ID || undefined,
    persistence,
    storageBucket: env.FIREBASE_STORAGE_BUCKET || env.SPATIAL_STORAGE_BUCKET || undefined,
    objectStore,
    allowedOrigins: (env.CLINOVA_ALLOWED_ORIGINS || "http://localhost:5173")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    frontendBaseUrl: (env.CLINOVA_FRONTEND_BASE_URL || env.CLINOVA_ALLOWED_ORIGINS?.split(",")[0] || "http://localhost:5173").trim().replace(/\/$/, ""),
    sessionTtlMinutes: Number(env.MAPPING_SESSION_TTL_MINUTES) || 60,
    sessionMaxTtlMinutes: Number(env.MAPPING_SESSION_MAX_TTL_MINUTES) || 480,
    apiKeysJson: env.SPATIAL_API_KEYS,
    devAuth,
    eventWebhookUrl: env.SPATIAL_EVENT_WEBHOOK_URL || undefined,
    eventWebhookToken: env.SPATIAL_EVENT_WEBHOOK_TOKEN || undefined,
    eventWebhookSecret: env.SPATIAL_EVENT_WEBHOOK_SECRET || undefined,
    maxUploadBytes: Number(env.SPATIAL_MAX_UPLOAD_BYTES) || 8 * 1024 * 1024,
    walkingSpeedMps: Number(env.SPATIAL_WALKING_SPEED_MPS) || 1.2,
    rateLimitPerMinute: Number(env.SPATIAL_RATE_LIMIT_PER_MINUTE) || 300,
    authFailureLimitPerMinute: Number(env.SPATIAL_AUTH_FAILURE_LIMIT_PER_MINUTE) || 20,
  };
}
