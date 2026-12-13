// =====================================================================
// CLINOVA DEMONSTRATION SEED DATA
// One fictional multi-specialty hospital, fully populated, used to drive
// every screen in DEMO MODE. All names, numbers and IDs are fictional.
// =====================================================================

import type {
  Hospital,
  Department,
  Doctor,
  Building,
  AirGentDeployment,
  ReceptionConfiguration,
  Patient,
  Appointment,
  PatientJourney,
  StaffMember,
  SpatialNode,
  SpatialRoute,
} from "../../models";

export const DEMO_HOSPITAL_ID = "CLN-HOSP-0001";

const departments: Department[] = [
  { id: "dept-opd", name: "General OPD", provenance: "administrator-confirmed" },
  { id: "dept-cardiology", name: "Cardiology", provenance: "administrator-confirmed" },
  { id: "dept-ortho", name: "Orthopaedics", provenance: "administrator-confirmed" },
  { id: "dept-radiology", name: "Radiology & Imaging", provenance: "administrator-confirmed" },
  { id: "dept-lab", name: "Laboratory", provenance: "administrator-confirmed" },
  { id: "dept-pharmacy", name: "Pharmacy", provenance: "administrator-confirmed" },
  { id: "dept-billing", name: "Billing", provenance: "administrator-confirmed" },
];

const doctors: Doctor[] = [
  { id: "doc-1", name: "Dr. Anjali Rao", specialty: "Cardiology", departmentId: "dept-cardiology", provenance: "administrator-confirmed" },
  { id: "doc-2", name: "Dr. Suresh Nair", specialty: "Orthopaedics", departmentId: "dept-ortho", provenance: "administrator-confirmed" },
  { id: "doc-3", name: "Dr. Priya Menon", specialty: "General Medicine", departmentId: "dept-opd", provenance: "administrator-confirmed" },
  { id: "doc-4", name: "Dr. Arjun Iyer", specialty: "Radiology", departmentId: "dept-radiology", provenance: "administrator-confirmed" },
];

export const DEMO_DEPARTMENTS = departments;
export const DEMO_DOCTORS = doctors;

export const DEMO_HOSPITAL: Hospital = {
  id: DEMO_HOSPITAL_ID,
  name: "Sanjeevani Multi-Specialty Hospital",
  facilityType: "multi-specialty-hospital",
  address: "14 MG Road, Bengaluru, Karnataka 560001",
  coordinates: { lat: 12.9759, lng: 77.6063 },
  phone: "+91 80 4567 8901",
  website: "https://sanjeevani-demo.example.org",
  operatingHours: { opens: "08:00", closes: "20:00", days: ["mon", "tue", "wed", "thu", "fri", "sat"] },
  departments,
  doctors,
  buildingCount: 1,
  floorCount: 3,
  provenance: "administrator-confirmed",
  createdAt: "2026-12-01T09:00:00.000Z",
  onboardingComplete: true,
};

export const DEMO_CLINIC_ID = "CLN-HOSP-0002";

export const DEMO_CLINIC: Hospital = {
  id: DEMO_CLINIC_ID,
  name: "Dr. Verma's Family Clinic",
  facilityType: "single-doctor-clinic",
  address: "22 Residency Road, Bengaluru, Karnataka 560025",
  coordinates: { lat: 12.9716, lng: 77.6101 },
  phone: "+91 80 2345 6789",
  departments: [{ id: "dept-clinic-general", name: "General Practice", provenance: "administrator-confirmed" }],
  doctors: [{ id: "doc-clinic-1", name: "Dr. Kavita Verma", specialty: "General Practice", departmentId: "dept-clinic-general", provenance: "administrator-confirmed" }],
  buildingCount: 1,
  floorCount: 1,
  provenance: "administrator-confirmed",
  createdAt: "2026-12-05T09:00:00.000Z",
  onboardingComplete: true,
};

export const DEMO_BUILDING: Building = {
  id: "bld-1",
  hospitalId: DEMO_HOSPITAL_ID,
  name: "Main Building",
  floors: [
    { id: "floor-ground", buildingId: "bld-1", name: "Ground Floor", level: 0, description: "Entrance, reception, pharmacy, billing" },
    { id: "floor-1", buildingId: "bld-1", name: "Floor 1", level: 1, description: "OPD, consultation rooms" },
    { id: "floor-2", buildingId: "bld-1", name: "Floor 2", level: 2, description: "Diagnostics, radiology, laboratory" },
  ],
};

