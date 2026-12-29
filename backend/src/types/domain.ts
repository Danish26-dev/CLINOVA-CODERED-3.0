// =====================================================================
// Operational domain model: hospitals, patients, appointments, patient
// journeys, escalations, and knowledge documents.
//
// These collections extend the Round 2 call-session/call-event model with
// the records a real receptionist workflow needs (tool calls act on these,
// not on the call session directly). Every record carries `hospitalId` and
// every read path filters by it — this is the hospital-isolation boundary.
// =====================================================================

export interface Hospital {
  hospitalId: string;
  name: string;
  phoneNumbers: string[];
  address: string | null;
  departments: string[];
  operatingHours: string | null;
  supportedLanguages: string[];
  /** The hospital's configured bookable slot template (HH:mm, 24h). This is
   *  the configured availability source — bookings are checked against it
   *  and against existing appointments in Firestore. */
  appointmentSlots: string[];
  /** ISO weekday numbers (1 = Monday ... 7 = Sunday) on which slots apply. */
  workingDays: number[];
  /** Verified escalation contact provided by the hospital. Null until the
   *  hospital supplies one — CLINOVA never invents an emergency number. */
  escalationContact: string | null;
  configurationStatus: "active" | "pending";
  createdAt: unknown;
  updatedAt: unknown;
}

export interface Patient {
  patientId: string;
  hospitalId: string;
  name: string | null;
  verifiedPhone: string; // E.164, the caller's verified number — identity anchor, never a caller-supplied name alone
  contactPreferences: Record<string, unknown>;
  createdAt: unknown;
  updatedAt: unknown;
}

export type AppointmentStatus = "booked" | "rescheduled" | "cancelled" | "completed";

export interface Appointment {
  appointmentId: string;
  hospitalId: string;
  patientId: string;
  departmentId: string;
  doctorId: string | null;
  appointmentDate: string; // YYYY-MM-DD
  appointmentTime: string; // HH:mm, 24h
  status: AppointmentStatus;
  /** Set when cancelled (patient app, Reception call, or staff). */
  cancelledAt?: string | null;
  cancelledBy?: "patient-app" | "reception-call" | "staff" | null;
  createdAt: unknown;
  updatedAt: unknown;
}

export type JourneyStage =
  | "initial-enquiry"
  | "identification"
  | "registration"
  | "appointment"
  | "arrival"
  | "consultation"
  | "diagnostics"
  | "billing"
  | "follow-up";

export interface PatientJourney {
  journeyId: string; // deterministic: `${hospitalId}_${patientId}`
  hospitalId: string;
  patientId: string;
  currentStage: JourneyStage;
  currentIntent: string | null;
  appointmentId: string | null;
  pendingTasks: string[];
  lastInteractionAt: unknown;
  journeyStatus: "active" | "closed";
  updatedAt: unknown;
  // ---- on-site journey (ARRIVA -> NAVIX -> CONSULTA -> SERVIX -> CONTINUA) ----
  activeAgent?: AirGent | null;
  arrival?: ArrivalState;
  navigation?: NavigationState | null;
  accessibility?: { wheelchairAccessible: boolean; avoidStairs: boolean };
  /** Spatial node the patient was last confirmed at (QR scan or staff check). */
  lastConfirmedNodeId?: string | null;
  agentTimeline?: AgentTimelineEntry[];
  /** SHA-256 of the patient navigation link token. The token itself is never stored. */
  navigationTokenHash?: string | null;
  navigationTokenExpiresAt?: string | null;
}

export type AirGent = "ARRIVA" | "NAVIX" | "CONSULTA" | "SERVIX" | "CONTINUA";

/** NEAR_HOSPITAL comes from a geofence signal and is never treated as
 *  arrival. CONFIRMED requires a QR anchor scan at an ARRIVA point or a
 *  staff check-in. */
