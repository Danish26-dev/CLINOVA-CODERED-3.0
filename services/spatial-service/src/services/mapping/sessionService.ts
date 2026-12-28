import type { z } from "zod";
import type { Building, DraftInput, Floor, MappingSession, SessionInput } from "../../models/schemas.js";
import { COL } from "../../repositories/store.js";
import { conflict, forbidden, gone, notFound, unprocessable } from "../../utils/errors.js";
import { newId, nowIso, randomToken, sha256 } from "../../utils/util.js";
import type { Deps } from "../deps.js";
import { audit } from "../events.js";
import type { SpatialService } from "../spatial/spatialService.js";

export type PublicSession = Omit<MappingSession, "tokenHash"> & { expired: boolean };

export class SessionService {
  constructor(private d: Deps, private spatial: SpatialService) {}

  private strip(s: MappingSession): PublicSession {
    const { tokenHash, ...rest } = s;
    void tokenHash;
    return { ...rest, expired: Date.parse(s.expiresAt) <= Date.now() && s.status !== "SUBMITTED" };
  }

  async create(input: z.infer<typeof SessionInput>, actor: string) {
    const building = await this.d.store.get<Building>(COL.buildings, input.buildingId);
    if (!building || building.hospitalId !== input.hospitalId) throw notFound("Building");
    const floor = await this.d.store.get<Floor>(COL.floors, input.floorId);
    if (!floor || floor.buildingId !== input.buildingId || floor.hospitalId !== input.hospitalId) throw unprocessable("Floor does not belong to this hospital and building.");
    const map = await this.spatial.ensureMap(input.hospitalId, input.buildingId);
    if (input.mapId && input.mapId !== map.id) throw unprocessable("Map does not belong to this building.");
    const ttl = Math.min(input.ttlMinutes ?? this.d.cfg.sessionTtlMinutes, this.d.cfg.sessionMaxTtlMinutes);
    const id = newId("msn");
    const token = `${id}.${randomToken(32)}`;
    const now = nowIso();
    const session: MappingSession = {
      id, hospitalId: input.hospitalId, buildingId: input.buildingId, floorId: input.floorId, mapId: map.id, mode: input.mode, area: input.area, capabilities: input.capabilities,
      tokenHash: sha256(token), expiresAt: new Date(Date.now() + ttl * 60_000).toISOString(), status: "ACTIVE", createdBy: actor, createdAt: now,
    };
    await this.d.store.set(COL.sessions, id, session);
    await audit(this.d.store, input.hospitalId, actor, "session.create", "mappingSession", id, { mode: input.mode, ttlMinutes: ttl });
    await this.d.events.publish("spatial.mapping.session.created", input.hospitalId, { buildingId: input.buildingId, floorId: input.floorId }, { sessionId: id, mode: input.mode, expiresAt: session.expiresAt });
    // The raw token is returned exactly once. Only its hash is stored.
    const url = `${this.d.cfg.frontendBaseUrl}/spatial-map/${token}`;
    return { sessionId: id, token, url, qrData: url, expiresAt: session.expiresAt, status: session.status, mapId: map.id };
  }

  async load(id: string): Promise<MappingSession> {
    const s = await this.d.store.get<MappingSession>(COL.sessions, id);
    if (!s) throw notFound("Mapping session");
    return s;
  }

  /** Detects expiry lazily and emits the event once. */
  private async normalize(s: MappingSession): Promise<MappingSession> {
    if (s.status !== "SUBMITTED" && s.status !== "REVOKED" && Date.parse(s.expiresAt) <= Date.now() && !(s as MappingSession & { expiredNotified?: boolean }).expiredNotified) {
      const next = { ...s, expiredNotified: true } as MappingSession;
      await this.d.store.set(COL.sessions, s.id, next);
      await this.d.events.publish("spatial.mapping.session.expired", s.hospitalId, { buildingId: s.buildingId, floorId: s.floorId }, { sessionId: s.id });
      return next;
    }
    return s;
  }

  async get(id: string): Promise<PublicSession> {
    return this.strip(await this.normalize(await this.load(id)));
  }

  /** Session summary for the mobile client: includes names and floor/plan context, never other floors or hospitals. */
  async context(id: string) {
    const s = await this.normalize(await this.load(id));
    const [building, floor] = await Promise.all([this.spatial.getBuilding(s.buildingId), this.spatial.getFloor(s.floorId)]);
    const floors = await this.spatial.listFloors(s.buildingId);
    return { session: this.strip(s), building: { id: building.id, name: building.name }, floor, floors, hospitalId: s.hospitalId };
  }

