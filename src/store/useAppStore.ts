import { create } from "zustand";
import { loadJSON, saveJSON, clearAll } from "../services/persistence";
import {
  DEMO_HOSPITAL,
  DEMO_CLINIC,
  DEMO_AIRGENT_DEPLOYMENTS,
  DEMO_RECEPTION_CONFIG,
  DEMO_PATIENTS,
  DEMO_APPOINTMENTS,
  DEMO_JOURNEYS,
  DEMO_STAFF,
} from "../data/demo/seed";
import type {
  Hospital,
  AirGentDeployment,
  ReceptionConfiguration,
  Patient,
  Appointment,
  PatientJourney,
  StaffMember,
  Escalation,
} from "../models";

export type UserRole = "hospital" | "patient" | null;

export interface Session {
  role: UserRole;
  email: string | null;
  demoMode: boolean;
  activeHospitalId: string | null;
  activePatientId: string | null;
}

interface AppState {
  session: Session;
  hospitals: Hospital[];
  airGentDeployments: AirGentDeployment[];
  receptionConfigs: ReceptionConfiguration[];
  patients: Patient[];
  appointments: Appointment[];
  journeys: PatientJourney[];
  staff: StaffMember[];
  escalations: Escalation[];

  // session actions
  loginAs: (role: UserRole, email: string) => void;
  logout: () => void;
  setActiveHospital: (hospitalId: string | null) => void;
  setActivePatient: (patientId: string | null) => void;

  // onboarding mutation helpers
  upsertHospital: (hospital: Hospital) => void;
  upsertReceptionConfig: (config: ReceptionConfiguration) => void;
  upsertAirGentDeployment: (deployment: AirGentDeployment) => void;

  // demo
  resetDemoData: () => void;
}

const SESSION_KEY = "session";
const HOSPITALS_KEY = "hospitals";
const AIRGENTS_KEY = "airgent-deployments";
const RECEPTION_KEY = "reception-configs";
const PATIENTS_KEY = "patients";
const APPOINTMENTS_KEY = "appointments";
const JOURNEYS_KEY = "journeys";
const STAFF_KEY = "staff";
const ESCALATIONS_KEY = "escalations";

const defaultSession: Session = {
  role: null,
  email: null,
  demoMode: true,
  activeHospitalId: null,
  activePatientId: null,
};

function seedDefaults() {
  return {
    hospitals: [DEMO_HOSPITAL, DEMO_CLINIC],
    airGentDeployments: DEMO_AIRGENT_DEPLOYMENTS,
    receptionConfigs: [DEMO_RECEPTION_CONFIG],
    patients: DEMO_PATIENTS,
    appointments: DEMO_APPOINTMENTS,
    journeys: DEMO_JOURNEYS,
    staff: DEMO_STAFF,
    escalations: [] as Escalation[],
  };
}

export const useAppStore = create<AppState>((set, get) => {
  const seeded = seedDefaults();

  return {
    session: loadJSON(SESSION_KEY, defaultSession),
    hospitals: loadJSON(HOSPITALS_KEY, seeded.hospitals),
    airGentDeployments: loadJSON(AIRGENTS_KEY, seeded.airGentDeployments),
    receptionConfigs: loadJSON(RECEPTION_KEY, seeded.receptionConfigs),
    patients: loadJSON(PATIENTS_KEY, seeded.patients),
    appointments: loadJSON(APPOINTMENTS_KEY, seeded.appointments),
    journeys: loadJSON(JOURNEYS_KEY, seeded.journeys),
    staff: loadJSON(STAFF_KEY, seeded.staff),
    escalations: loadJSON(ESCALATIONS_KEY, seeded.escalations),

    loginAs: (role, email) => {
      const session: Session = {
        ...get().session,
        role,
        email,
        activeHospitalId: role === "hospital" ? DEMO_HOSPITAL.id : null,
        activePatientId: role === "patient" ? DEMO_PATIENTS[0].id : null,
      };
      saveJSON(SESSION_KEY, session);
      set({ session });
    },

    logout: () => {
      const session = { ...defaultSession };
      saveJSON(SESSION_KEY, session);
      set({ session });
    },

    setActiveHospital: (hospitalId) => {
      const session = { ...get().session, activeHospitalId: hospitalId };
      saveJSON(SESSION_KEY, session);
      set({ session });
    },

    setActivePatient: (patientId) => {
      const session = { ...get().session, activePatientId: patientId };
      saveJSON(SESSION_KEY, session);
      set({ session });
    },

    upsertHospital: (hospital) => {
      const hospitals = [...get().hospitals.filter((h) => h.id !== hospital.id), hospital];
      saveJSON(HOSPITALS_KEY, hospitals);
      set({ hospitals });
    },

    upsertReceptionConfig: (config) => {
      const receptionConfigs = [
        ...get().receptionConfigs.filter((c) => c.hospitalId !== config.hospitalId),
        config,
      ];
      saveJSON(RECEPTION_KEY, receptionConfigs);
      set({ receptionConfigs });
    },

    upsertAirGentDeployment: (deployment) => {
      const airGentDeployments = [
        ...get().airGentDeployments.filter(
          (d) => !(d.agentId === deployment.agentId && d.hospitalId === deployment.hospitalId)
        ),
        deployment,
      ];
      saveJSON(AIRGENTS_KEY, airGentDeployments);
      set({ airGentDeployments });
    },

    resetDemoData: () => {
      clearAll();
      const fresh = seedDefaults();
      const session = { ...defaultSession };
      saveJSON(SESSION_KEY, session);
      saveJSON(HOSPITALS_KEY, fresh.hospitals);
      saveJSON(AIRGENTS_KEY, fresh.airGentDeployments);
      saveJSON(RECEPTION_KEY, fresh.receptionConfigs);
      saveJSON(PATIENTS_KEY, fresh.patients);
      saveJSON(APPOINTMENTS_KEY, fresh.appointments);
      saveJSON(JOURNEYS_KEY, fresh.journeys);
      saveJSON(STAFF_KEY, fresh.staff);
      saveJSON(ESCALATIONS_KEY, fresh.escalations);
      set({
        session,
        hospitals: fresh.hospitals,
        airGentDeployments: fresh.airGentDeployments,
        receptionConfigs: fresh.receptionConfigs,
        patients: fresh.patients,
        appointments: fresh.appointments,
        journeys: fresh.journeys,
        staff: fresh.staff,
        escalations: fresh.escalations,
      });
    },
  };
});
