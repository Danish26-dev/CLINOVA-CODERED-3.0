import { z } from "zod";

/** All distances are metres. All coordinates stored on graph nodes are floor-relative metres. */

export const NODE_TYPES = [
  "WAYPOINT", "JUNCTION", "DOOR", "TURN", "CORRIDOR",
  "ENTRANCE", "EXIT", "RECEPTION", "WAITING_AREA", "CONSULTATION_ROOM", "OPD", "LABORATORY",
  "RADIOLOGY", "PHARMACY", "BILLING", "EMERGENCY", "RESTROOM", "OTHER",
  "ELEVATOR", "STAIRS", "RAMP", "RESTRICTED",
] as const;
export const NodeType = z.enum(NODE_TYPES);
export type NodeType = z.infer<typeof NodeType>;

/** Zone types an administrator can choose in Quick Deployment (maps onto NodeType 1:1). */
export const ZONE_TYPES = [
  "ENTRANCE", "RECEPTION", "WAITING_AREA", "CONSULTATION_ROOM", "OPD", "LABORATORY", "RADIOLOGY", "PHARMACY",
  "BILLING", "ELEVATOR", "STAIRS", "CORRIDOR", "EXIT", "RESTRICTED", "OTHER", "EMERGENCY", "RESTROOM", "RAMP",
] as const;
export const ZoneType = z.enum(ZONE_TYPES);

export const Traversal = z.enum(["WALK", "ELEVATOR", "STAIRS", "RAMP"]);
export type Traversal = z.infer<typeof Traversal>;

export const AIRGENTS = ["ARRIVA", "CONSULTA", "SERVIX", "CONTINUA", "NAVIX"] as const;
export const AirGent = z.enum(AIRGENTS);

export const CoordinateFrame = z.enum(["FLOOR", "BUILDING", "AR_SESSION", "SCREEN", "GPS"]);
export type CoordinateFrame = z.infer<typeof CoordinateFrame>;

export const Role = z.enum(["admin", "editor", "viewer", "service"]);
export type Role = z.infer<typeof Role>;

const finite = z.number().refine(Number.isFinite, "must be a finite number");
const id = z.string().min(1).max(80).regex(/^[A-Za-z0-9_.:-]+$/, "invalid id characters");
const label = z.string().trim().min(1).max(120);

export const Position = z.object({ x: finite, y: finite, z: finite.optional() });
export type Position = z.infer<typeof Position>;

export const Gps = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyM: z.number().min(0).max(100000).optional(),
});
export type Gps = z.infer<typeof Gps>;

// ---------- hierarchy ----------
export const BuildingInput = z.object({
  hospitalId: id,
  buildingId: id.optional(),
  name: label,
  address: z.string().max(300).optional(),
  gps: Gps.optional(),
});

export const FloorPlan = z.object({
  assetId: id,
  widthPx: z.number().int().min(1).max(20000),
  heightPx: z.number().int().min(1).max(20000),
  /** Metres represented by one image pixel. Required for the plan to count as calibrated. */
  metersPerPixel: z.number().positive().max(1000).optional(),
  /** Degrees clockwise from the top of the image to true/building north. */
  orientationDeg: z.number().min(-360).max(360).default(0),
});

export const FloorInput = z.object({
  hospitalId: id,
  buildingId: id,
  floorId: id.optional(),
  level: z.number().int().min(-20).max(200),
  name: label,
  elevationM: finite,
  floorHeightM: z.number().positive().max(30).optional(),
  ceilingHeightM: z.number().positive().max(30).optional(),
  plan: FloorPlan.optional(),
});
export const FloorPatch = FloorInput.partial().omit({ hospitalId: true, buildingId: true, floorId: true });

// ---------- maps ----------
export const MapStatus = z.enum(["DRAFT", "SUBMITTED", "APPROVED", "REJECTED", "ARCHIVED"]);
export type MapStatus = z.infer<typeof MapStatus>;

