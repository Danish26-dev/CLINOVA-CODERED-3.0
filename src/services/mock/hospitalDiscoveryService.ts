// HospitalDiscoveryService — adapter-pattern service for hospital search.
// MockDiscoveryAdapter is the only implementation in this frontend-only build.
// A FuturePlacesProviderAdapter (e.g. Google Places) could implement the same
// interface later without changing any calling code.

import type { GeoCoordinates, FacilityType, DataProvenance } from "../../models";

export interface DiscoveryResult {
  id: string;
  name: string;
  facilityType: FacilityType;
  address: string;
  phone?: string;
  website?: string;
  departments: string[];
  doctors: string[];
  operatingHoursText: string;
  coordinates: GeoCoordinates;
  provenance: DataProvenance;
}

export interface HospitalDiscoveryAdapter {
  searchByName(query: string): Promise<DiscoveryResult[]>;
  searchNearby(coords: GeoCoordinates): Promise<DiscoveryResult[]>;
}

const MOCK_RESULTS: DiscoveryResult[] = [
  {
    id: "mock-1",
    name: "Sanjeevani Multi-Specialty Hospital",
    facilityType: "multi-specialty-hospital",
    address: "14 MG Road, Bengaluru, Karnataka 560001",
    phone: "+91 80 4567 8901",
    website: "https://sanjeevani-demo.example.org",
    departments: ["General OPD", "Cardiology", "Orthopaedics", "Radiology", "Laboratory"],
    doctors: ["Dr. Anjali Rao", "Dr. Suresh Nair", "Dr. Priya Menon"],
    operatingHoursText: "Mon–Sat, 8:00 AM – 8:00 PM",
    coordinates: { lat: 12.9759, lng: 77.6063 },
    provenance: "publicly-discovered",
  },
  {
    id: "mock-2",
    name: "Dr. Verma's Family Clinic",
    facilityType: "single-doctor-clinic",
    address: "22 Residency Road, Bengaluru, Karnataka 560025",
    phone: "+91 80 2345 6789",
    departments: ["General Practice"],
    doctors: ["Dr. Kavita Verma"],
    operatingHoursText: "Mon–Fri, 9:00 AM – 6:00 PM",
    coordinates: { lat: 12.9716, lng: 77.6101 },
    provenance: "publicly-discovered",
  },
  {
    id: "mock-3",
    name: "Lakeview Diagnostic Centre",
    facilityType: "diagnostic-centre",
    address: "8 Lake Road, Bengaluru, Karnataka 560052",
    phone: "+91 80 6789 0123",
    departments: ["Radiology", "Laboratory", "Pathology"],
    doctors: [],
    operatingHoursText: "Mon–Sun, 7:00 AM – 9:00 PM",
    coordinates: { lat: 12.9698, lng: 77.75 },
    provenance: "publicly-discovered",
  },
];

export class MockDiscoveryAdapter implements HospitalDiscoveryAdapter {
  async searchByName(query: string): Promise<DiscoveryResult[]> {
    await delay(500);
    const q = query.trim().toLowerCase();
    if (!q) return MOCK_RESULTS;
    return MOCK_RESULTS.filter((r) => r.name.toLowerCase().includes(q));
  }

  async searchNearby(_coords: GeoCoordinates): Promise<DiscoveryResult[]> {
    await delay(600);
    // demonstration only — real distance-based ranking requires a live provider
    return MOCK_RESULTS;
  }
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export const hospitalDiscoveryService: HospitalDiscoveryAdapter = new MockDiscoveryAdapter();

/** Simple name+location similarity check used for duplicate detection during onboarding. */
export function detectDuplicate(
  name: string,
  coords: GeoCoordinates | undefined,
  existing: { name: string; coordinates?: GeoCoordinates }[]
): boolean {
  const normalized = name.trim().toLowerCase();
  return existing.some((e) => {
    const sameName = e.name.trim().toLowerCase() === normalized;
    if (!coords || !e.coordinates) return sameName;
    const closeby =
      Math.abs(coords.lat - e.coordinates.lat) < 0.01 && Math.abs(coords.lng - e.coordinates.lng) < 0.01;
    return sameName || closeby;
  });
}
