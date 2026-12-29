// Single source of truth for CLINOVA product content.
// Every section (hero, airgents, journey, 3d scene) reads from here so the
// product story stays consistent across the whole page.

export type AirGentId = "arriva" | "navix" | "consulta" | "servix" | "continua";

export interface AirGent {
  id: AirGentId;
  name: string;
  role: string;
  description: string;
  zone: string;
  /** one-line description of the sculptural 3D form's visual metaphor */
  visualConcept: string;
  /** position along the hero 3D hospital model, roughly ground(-1) to top floor(1) */
  floorLevel: number;
  /** primary identity colour, per the brand's AirGent colour philosophy */
  color: string;
  /** small accent colour used for a restrained detail only (red for SERVIX/CONTINUA) */
  accentColor?: string;
  capabilities: string[];
}

// Brand palette constants (kept here, not imported from Tailwind config, so this
// data module stays framework-agnostic and usable by both DOM and R3F consumers).
export const BRAND = {
  midnightNavy: "#021861",
  cobaltBlue: "#255DCE",
  brightRed: "#DE1110",
  softWhite: "#F8F9FC",
  pureWhite: "#FFFFFF",
  coolGrey: "#E5E8EF",
  bodyText: "#293247",
  secondaryText: "#6F788B",
};

export const AIRGENTS: AirGent[] = [
  {
    id: "arriva",
    name: "ARRIVA",
    role: "Arrival & Identity",
    description:
      "Handles appointment matching, QR check-in, verification and visit activation.",
    zone: "Reception & Registration",
    visualConcept: "An unfolding sculptural form — the opening of the patient's journey.",
    floorLevel: -1,
    color: BRAND.midnightNavy,
    accentColor: BRAND.brightRed,
    capabilities: ["QR check-in", "Registration assistance", "Appointment matching", "Identity verification workflow"],
  },
  {
    id: "navix",
    name: "NAVIX",
    role: "Spatial Navigation",
    description:
      "Coordinates indoor navigation, accessible routes and hospital-zone awareness.",
    zone: "All Floors",
    visualConcept: "A directional, flowing ribbon — movement through the hospital.",
    floorLevel: 0,
    color: BRAND.cobaltBlue,
    capabilities: ["Indoor navigation", "Floor and room identification", "Accessible routing", "Zone-aware directions"],
  },
  {
    id: "consulta",
    name: "CONSULTA",
    role: "Consultation & Queue",
    description:
      "Coordinates OPD arrival, appointment status and verified waiting-time updates.",
    zone: "OPD & Consultation",
    visualConcept: "A layered, converging composition — coordination and waiting.",
    floorLevel: 0.3,
    color: BRAND.midnightNavy,
    accentColor: BRAND.cobaltBlue,
    capabilities: ["Appointment status", "Consultation coordination", "Queue information"],
  },
  {
    id: "servix",
    name: "SERVIX",
    role: "Hospital Services",
    description:
      "Coordinates diagnostic workflows, report availability, pharmacy and billing status.",
    zone: "Diagnostics & Services",
    visualConcept: "An interlocking modular structure — many services, one coordination.",
    floorLevel: 1,
    color: BRAND.cobaltBlue,
    accentColor: BRAND.brightRed,
    capabilities: ["Diagnostics coordination", "Lab and radiology workflow status", "Report availability", "Pharmacy and billing coordination"],
  },
  {
    id: "continua",
    name: "CONTINUA",
    role: "Departure & Continuity",
    description:
      "Coordinates checkout, pending tasks, follow-up scheduling and reminders.",
    zone: "Departure",
    visualConcept: "A continuous sculptural loop — the journey continues beyond the visit.",
    floorLevel: -1,
    color: BRAND.midnightNavy,
    accentColor: BRAND.brightRed,
    capabilities: ["Checkout assistance", "Pending tasks", "Follow-up coordination", "Reminders", "Journey closure"],
  },
];

export interface JourneyStage {
  id: string;
  stageNumber: number;
  title: string;
  agent: AirGentId | "reception";
  description: string;
}

export const JOURNEY_STAGES: JourneyStage[] = [
  {
    id: "first-contact",
    stageNumber: 1,
    title: "First Contact",
    agent: "reception",
    description: "CLINOVA Reception receives the patient request and understands intent.",
  },
  {
    id: "registration",
    stageNumber: 2,
    title: "Registration",
    agent: "arriva",
    description: "ARRIVA handles appointment matching, verification and visit activation.",
  },
  {
    id: "navigation",
    stageNumber: 3,
    title: "Navigation",
    agent: "navix",
    description: "NAVIX guides the patient through hospital zones.",
  },
  {
    id: "consultation",
    stageNumber: 4,
    title: "Consultation",
    agent: "consulta",
    description: "CONSULTA coordinates OPD arrival, appointment status and queue information.",
  },
  {
    id: "services",
    stageNumber: 5,
    title: "Hospital Services",
    agent: "servix",
    description: "SERVIX coordinates authorised service workflows.",
  },
  {
    id: "continuity",
    stageNumber: 6,
    title: "Continuity",
    agent: "continua",
    description: "CONTINUA handles administrative checkout, pending tasks and follow-ups.",
  },
];

export const FRAGMENTED_JOURNEY = [
  "Phone Reception",
  "Registration",
  "Appointment",
  "OPD",
  "Diagnostics",
  "Billing",
  "Follow-up",
];

// hrefs starting with "#" are in-page anchors (landing page only, Navigation
// scrolls to them after routing home if needed). Hrefs starting with "/" are
// real routed pages.
export const NAV_LINKS = [
  { label: "Platform", href: "/product" },
  { label: "AirGents", href: "/airgents" },
  { label: "How It Works", href: "#how-it-works" },
  { label: "Safety", href: "#safety" },
  { label: "Pricing", href: "#pricing" },
  { label: "About", href: "#about" },
];