export const MapInput = z.object({
  hospitalId: id,
  buildingId: id,
  name: label.optional(),
});
export const MapPatch = z.object({ name: label.optional(), status: z.never().optional() });

// ---------- graph ----------
export const NodeInput = z.object({
  id: id.optional(),
  floorId: id,
  type: NodeType.default("WAYPOINT"),
  label: z.string().trim().max(120).default(""),
  position: Position,
  coordinateFrame: CoordinateFrame.default("FLOOR"),
  /** False for quick-deployed locations whose indoor position has not been placed yet. No distance is computed for them. */
  positionKnown: z.boolean().default(true),
  anchorId: id.optional(),
  restricted: z.boolean().default(false),
  verified: z.boolean().default(false),
});
export type NodeInput = z.infer<typeof NodeInput>;

export const EdgeInput = z.object({
  id: id.optional(),
  fromNodeId: id,
  toNodeId: id,
  bidirectional: z.boolean().default(true),
  traversal: Traversal.default("WALK"),
  /** Metres. Ignored for same-floor WALK edges (computed from node positions). Required to be known for vertical transitions only if the hospital measured it. */
  distanceM: z.number().positive().max(2000).nullable().optional(),
  accessible: z.boolean().default(true),
  restricted: z.boolean().default(false),
  note: z.string().max(200).optional(),
});
export type EdgeInput = z.infer<typeof EdgeInput>;

export const DestinationInput = z.object({
  id: id.optional(),
  nodeId: id,
  name: label,
  category: ZoneType.optional(),
  aliases: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
  airgents: z.array(AirGent).max(5).default([]),
  description: z.string().max(500).optional(),
  photoAssetId: id.optional(),
});
export type DestinationInput = z.infer<typeof DestinationInput>;

export const AnchorType = z.enum(["QR", "FLOOR_RELATIVE", "BUILDING_RELATIVE", "CAMERA_SESSION", "GPS", "AR_PROVIDER"]);
export type AnchorType = z.infer<typeof AnchorType>;

export const AnchorInput = z.object({
  id: id.optional(),
  hospitalId: id,
  buildingId: id,
  floorId: id,
  mapId: id.optional(),
  nodeId: id.optional(),
  type: AnchorType,
  label,
  /** Pose of the anchor in the floor-relative frame (metres, heading degrees clockwise from floor +y). */
  transform: z.object({ x: finite, y: finite, z: finite.optional(), headingDeg: z.number().min(-360).max(360).default(0) }).optional(),
  gps: Gps.optional(),
  provider: z.object({ name: z.string().max(40), externalId: z.string().max(200) }).optional(),
});
export type AnchorInput = z.infer<typeof AnchorInput>;

/** A pathway is a polyline the administrator walked/drew. The service turns it into nodes + edges. */
export const PathwayInput = z.object({
  mapId: id,
  floorId: id,
  label: z.string().trim().max(120).optional(),
  points: z
    .array(
      z.object({
        id: id.optional(),
        position: Position,
        type: NodeType.default("WAYPOINT"),
        label: z.string().trim().max(120).default(""),
        anchorId: id.optional(),
      }),
    )
    .min(2)
    .max(500),
  accessible: z.boolean().default(true),
  restricted: z.boolean().default(false),
  bidirectional: z.boolean().default(true),
  coordinateFrame: CoordinateFrame.default("FLOOR"),
});
export type PathwayInput = z.infer<typeof PathwayInput>;

/** Graph patch used by drafts and by commit. */
export const GraphPatch = z.object({
  nodes: z.array(NodeInput.extend({ id })).max(5000).default([]),
  edges: z.array(EdgeInput.extend({ id })).max(10000).default([]),
  destinations: z.array(DestinationInput.extend({ id })).max(2000).default([]),
  anchors: z.array(AnchorInput.omit({ hospitalId: true, buildingId: true }).extend({ id })).max(1000).default([]),
  deletedNodeIds: z.array(id).max(5000).default([]),
  deletedEdgeIds: z.array(id).max(10000).default([]),
  deletedDestinationIds: z.array(id).max(2000).default([]),
});
export type GraphPatch = z.infer<typeof GraphPatch>;