  async list(hospitalId: string, buildingId?: string): Promise<PublicSession[]> {
    const rows = await this.d.store.list<MappingSession>(COL.sessions, buildingId ? { hospitalId, buildingId } : { hospitalId });
    const out: PublicSession[] = [];
    for (const r of rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 100)) out.push(this.strip(await this.normalize(r)));
    return out;
  }

  async connect(id: string, clientCapabilities: Record<string, unknown> | undefined) {
    const s = await this.load(id);
    if (s.status === "SUBMITTED") throw conflict("This session was already submitted.");
    const next: MappingSession = { ...s, status: "CONNECTED", connectedAt: s.connectedAt ?? nowIso(), lastSeenAt: nowIso(), clientCapabilities };
    await this.d.store.set(COL.sessions, id, next);
    if (!s.connectedAt) await this.d.events.publish("spatial.mapping.session.connected", s.hospitalId, { buildingId: s.buildingId, floorId: s.floorId }, { sessionId: id });
    return this.strip(next);
  }

  async revoke(id: string, actor: string) {
    const s = await this.load(id);
    const next: MappingSession = { ...s, status: "REVOKED", revokedAt: nowIso() };
    await this.d.store.set(COL.sessions, id, next);
    await audit(this.d.store, s.hospitalId, actor, "session.revoke", "mappingSession", id);
    await this.d.events.publish("spatial.mapping.session.revoked", s.hospitalId, { buildingId: s.buildingId, floorId: s.floorId }, { sessionId: id });
    return this.strip(next);
  }

  /** Optimistic-concurrency draft save so two phones or a retry never silently overwrite each other. */
  async saveDraft(id: string, input: z.infer<typeof DraftInput>) {
    const s = await this.load(id);
    if (s.status === "SUBMITTED") throw conflict("This session was already submitted.");
    const currentRev = s.draft?.revision ?? 0;
    if (input.baseRevision !== currentRev) throw conflict("The draft changed on the server. Reload the latest draft before saving.", { currentRevision: currentRev, draft: s.draft });
    const draft = { revision: currentRev + 1, data: input.data, savedAt: nowIso() };
    const next: MappingSession = { ...s, draft, lastSeenAt: nowIso(), status: s.status === "ACTIVE" ? "CONNECTED" : s.status };
    await this.d.store.set(COL.sessions, id, next);
    await this.d.events.publish("spatial.mapping.progress", s.hospitalId, { buildingId: s.buildingId, floorId: s.floorId }, { sessionId: id, revision: draft.revision, nodes: input.data.nodes.length, edges: input.data.edges.length, destinations: input.data.destinations.length });
    return { revision: draft.revision, savedAt: draft.savedAt };
  }

  async submit(id: string, actor: string) {
    const s = await this.load(id);
    if (s.status === "SUBMITTED") throw conflict("This session was already submitted.");
    if (!s.draft) throw unprocessable("Nothing to submit. Save the mapping first.");
    const stray = s.draft.data.nodes.find((n) => n.floorId !== s.floorId);
    if (stray) throw forbidden("This mapping link is limited to one floor.");
    const crossFloor = s.draft.data.edges.some((e) => {
      const a = s.draft!.data.nodes.find((n) => n.id === e.fromNodeId);
      const b = s.draft!.data.nodes.find((n) => n.id === e.toNodeId);
      return a && b && a.floorId !== b.floorId;
    });
    if (crossFloor) throw unprocessable("Floor transitions must be created from Spatial Studio, not from a single-floor mapping link.");
    const { map } = await this.spatial.applyPatch(s.mapId, s.draft.data, actor);
    const submitted = await this.spatial.submit(s.mapId, actor);
    const report = await this.spatial.validate(s.mapId, actor);
    const next: MappingSession = { ...s, status: "SUBMITTED", submittedAt: nowIso() };
    await this.d.store.set(COL.sessions, id, next);
    await this.d.events.publish("spatial.mapping.submitted", s.hospitalId, { buildingId: s.buildingId, floorId: s.floorId }, { sessionId: id, mapId: s.mapId, status: submitted.status, valid: report.valid, errors: report.errors });
    void map;
    return { session: this.strip(next), map: submitted, validation: report };
  }

  assertUsable(s: MappingSession) {
    if (s.status === "REVOKED") throw gone("This mapping link has been revoked.");
    if (Date.parse(s.expiresAt) <= Date.now()) throw gone("This mapping link has expired.");
  }
}
