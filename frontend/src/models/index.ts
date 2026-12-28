// =====================================================================
// CLINOVA FRONTEND DATA MODEL
// Shared TypeScript interfaces for the whole application. This is a
// frontend-only prototype: every entity here is populated by mock
// adapters (src/services/mock) and persisted to localStorage, never
// to a real backend. Nothing in this file implies a live database.
// =====================================================================

export type ID = string;

export type DataProvenance =
  | "publicly-discovered"
  | "administrator-confirmed"
  | "manually-entered"
  | "not-available";

export type FacilityType =
  | "single-doctor-clinic"
  | "multi-doctor-clinic"
  | "specialty-clinic"
  | "diagnostic-centre"
  | "multi-specialty-hospital";

export interface GeoCoordinates {
  lat: number;
  lng: number;
}

export interface OperatingHours {
  /** 24h "HH:mm" format */
  opens: string;
  closes: string;
  days: ("mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun")[];
}

export interface Doctor {
  id: ID;
  name: string;
  specialty: string;
  departmentId: ID;
  provenance: DataProvenance;
}

export interface Department {
  id: ID;
  name: string;
  floorId?: ID;
  provenance: DataProvenance;
}

export interface Floor {
  id: ID;
  buildingId: ID;
  name: string;
  level: number;
  description?: string;
  /** data URL or object URL of an uploaded floor-plan image, kept in-browser only */
  floorPlanImage?: string;
  dimensions?: { widthMeters: number; heightMeters: number };
}

export interface Building {
  id: ID;
  hospitalId: ID;
  name: string;
  floors: Floor[];
}

export type SpatialZoneType =
  | "entrance"
  | "reception"
  | "waiting-area"
  | "consultation-room"
  | "diagnostics"
  | "laboratory"
  | "pharmacy"
  | "billing"
  | "washroom"
  | "exit"
  | "lift"
  | "stairs"
  | "corridor"
  | "restricted"
  | "custom";

export interface SpatialNode {
  id: ID;
  floorId: ID;
  /** position as a fraction (0-1) of the floor-plan image width/height */
  x: number;
  y: number;
  label: string;
  type: SpatialZoneType;
  assignedAgentId?: ID;
  accessible?: boolean;
  restricted?: boolean;
}

export interface SpatialRoute {
  id: ID;
  floorId: ID;
  fromNodeId: ID;
  toNodeId: ID;
  /** true if this edge connects two different floors (e.g. via a lift node) */
  crossFloor?: boolean;
  accessible?: boolean;
}

export interface SpatialZone {
  id: ID;
  buildingId: ID;
  floorId: ID;
  name: string;
  type: SpatialZoneType;
}

export type AirGentId = "arriva" | "navix" | "consulta" | "servix" | "continua";

export type AirGentConfigStatus = "not-configured" | "partially-configured" | "configured";

export interface AirGentDeployment {
  agentId: AirGentId;
  hospitalId: ID;
  enabled: boolean;
  assignedDepartmentIds: ID[];
  assignedZoneIds: ID[];
  operatingHours: OperatingHours;
  supportedLanguages: Language[];
  escalationContactId?: ID;
  status: AirGentConfigStatus;
}

export type Language = "en" | "hi" | "kn";

export type IntegrationStatus =
  | "configured-in-vapi"
  | "frontend-preview"
  | "backend-connection-pending"
  | "live-events-unavailable";

export interface ReceptionConfiguration {
  hospitalId: ID;
  identityName: string;
  greeting: string;
  supportedLanguages: Language[];
  operatingHours: OperatingHours;
  escalationContactId?: ID;
  communicationChannels: ("voice" | "whatsapp" | "sms")[];
  vapiAssistantId?: string;
  importedPhoneNumber?: string;
  assistantDisplayName?: string;
  integrationStatus: IntegrationStatus;
}

export interface Hospital {
  id: ID; // e.g. "CLN-HOSP-0001"
  name: string;
  facilityType: FacilityType;
  address: string;
  coordinates?: GeoCoordinates;
  phone?: string;
  website?: string;
  operatingHours?: OperatingHours;
  departments: Department[];
  doctors: Doctor[];
  buildingCount: number;
  floorCount: number;
  provenance: DataProvenance;
  createdAt: string;
  onboardingComplete: boolean;
}

export type JourneyStageKey =
  | "registration"
  | "arrival"
  | "check-in"
  | "consultation"
  | "diagnostics"
  | "billing"
  | "follow-up";

export type JourneyStageStatus = "completed" | "active" | "pending" | "escalated" | "not-applicable";

export interface PatientJourneyStage {
  key: JourneyStageKey;
  status: JourneyStageStatus;
  timestamp?: string;
  responsibleAgentId?: AirGentId;
  pendingAction?: string;
  nextDestinationNodeId?: ID;
}

export interface Patient {
  id: ID;
  hospitalId: ID;
  displayName: string;
  /** verified mobile number is the real identity key; name is never sufficient alone */
  verifiedMobileNumber: string;
  appointmentIds: ID[];
}

export interface Appointment {
  id: ID;
  hospitalId: ID;
  patientId: ID;
  doctorId: ID;
  departmentId: ID;
  date: string;
  time: string;
  status: "scheduled" | "rescheduled" | "cancelled" | "completed";
}

export interface PatientJourney {
  id: ID;
  hospitalId: ID;
  patientId: ID;
  appointmentId?: ID;
  stages: PatientJourneyStage[];
  currentStageKey: JourneyStageKey;
  createdAt: string;
  updatedAt: string;
}

export type CallSource = "VAPI" | "SIMULATOR";
export type CallStatus =
  | "incoming"
  | "ringing"
  | "answered"
  | "assistant-speaking"
  | "active"
  | "completed"
  | "failed"
  | "no-answer";

export interface CallEvent {
  id: ID;
  callSessionId: ID;
  hospitalId: ID;
  eventType:
    | "incoming-call-detected"
    | "reception-activated"
    | "call-connected"
    | "caller-speech"
    | "assistant-response"
    | "tool-execution"
    | "escalation-requested"
    | "call-disconnected";
  timestamp: string;
  metadata?: Record<string, string>;
}

export interface CallSession {
  id: ID;
  hospitalId: ID;
  callSid: string;
  /** masked, e.g. "+91 9XXX XXX 412" — never store/display the full number in UI */
  fromMasked: string;
  to: string;
  startedAt: string;
  answeredAt?: string;
  endedAt?: string;
  durationSeconds?: number;
  status: CallStatus;
  source: CallSource;
  transcript: { speaker: "caller" | "assistant"; text: string; timestamp: string }[];
  eventHistory: CallEvent[];
}

export type EscalationUrgency = "low" | "medium" | "high";
export type EscalationStatus = "open" | "assigned" | "resolved";

export interface Escalation {
  id: ID;
  hospitalId: ID;
  relatedCallSessionId?: ID;
  relatedJourneyId?: ID;
  reason: string;
  urgency: EscalationUrgency;
  timestamp: string;
  assignedStaffId?: ID;
  status: EscalationStatus;
}

export interface StaffMember {
  id: ID;
  hospitalId: ID;
  name: string;
  role: string;
  departmentId?: ID;
  contact: string;
  available: boolean;
  escalationResponsibility: boolean;
}

export interface MappingSession {
  token: string;
  hospitalId: ID;
  buildingId: ID;
  floorId: ID;
  expiresAt: string;
  status: "pending" | "active" | "submitted" | "expired";
}

export interface SpatialReadiness {
  score: number; // 0-100, derived from actual validation checks
  checks: {
    label: string;
    passed: boolean;
  }[];
}