// ---------- sessions ----------
export const SessionInput = z.object({
  hospitalId: id,
  buildingId: id,
  floorId: id,
  mapId: id.optional(),
  mode: z.enum(["QUICK", "AR_PENCIL"]),
  area: z.string().max(200).optional(),
  ttlMinutes: z.number().int().min(5).max(24 * 60).optional(),
  capabilities: z.array(z.enum(["PHOTO", "GPS", "WEBXR", "QR_ANCHOR", "PATHWAY"])).max(5).default(["PHOTO", "QR_ANCHOR", "PATHWAY"]),
});

export const DraftInput = z.object({
  baseRevision: z.number().int().min(0),
  data: GraphPatch,
});

// ---------- quick deployment ----------
export const LocationInput = z.object({
  hospitalId: id,
  buildingId: id,
  floorId: id,
  mapId: id.optional(),
  name: label,
  description: z.string().max(500).optional(),
  zoneType: ZoneType,
  assetId: id.optional(),
  gps: Gps.optional(),
  gpsStatus: z.enum(["CAPTURED", "DENIED", "UNAVAILABLE", "SKIPPED"]).default("SKIPPED"),
  /** The administrator must confirm the indoor location and floor themselves. GPS never does. */
  locationConfirmed: z.literal(true, { error: "The administrator must confirm the physical location and floor." }),
  position: Position.optional(),
  airgents: z.array(AirGent).max(5).default([]),
});

// ---------- routing ----------
export const RouteRequest = z.object({
  hospitalId: id,
  /** Optional. Omit it and the service finds the one published building that contains the start and destination. */
  buildingId: id.optional(),
  sourceNodeId: id.optional(),
  sourceDestinationId: id.optional(),
  sourceName: z.string().trim().min(1).max(120).optional(),
  /** A scanned QR payload (clinova://anchor/cla_...). Resolves to the waypoint the marker is attached to. */
  sourceAnchorCode: z.string().min(8).max(200).optional(),
  destinationNodeId: id.optional(),
  destinationId: id.optional(),
  destinationName: z.string().trim().min(1).max(120).optional(),
  /** Optional: lets the core app correlate the request with a patient journey. Opaque, never a patient identifier from the clinical record. */
  journeyRef: z.string().max(120).optional(),
  accessibility: z
    .object({ wheelchairAccessible: z.boolean().default(false), avoidStairs: z.boolean().default(false) })
    .default({ wheelchairAccessible: false, avoidStairs: false }),
  /** Node or edge ids to treat as blocked (recalculation after a closure). */
  blockedNodeIds: z.array(id).max(200).default([]),
  blockedEdgeIds: z.array(id).max(200).default([]),
  alternatives: z.number().int().min(0).max(3).default(0),
  version: z.number().int().min(1).optional(),
}).refine((r) => !!(r.sourceNodeId || r.sourceDestinationId || r.sourceName || r.sourceAnchorCode), { message: "Give a start: sourceNodeId, sourceDestinationId, sourceName or sourceAnchorCode.", path: ["sourceNodeId"] })
  .refine((r) => !!(r.destinationNodeId || r.destinationId || r.destinationName), { message: "Give a destination: destinationNodeId, destinationId or destinationName.", path: ["destinationId"] });
export type RouteRequest = z.infer<typeof RouteRequest>;

export const PublishInput = z.object({
  note: z.string().max(300).optional(),
  /** Required when a published version already exists. */
  confirmReplace: z.boolean().default(false),
});