// spatial nodes/routes for the demo building — consumed by both Spatial Studio
// and the Journey Atlas 3D preview via the same adapter.
export const DEMO_SPATIAL_NODES: SpatialNode[] = [
  { id: "node-entrance", floorId: "floor-ground", x: 0.1, y: 0.5, label: "Main Entrance", type: "entrance" },
  { id: "node-reception", floorId: "floor-ground", x: 0.3, y: 0.5, label: "Reception", type: "reception", assignedAgentId: "arriva" },
  { id: "node-pharmacy", floorId: "floor-ground", x: 0.5, y: 0.25, label: "Pharmacy", type: "pharmacy", assignedAgentId: "servix" },
  { id: "node-billing", floorId: "floor-ground", x: 0.5, y: 0.75, label: "Billing", type: "billing", assignedAgentId: "continua" },
  { id: "node-lift-g", floorId: "floor-ground", x: 0.7, y: 0.5, label: "Lift Lobby", type: "lift" },
  { id: "node-lift-1", floorId: "floor-1", x: 0.7, y: 0.5, label: "Lift Lobby", type: "lift" },
  { id: "node-waiting-1", floorId: "floor-1", x: 0.3, y: 0.5, label: "OPD Waiting Area", type: "waiting-area", assignedAgentId: "consulta" },
  { id: "node-consult-1", floorId: "floor-1", x: 0.1, y: 0.3, label: "Consultation Room 1", type: "consultation-room" },
  { id: "node-consult-2", floorId: "floor-1", x: 0.1, y: 0.7, label: "Consultation Room 2", type: "consultation-room" },
  { id: "node-lift-2", floorId: "floor-2", x: 0.7, y: 0.5, label: "Lift Lobby", type: "lift" },
  { id: "node-radiology", floorId: "floor-2", x: 0.3, y: 0.3, label: "Radiology", type: "diagnostics", assignedAgentId: "servix" },
  { id: "node-lab", floorId: "floor-2", x: 0.3, y: 0.7, label: "Laboratory", type: "laboratory", assignedAgentId: "servix" },
];

export const DEMO_SPATIAL_ROUTES: SpatialRoute[] = [
  { id: "r1", floorId: "floor-ground", fromNodeId: "node-entrance", toNodeId: "node-reception" },
  { id: "r2", floorId: "floor-ground", fromNodeId: "node-reception", toNodeId: "node-pharmacy" },
  { id: "r3", floorId: "floor-ground", fromNodeId: "node-reception", toNodeId: "node-billing" },
  { id: "r4", floorId: "floor-ground", fromNodeId: "node-reception", toNodeId: "node-lift-g" },
  { id: "r5", floorId: "floor-ground", fromNodeId: "node-lift-g", toNodeId: "node-lift-1", crossFloor: true },
  { id: "r6", floorId: "floor-1", fromNodeId: "node-lift-1", toNodeId: "node-waiting-1" },
  { id: "r7", floorId: "floor-1", fromNodeId: "node-waiting-1", toNodeId: "node-consult-1" },
  { id: "r8", floorId: "floor-1", fromNodeId: "node-waiting-1", toNodeId: "node-consult-2" },
  { id: "r9", floorId: "floor-1", fromNodeId: "node-lift-1", toNodeId: "node-lift-2", crossFloor: true },
  { id: "r10", floorId: "floor-2", fromNodeId: "node-lift-2", toNodeId: "node-radiology" },
  { id: "r11", floorId: "floor-2", fromNodeId: "node-lift-2", toNodeId: "node-lab" },
];

const defaultHours = { opens: "08:00", closes: "20:00", days: ["mon", "tue", "wed", "thu", "fri", "sat"] as const };

