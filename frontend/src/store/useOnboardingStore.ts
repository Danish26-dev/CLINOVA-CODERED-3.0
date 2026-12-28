import { create } from "zustand";
import { loadJSON, saveJSON } from "../services/persistence";
import type {
  Hospital,
  FacilityType,
  Department,
  Doctor,
  DataProvenance,
  GeoCoordinates,
  ReceptionConfiguration,
  AirGentDeployment,
  AirGentId,
  Language,
} from "../models";
import { DEMO_RECEPTION_CONFIG, DEMO_AIRGENT_DEPLOYMENTS } from "../data/demo/seed";

export interface OnboardingDraft {
  discoverySource: "location" | "search" | "manual" | null;
  name: string;
  facilityType: FacilityType;
  address: string;
  coordinates?: GeoCoordinates;
  phone: string;
  website: string;
  operatingHoursText: string;
  departments: Department[];
  doctors: Doctor[];
  buildingCount: number;
  floorCount: number;
  provenance: DataProvenance;
  hospitalId: string | null;
  reception: ReceptionConfiguration | null;
  airGents: AirGentDeployment[];
}

const ONBOARDING_KEY = "onboarding-draft";

const emptyDraft: OnboardingDraft = {
  discoverySource: null,
  name: "",
  facilityType: "multi-doctor-clinic",
  address: "",
  coordinates: undefined,
  phone: "",
  website: "",
  operatingHoursText: "",
  departments: [],
  doctors: [],
  buildingCount: 1,
  floorCount: 1,
  provenance: "not-available",
  hospitalId: null,
  reception: null,
  airGents: [],
};

interface OnboardingState {
  draft: OnboardingDraft;
  updateDraft: (patch: Partial<OnboardingDraft>) => void;
  generateHospitalId: (existingIds: string[]) => string;
  setReceptionConfig: (config: ReceptionConfiguration) => void;
  toggleAirGent: (agentId: AirGentId, patch: Partial<AirGentDeployment>) => void;
  initAirGentsForHospital: (hospitalId: string) => void;
  resetDraft: () => void;
}

function nextHospitalId(existingIds: string[]): string {
  const nums = existingIds
    .map((id) => {
      const m = id.match(/CLN-HOSP-(\d+)/);
      return m ? parseInt(m[1], 10) : 0;
    })
    .filter((n) => !Number.isNaN(n));
  const next = (nums.length ? Math.max(...nums) : 0) + 1;
  return `CLN-HOSP-${String(next).padStart(4, "0")}`;
}

export const useOnboardingStore = create<OnboardingState>((set, get) => ({
  draft: loadJSON(ONBOARDING_KEY, emptyDraft),

  updateDraft: (patch) => {
    const draft = { ...get().draft, ...patch };
    saveJSON(ONBOARDING_KEY, draft);
    set({ draft });
  },

  generateHospitalId: (existingIds) => {
    const id = nextHospitalId(existingIds);
    const draft = { ...get().draft, hospitalId: id };
    saveJSON(ONBOARDING_KEY, draft);
    set({ draft });
    return id;
  },

  setReceptionConfig: (config) => {
    const draft = { ...get().draft, reception: config };
    saveJSON(ONBOARDING_KEY, draft);
    set({ draft });
  },

  toggleAirGent: (agentId, patch) => {
    const existing = get().draft.airGents.find((a) => a.agentId === agentId);
    const updated: AirGentDeployment = {
      ...(existing ?? DEMO_AIRGENT_DEPLOYMENTS.find((d) => d.agentId === agentId)!),
      ...patch,
    };
    const airGents = [...get().draft.airGents.filter((a) => a.agentId !== agentId), updated];
    const draft = { ...get().draft, airGents };
    saveJSON(ONBOARDING_KEY, draft);
    set({ draft });
  },

  initAirGentsForHospital: (hospitalId) => {
    if (get().draft.airGents.length > 0) return;
    const airGents = DEMO_AIRGENT_DEPLOYMENTS.map((d) => ({ ...d, hospitalId, enabled: false, status: "not-configured" as const }));
    const draft = { ...get().draft, airGents };
    saveJSON(ONBOARDING_KEY, draft);
    set({ draft });
  },

  resetDraft: () => {
    saveJSON(ONBOARDING_KEY, emptyDraft);
    set({ draft: emptyDraft });
  },
}));

export function buildHospitalFromDraft(draft: OnboardingDraft): Hospital {
  return {
    id: draft.hospitalId ?? "CLN-HOSP-0000",
    name: draft.name || "Unnamed Facility",
    facilityType: draft.facilityType,
    address: draft.address,
    coordinates: draft.coordinates,
    phone: draft.phone || undefined,
    website: draft.website || undefined,
    departments: draft.departments,
    doctors: draft.doctors,
    buildingCount: draft.buildingCount,
    floorCount: draft.floorCount,
    provenance: draft.provenance,
    createdAt: new Date().toISOString(),
    onboardingComplete: true,
  };
}

export const SUPPORTED_LANGUAGES: { id: Language; label: string }[] = [
  { id: "en", label: "English" },
  { id: "hi", label: "Hindi" },
  { id: "kn", label: "Kannada" },
];

export const DEFAULT_RECEPTION_TEMPLATE = DEMO_RECEPTION_CONFIG;
