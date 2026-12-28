import type { Anchor } from "../../models/schemas.js";
import { AnchorInput } from "../../models/schemas.js";
import { COL } from "../../repositories/store.js";
import { conflict, gone, notFound, unprocessable } from "../../utils/errors.js";
import { newId, nowIso, randomToken } from "../../utils/util.js";
import { audit } from "../events.js";
import type { Deps } from "../deps.js";
import type { z } from "zod";

/**
 * Anchor provider adapter. Only QR is implemented. ARCore Cloud Anchors and other
 * providers plug in here later: a provider must be able to resolve an external id
 * to a floor-relative pose before its anchors may be marked persistent.
 */
export interface AnchorProvider {
  readonly type: Anchor["type"];
  readonly persistent: boolean;
}
export const PROVIDERS: Record<Anchor["type"], AnchorProvider> = {
  QR: { type: "QR", persistent: true },
  // Everything below is a coordinate reference, not a physical marker that can be re-found.
  FLOOR_RELATIVE: { type: "FLOOR_RELATIVE", persistent: false },
  BUILDING_RELATIVE: { type: "BUILDING_RELATIVE", persistent: false },
  CAMERA_SESSION: { type: "CAMERA_SESSION", persistent: false },
  GPS: { type: "GPS", persistent: false },
  AR_PROVIDER: { type: "AR_PROVIDER", persistent: false }, // no provider adapter is implemented yet
};

export const QR_PREFIX = "clinova://anchor/";

export class AnchorService {
  constructor(private d: Deps) {}

  async create(input: z.infer<typeof AnchorInput>, actor: string): Promise<Anchor> {
    const floor = await this.d.store.get<{ hospitalId: string; buildingId: string }>(COL.floors, input.floorId);
    if (!floor || floor.hospitalId !== input.hospitalId || floor.buildingId !== input.buildingId) throw unprocessable("Floor does not belong to this hospital and building.");
    if (input.type === "AR_PROVIDER" && !input.provider) throw unprocessable("AR_PROVIDER anchors need provider details.");
    if (input.type === "GPS" && !input.gps) throw unprocessable("GPS anchors need coordinates.");
    const now = nowIso();
    const anchor: Anchor = {
      id: input.id ?? newId("anc"),
      hospitalId: input.hospitalId,
      buildingId: input.buildingId,
      floorId: input.floorId,
      mapId: input.mapId,
      nodeId: input.nodeId,
      type: input.type,
      label: input.label,
      transform: input.transform ? { ...input.transform, headingDeg: input.transform.headingDeg ?? 0 } : undefined,
      gps: input.gps,
      provider: input.provider,
      persistent: PROVIDERS[input.type].persistent,
      status: "ACTIVE",
      // Opaque, unguessable, and carries no hospital or patient information.
      qrCode: input.type === "QR" ? `cla_${randomToken(12)}` : undefined,
      createdAt: now,
      updatedAt: now,
    };
    const existing = await this.d.store.get<Anchor>(COL.anchors, anchor.id);
    if (existing && existing.hospitalId !== anchor.hospitalId) throw conflict("Anchor id already in use.");
    await this.d.store.set(COL.anchors, anchor.id, anchor);
    await audit(this.d.store, anchor.hospitalId, actor, "anchor.create", "anchor", anchor.id, { type: anchor.type });
    await this.d.events.publish("spatial.anchor.registered", anchor.hospitalId, { buildingId: anchor.buildingId, floorId: anchor.floorId }, { anchorId: anchor.id, type: anchor.type, persistent: anchor.persistent });
    return anchor;
  }

  async get(id: string): Promise<Anchor> {
    const a = await this.d.store.get<Anchor>(COL.anchors, id);
    if (!a) throw notFound("Anchor");
    return a;
  }

  async list(hospitalId: string, buildingId?: string, floorId?: string): Promise<Anchor[]> {
    const where: Record<string, string> = { hospitalId };
    if (buildingId) where.buildingId = buildingId;
    if (floorId) where.floorId = floorId;
    return this.d.store.list<Anchor>(COL.anchors, where);
  }

  async revoke(id: string, actor: string): Promise<Anchor> {
    const a = await this.get(id);
    const next = { ...a, status: "REVOKED" as const, updatedAt: nowIso() };
    await this.d.store.set(COL.anchors, id, next);
    await audit(this.d.store, a.hospitalId, actor, "anchor.revoke", "anchor", id);
    return next;
  }

  /**
   * Resolves a scanned QR payload. The caller's hospital is checked by the route after
   * this returns; an anchor from another hospital is reported as not found.
   * Never returns a pose for a revoked anchor, and says what the administrator should do.
   */
  async resolveQr(payload: string) {
    const code = payload.startsWith(QR_PREFIX) ? payload.slice(QR_PREFIX.length) : payload;
    if (!/^cla_[A-Za-z0-9_-]{8,64}$/.test(code)) throw notFound("Anchor");
    const matches = await this.d.store.list<Anchor>(COL.anchors, { qrCode: code }, 2);
    const a = matches[0];
    if (!a) throw notFound("Anchor");
    return a;
  }

  describe(a: Anchor, floor: { name: string; level: number; elevationM: number } | null) {
    if (a.status !== "ACTIVE") {
      throw gone("This anchor has been revoked. Re-establish the reference by scanning a current anchor or placing a new one.");
    }
    return {
      anchorId: a.id,
      hospitalId: a.hospitalId,
      buildingId: a.buildingId,
      floorId: a.floorId,
      floor,
      label: a.label,
      type: a.type,
      persistent: a.persistent,
      nodeId: a.nodeId ?? null,
      /** Floor-relative pose in metres. Null means this anchor only identifies the floor, not a position on it. */
      transform: a.transform ?? null,
      referenceLevel: a.transform ? "POSE" : "FLOOR",
    };
  }
}