export const DEMO_AIRGENT_DEPLOYMENTS: AirGentDeployment[] = [
  { agentId: "arriva", hospitalId: DEMO_HOSPITAL_ID, enabled: true, assignedDepartmentIds: ["dept-opd"], assignedZoneIds: ["node-reception"], operatingHours: { ...defaultHours, days: [...defaultHours.days] }, supportedLanguages: ["en", "hi", "kn"], status: "configured" },
  { agentId: "navix", hospitalId: DEMO_HOSPITAL_ID, enabled: true, assignedDepartmentIds: [], assignedZoneIds: ["node-lift-g", "node-lift-1", "node-lift-2"], operatingHours: { ...defaultHours, days: [...defaultHours.days] }, supportedLanguages: ["en", "hi", "kn"], status: "configured" },
  { agentId: "consulta", hospitalId: DEMO_HOSPITAL_ID, enabled: true, assignedDepartmentIds: ["dept-opd", "dept-cardiology", "dept-ortho"], assignedZoneIds: ["node-waiting-1"], operatingHours: { ...defaultHours, days: [...defaultHours.days] }, supportedLanguages: ["en", "hi"], status: "configured" },
  { agentId: "servix", hospitalId: DEMO_HOSPITAL_ID, enabled: true, assignedDepartmentIds: ["dept-radiology", "dept-lab", "dept-pharmacy"], assignedZoneIds: ["node-radiology", "node-lab", "node-pharmacy"], operatingHours: { ...defaultHours, days: [...defaultHours.days] }, supportedLanguages: ["en"], status: "configured" },
  { agentId: "continua", hospitalId: DEMO_HOSPITAL_ID, enabled: true, assignedDepartmentIds: ["dept-billing"], assignedZoneIds: ["node-billing"], operatingHours: { ...defaultHours, days: [...defaultHours.days] }, supportedLanguages: ["en", "hi"], status: "configured" },
];

export const DEMO_RECEPTION_CONFIG: ReceptionConfiguration = {
  hospitalId: DEMO_HOSPITAL_ID,
  identityName: "CLINOVA Reception — Sanjeevani",
  greeting: "Thank you for calling Sanjeevani Multi-Specialty Hospital. How can I help you today?",
  supportedLanguages: ["en", "hi", "kn"],
  operatingHours: { ...defaultHours, days: [...defaultHours.days] },
  communicationChannels: ["voice"],
  vapiAssistantId: "",
  importedPhoneNumber: "",
  assistantDisplayName: "CLINOVA Reception",
  integrationStatus: "frontend-preview",
};

export const DEMO_PATIENTS: Patient[] = [
  { id: "pat-1", hospitalId: DEMO_HOSPITAL_ID, displayName: "Meera Kulkarni", verifiedMobileNumber: "+91 98XXXXXX12", appointmentIds: ["apt-1"] },
  { id: "pat-2", hospitalId: DEMO_HOSPITAL_ID, displayName: "Arjun Desai", verifiedMobileNumber: "+91 97XXXXXX45", appointmentIds: ["apt-2"] },
  { id: "pat-3", hospitalId: DEMO_HOSPITAL_ID, displayName: "Ananya Reddy", verifiedMobileNumber: "+91 99XXXXXX78", appointmentIds: ["apt-3"] },
];

export const DEMO_APPOINTMENTS: Appointment[] = [
  { id: "apt-1", hospitalId: DEMO_HOSPITAL_ID, patientId: "pat-1", doctorId: "doc-1", departmentId: "dept-cardiology", date: "2026-12-14", time: "10:30", status: "scheduled" },
  { id: "apt-2", hospitalId: DEMO_HOSPITAL_ID, patientId: "pat-2", doctorId: "doc-2", departmentId: "dept-ortho", date: "2026-12-14", time: "11:15", status: "scheduled" },
  { id: "apt-3", hospitalId: DEMO_HOSPITAL_ID, patientId: "pat-3", doctorId: "doc-3", departmentId: "dept-opd", date: "2026-12-14", time: "09:45", status: "completed" },
];