export interface ArrivalState {
  status: "NOT_ARRIVED" | "NEAR_HOSPITAL" | "CONFIRMED";
  geofenceSource?: "DEVICE_GEOLOCATION" | "DEMO_SIMULATION" | "NOT_AVAILABLE" | null;
  geofenceAt?: string | null;
  confirmedBy?: "QR_ANCHOR" | "STAFF_CHECKIN" | "LAST4_BOOKING" | null;
  confirmedAt?: string | null;
  confirmedNodeId?: string | null;
}

export interface NavigationState {
  status: "ROUTED" | "COMPLETED" | "UNAVAILABLE";
  purpose: "CONSULTATION" | "DIAGNOSTICS" | "CHECKOUT";
  forAgent: AirGent; // who receives the patient at the destination
  buildingId: string | null;
  destinationId: string | null;
  destinationNodeId: string | null;
  destinationName: string;
  sourceNodeId: string | null;
  routeStatus: string; // spatial RouteStatus or a core reason code
  reason?: string | null;
  routeId?: string | null;
  mapVersion?: number | null;
  directions: Array<{ step: number; kind: string; text: string; distanceM: number | null }>;
  floorTransitions: Array<{ fromFloorId: string; toFloorId: string; traversal: string }>;
  knownWalkingDistanceMetres?: number | null;
  distanceMetres?: number | null;
  estimatedWalkingSeconds?: number | null;
  /** False when a segment (e.g. a lift ride) was never measured: totals are partial. */
  estimateComplete?: boolean;
  wheelchairAccessible: boolean;
  calculatedAt: string;
  completedAt?: string | null;
  completedBy?: "QR_ANCHOR" | "STAFF" | null;
}

/** A point in the AR session's floor frame (metres): origin = where the
 *  operator started at the ARRIVA spot, -z = the direction they faced. */
export type FloorPoint = [number, number, number];

/** On-site AirGent deployment recorded with the operator PWA. */
export interface AirgentDeployment {
  deploymentId: string;
  hospitalId: string;
  status: "DRAFT" | "ACTIVE" | "ARCHIVED";
  /** Department the recorded path leads to (matched to bookings). */
  destinationName: string | null;
  /** Entrance GPS from the operator's phone: centre of the hospital geofence. */
  gps: { lat: number; lng: number; accuracyM: number } | null;
  agents: Array<{ agent: AirGent; position: FloorPoint | null; pointIndex: number | null; hasPhoto: boolean }>;
  path: FloorPoint[];
  pathLengthM: number;
  /** How the path was recorded: ARCore ("ar") or steps + compass ("compass", phones without ARCore). */
  trackingMode?: "ar" | "compass";
  /** Generated by "Create demo path" in Command (not walked on site). */
  demo?: boolean;
  tokenHash: string | null;
  tokenExpiresAt: string | null;
  createdAt: unknown;
  updatedAt: unknown;
  deployedAt?: string | null;
}

export interface AgentTimelineEntry {
  agent: AirGent;
  action: string;
  at: string;
  detail?: string;
}

export type EscalationUrgency = "low" | "medium" | "high" | "emergency";
export type EscalationStatus = "open" | "acknowledged" | "resolved";

export interface Escalation {
  escalationId: string;
  hospitalId: string;
  callId: string | null;
  patientId: string | null;
  reason: string;
  urgency: EscalationUrgency;
  summary: string;
  status: EscalationStatus;
  assignedStaffId: string | null;
  createdAt: unknown;
  resolvedAt: unknown | null;
}

export interface KnowledgeDocument {
  documentId: string;
  hospitalId: string;
  title: string;
  category: string;
  content: string;
  source: string;
  approved: boolean;
  version: number;
  updatedAt: unknown;
}

export interface AuditLog {
  auditId: string;
  hospitalId: string;
  actor: string; // "vapi-tool:<toolName>" | "webhook" | "guard" | staff id
  action: string;
  entityType: string;
  entityId: string;
  timestamp: unknown;
  metadata: Record<string, unknown>;
}