// ---------- persisted record types ----------
export interface Building { id: string; hospitalId: string; name: string; address?: string; gps?: Gps; createdAt: string; updatedAt: string }
export interface Floor {
  id: string; hospitalId: string; buildingId: string; level: number; name: string; elevationM: number;
  floorHeightM?: number; ceilingHeightM?: number;
  plan?: z.infer<typeof FloorPlan> & { calibrated: boolean };
  createdAt: string; updatedAt: string;
}
export interface MapDoc {
  id: string; hospitalId: string; buildingId: string; name: string; status: MapStatus;
  draftRevision: number; publishedVersion: number | null; submittedAt?: string; submittedBy?: string;
  reviewedAt?: string; reviewedBy?: string; rejectionReason?: string; isDemo?: boolean;
  lastValidation?: ValidationReport; createdAt: string; updatedAt: string;
}
export interface GraphNode {
  id: string; hospitalId: string; buildingId: string; mapId: string; floorId: string; type: NodeType; label: string;
  position: Position; positionKnown: boolean; coordinateFrame: CoordinateFrame; anchorId?: string; restricted: boolean; verified: boolean;
  createdAt: string; updatedAt: string;
}
export interface GraphEdge {
  id: string; hospitalId: string; buildingId: string; mapId: string; fromNodeId: string; toNodeId: string; bidirectional: boolean;
  traversal: Traversal; distanceM: number | null; directionDeg: number | null; accessible: boolean; restricted: boolean; note?: string;
  createdAt: string; updatedAt: string;
}
export interface Destination {
  id: string; hospitalId: string; buildingId: string; mapId: string; nodeId: string; name: string; category?: string;
  aliases: string[]; airgents: string[]; description?: string; photoAssetId?: string; createdAt: string; updatedAt: string;
}
export interface Anchor {
  id: string; hospitalId: string; buildingId: string; floorId: string; mapId?: string; nodeId?: string; type: AnchorType; label: string;
  transform?: { x: number; y: number; z?: number; headingDeg: number }; gps?: Gps; provider?: { name: string; externalId: string };
  /** True only for anchors that survive across sessions (QR, AR provider with cloud persistence). */
  persistent: boolean;
  status: "ACTIVE" | "REVOKED";
  /** Opaque value printed in the QR code. Contains no hospital or patient information. */
  qrCode?: string;
  createdAt: string; updatedAt: string;
}
export interface MappingSession {
  id: string; hospitalId: string; buildingId: string; floorId: string; mapId: string; mode: "QUICK" | "AR_PENCIL";
  area?: string; capabilities: string[]; tokenHash: string; expiresAt: string;
  status: "ACTIVE" | "CONNECTED" | "SUBMITTED" | "REVOKED";
  createdBy: string; createdAt: string; connectedAt?: string; lastSeenAt?: string; revokedAt?: string; submittedAt?: string;
  clientCapabilities?: Record<string, unknown>;
  draft?: { revision: number; data: GraphPatch; savedAt: string };
}
export interface Asset {
  id: string; hospitalId: string; buildingId: string; floorId?: string; kind: "FLOOR_PLAN" | "LOCATION_PHOTO" | "MAPPING_EVIDENCE";
  objectPath: string; contentType: string; bytes: number; sha256: string; createdBy: string; createdAt: string;
}
export interface MapVersion {
  id: string; hospitalId: string; buildingId: string; mapId: string; version: number; status: "PUBLISHED" | "ARCHIVED";
  publishedAt: string; publishedBy: string; note?: string; rolledBackFrom?: number; isDemo?: boolean;
  floors: Floor[]; nodes: GraphNode[]; edges: GraphEdge[]; destinations: Destination[]; anchors: Anchor[];
  validation: ValidationReport;
}
export interface ValidationIssue { severity: "ERROR" | "WARNING"; code: string; message: string; nodeId?: string; edgeId?: string; destinationId?: string }
export interface ValidationReport { valid: boolean; checkedAt: string; errors: number; warnings: number; issues: ValidationIssue[]; stats: { nodes: number; edges: number; destinations: number; floors: number; anchors: number } }
export interface AuditLog { id: string; hospitalId: string; actor: string; action: string; entity: string; entityId: string; at: string; detail?: Record<string, unknown> }