export const DEMO_JOURNEYS: PatientJourney[] = [
  {
    id: "journey-1",
    hospitalId: DEMO_HOSPITAL_ID,
    patientId: "pat-1",
    appointmentId: "apt-1",
    currentStageKey: "consultation",
    createdAt: "2026-12-14T09:50:00.000Z",
    updatedAt: "2026-12-14T10:35:00.000Z",
    stages: [
      { key: "registration", status: "completed", timestamp: "2026-12-14T09:50:00.000Z", responsibleAgentId: "arriva" },
      { key: "arrival", status: "completed", timestamp: "2026-12-14T10:00:00.000Z", responsibleAgentId: "arriva" },
      { key: "check-in", status: "completed", timestamp: "2026-12-14T10:05:00.000Z", responsibleAgentId: "navix" },
      { key: "consultation", status: "active", timestamp: "2026-12-14T10:35:00.000Z", responsibleAgentId: "consulta", pendingAction: "Waiting to be called in by Dr. Rao" },
      { key: "diagnostics", status: "pending", responsibleAgentId: "servix" },
      { key: "billing", status: "pending", responsibleAgentId: "continua" },
      { key: "follow-up", status: "pending", responsibleAgentId: "continua" },
    ],
  },
  {
    id: "journey-2",
    hospitalId: DEMO_HOSPITAL_ID,
    patientId: "pat-2",
    appointmentId: "apt-2",
    currentStageKey: "diagnostics",
    createdAt: "2026-12-14T10:30:00.000Z",
    updatedAt: "2026-12-14T11:40:00.000Z",
    stages: [
      { key: "registration", status: "completed", timestamp: "2026-12-14T10:30:00.000Z", responsibleAgentId: "arriva" },
      { key: "arrival", status: "completed", timestamp: "2026-12-14T11:10:00.000Z", responsibleAgentId: "arriva" },
      { key: "check-in", status: "completed", timestamp: "2026-12-14T11:12:00.000Z", responsibleAgentId: "navix" },
      { key: "consultation", status: "completed", timestamp: "2026-12-14T11:30:00.000Z", responsibleAgentId: "consulta" },
      { key: "diagnostics", status: "active", timestamp: "2026-12-14T11:40:00.000Z", responsibleAgentId: "servix", pendingAction: "X-ray in progress, Radiology" },
      { key: "billing", status: "pending", responsibleAgentId: "continua" },
      { key: "follow-up", status: "pending", responsibleAgentId: "continua" },
    ],
  },
  {
    id: "journey-3",
    hospitalId: DEMO_HOSPITAL_ID,
    patientId: "pat-3",
    appointmentId: "apt-3",
    currentStageKey: "follow-up",
    createdAt: "2026-12-14T09:30:00.000Z",
    updatedAt: "2026-12-14T10:20:00.000Z",
    stages: [
      { key: "registration", status: "completed", timestamp: "2026-12-14T09:30:00.000Z", responsibleAgentId: "arriva" },
      { key: "arrival", status: "completed", timestamp: "2026-12-14T09:40:00.000Z", responsibleAgentId: "arriva" },
      { key: "check-in", status: "completed", timestamp: "2026-12-14T09:42:00.000Z", responsibleAgentId: "navix" },
      { key: "consultation", status: "completed", timestamp: "2026-12-14T09:55:00.000Z", responsibleAgentId: "consulta" },
      { key: "diagnostics", status: "not-applicable" },
      { key: "billing", status: "completed", timestamp: "2026-12-14T10:10:00.000Z", responsibleAgentId: "continua" },
      { key: "follow-up", status: "active", timestamp: "2026-12-14T10:20:00.000Z", responsibleAgentId: "continua", pendingAction: "Follow-up call scheduled in 7 days" },
    ],
  },
];

export const DEMO_STAFF: StaffMember[] = [
  { id: "staff-1", hospitalId: DEMO_HOSPITAL_ID, name: "Rekha Pillai", role: "Front Desk Supervisor", departmentId: "dept-opd", contact: "+91 98XXXXXX01", available: true, escalationResponsibility: true },
  { id: "staff-2", hospitalId: DEMO_HOSPITAL_ID, name: "Vikram Shetty", role: "Duty Nurse", departmentId: "dept-cardiology", contact: "+91 98XXXXXX02", available: true, escalationResponsibility: true },
  { id: "staff-3", hospitalId: DEMO_HOSPITAL_ID, name: "Fatima Sheikh", role: "Billing Officer", departmentId: "dept-billing", contact: "+91 98XXXXXX03", available: false, escalationResponsibility: false },
];
