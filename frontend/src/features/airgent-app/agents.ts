export type AirGent = "ARRIVA" | "NAVIX" | "CONSULTA" | "SERVIX" | "CONTINUA";

export const AGENTS: AirGent[] = ["ARRIVA", "NAVIX", "CONSULTA", "SERVIX", "CONTINUA"];

export const AGENT_COLOR: Record<AirGent, string> = {
  ARRIVA: "#14B8A6",
  NAVIX: "#255DCE",
  CONSULTA: "#8B5CF6",
  SERVIX: "#F59E0B",
  CONTINUA: "#EC4899",
};

export const AGENT_ROLE: Record<AirGent, string> = {
  ARRIVA: "Arrival & check-in",
  NAVIX: "Navigation",
  CONSULTA: "Consultation",
  SERVIX: "Tests & services",
  CONTINUA: "Billing & follow-up",
};

/** 200 inches. */
export const AGENT_RADIUS_M = 5.08;

export type FloorPoint = [number, number, number];
/** "ar": ARCore camera tracking. "compass": steps + compass, for phones without ARCore. */
export type TrackingMode = "ar" | "compass";

export interface Deployment {
  deploymentId: string;
  hospitalId: string;
  status: "DRAFT" | "ACTIVE" | "ARCHIVED";
  destinationName: string | null;
  gps: { lat: number; lng: number; accuracyM: number } | null;
  agents: Array<{ agent: AirGent; position: FloorPoint | null; pointIndex: number | null; hasPhoto: boolean }>;
  path: FloorPoint[];
  pathLengthM: number;
  trackingMode?: TrackingMode;
  deployedAt?: string | null;
}
