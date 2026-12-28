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
