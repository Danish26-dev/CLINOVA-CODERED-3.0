import cors from "cors";
import express, { type NextFunction, type Request, type RequestHandler, type Response } from "express";
import { z } from "zod";
import type { Config } from "./config/env.js";
import { actorName, assertHospital, assertWriteScope, authenticate, requireKey, requireReviewer, requireWriter, restrictServiceRole } from "./middleware/auth.js";
import { errorHandler, notFoundHandler, rateLimit, requestLogger } from "./middleware/common.js";
import {
  AnchorInput, BuildingInput, DestinationInput, DraftInput, EdgeInput, FloorInput, FloorPatch, GraphPatch, LocationInput, MapInput, NodeInput, PathwayInput, PublishInput,
  RouteRequest, SessionInput,
} from "./models/schemas.js";
import { GcsObjectStore, MemoryObjectStore, type ObjectStore } from "./repositories/objectStore.js";
import { FirestoreStore, MemoryStore, type Store } from "./repositories/store.js";
import { SessionService } from "./services/mapping/sessionService.js";
import { NavigationService } from "./services/navigation/navigationService.js";
import { SpatialService } from "./services/spatial/spatialService.js";
import { EventBus } from "./services/events.js";
import { DEMO_HOSPITAL_ID, resetDemo, seedDemo } from "./services/demo/demoSeed.js";
import type { Deps } from "./services/deps.js";
import { badRequest, forbidden, HttpError, unsupported } from "./utils/errors.js";

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler => (req, res, next) => {
  fn(req, res).catch(next);
};

export interface Built {
  app: express.Express;
  deps: Deps;
  spatial: SpatialService;
}

export function buildDeps(cfg: Config, overrides: Partial<Pick<Deps, "store" | "objects">> = {}): Deps {
  const store: Store = overrides.store ?? (cfg.persistence === "firestore" ? new FirestoreStore(cfg.projectId) : new MemoryStore());
  let objects: ObjectStore | undefined = overrides.objects;
  if (!objects) {
    if (cfg.objectStore === "gcs") {
      if (!cfg.storageBucket) throw new Error("FIREBASE_STORAGE_BUCKET (or SPATIAL_STORAGE_BUCKET) is required when SPATIAL_OBJECT_STORE=gcs");
      objects = new GcsObjectStore(cfg.storageBucket, cfg.projectId);
    } else objects = new MemoryObjectStore();
  }
  return { cfg, store, objects, events: new EventBus(cfg, store) };
}

export function createApp(deps: Deps): Built {
  const { cfg } = deps;
  const spatial = new SpatialService(deps);
  const sessions = new SessionService(deps, spatial);
  const nav = new NavigationService(deps, spatial);

  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(requestLogger);
  app.use((_req, res, next) => {
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("referrer-policy", "no-referrer");
    res.setHeader("strict-transport-security", "max-age=31536000; includeSubDomains");
    res.setHeader("cache-control", "no-store");
    next();
  });
  app.use(cors({ origin: cfg.allowedOrigins, allowedHeaders: ["authorization", "content-type", "x-mapping-token", "x-request-id"], methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] }));
  app.use(express.json({ limit: "2mb" }));

  // ---- unauthenticated: health only. No data is returned. ----
  const health = (_req: Request, res: Response) => res.json({ status: "ok", service: "clinova-spatial-service", version: cfg.version });
  app.get("/health", health);
  app.get("/api/spatial/health", health);
  app.get("/ready", async (_req, res) => {
    const checks: Record<string, string> = {};
    let ok = true;
    for (const [name, probe] of [["store", () => deps.store.ping()], ["objects", () => deps.objects.ping()]] as const) {
      try {
        await probe();
        checks[name] = "ok";
      } catch (e) {
        ok = false;
        checks[name] = `unavailable: ${e instanceof Error ? e.message : "error"}`;
      }
    }
    res.status(ok ? 200 : 503).json({ status: ok ? "ready" : "not_ready", persistence: cfg.persistence, objectStore: cfg.objectStore, checks });
  });

  const v1 = express.Router();
  v1.use(rateLimit({ windowMs: 60_000, max: cfg.rateLimitPerMinute }));
  v1.use(authenticate(cfg, deps.store));
  v1.use(restrictServiceRole);

  v1.get("/me", wrap(async (req, res) => {
    const p = req.principal!;
    if (p.kind === "session") res.json({ kind: "session", name: p.name, role: null, hospitalIds: [p.session.hospitalId] });
    else res.json({ kind: "key", name: p.name, role: p.role, hospitalIds: p.hospitalIds });
  }));

  // ================= hierarchy =================
  v1.get("/hospitals/:hospitalId/buildings", wrap(async (req, res) => {
    requireKey(req);
    assertHospital(req.principal!, req.params.hospitalId);
    res.json({ buildings: await spatial.listBuildings(req.params.hospitalId) });
  }));
  v1.post("/hospitals/:hospitalId/buildings", wrap(async (req, res) => {
    const p = requireWriter(req);
    const input = BuildingInput.parse({ ...req.body, hospitalId: req.params.hospitalId });
    assertHospital(p, input.hospitalId);
    res.status(201).json({ building: await spatial.createBuilding(input, actorName(p)) });
  }));
  v1.get("/buildings/:buildingId/floors", wrap(async (req, res) => {
    requireKey(req);
    const b = await spatial.getBuilding(req.params.buildingId);
    assertHospital(req.principal!, b.hospitalId);
    res.json({ floors: await spatial.listFloors(b.id) });
  }));
  v1.post("/buildings/:buildingId/floors", wrap(async (req, res) => {
    const p = requireWriter(req);
    const b = await spatial.getBuilding(req.params.buildingId);
    assertHospital(p, b.hospitalId);
    const input = FloorInput.parse({ ...req.body, hospitalId: b.hospitalId, buildingId: b.id });
    res.status(201).json({ floor: await spatial.createFloor(input, actorName(p)) });
  }));
  v1.patch("/floors/:floorId", wrap(async (req, res) => {
    const p = requireWriter(req);
    const f = await spatial.getFloor(req.params.floorId);
    assertHospital(p, f.hospitalId);
    res.json({ floor: await spatial.patchFloor(f.id, FloorPatch.parse(req.body), actorName(p)) });
  }));
  v1.get("/floors/:floorId/map", wrap(async (req, res) => {
    const f = await spatial.getFloor(req.params.floorId);
    assertHospital(req.principal!, f.hospitalId);
    const p = req.principal!;
    if (p.kind === "session" && (p.session.floorId !== f.id)) throw forbidden("This mapping link is limited to a different floor.");
    res.json(await spatial.floorMap(f.id));
  }));

  // ================= maps =================
  const mapFor = async (req: Request, write: boolean) => {
    const m = await spatial.getMap(req.params.mapId ?? (req.body?.mapId as string));
    if (write) assertWriteScope(req.principal!, { hospitalId: m.hospitalId, buildingId: m.buildingId, mapId: m.id });
    else assertHospital(req.principal!, m.hospitalId);
    return m;
  };
  v1.post("/maps", wrap(async (req, res) => {
    const p = requireWriter(req);
    const input = MapInput.parse(req.body);
    assertHospital(p, input.hospitalId);
    const m = await spatial.ensureMap(input.hospitalId, input.buildingId);
    res.status(201).json({ map: input.name ? await spatial.renameMap(m.id, input.name) : m });
  }));
  v1.get("/maps", wrap(async (req, res) => {
    requireKey(req);
    const hospitalId = z.string().min(1).parse(req.query.hospitalId);
    assertHospital(req.principal!, hospitalId);
    const buildingId = typeof req.query.buildingId === "string" ? req.query.buildingId : undefined;
    res.json({ maps: await spatial.listMaps(hospitalId, buildingId) });
  }));
  v1.get("/maps/:mapId", wrap(async (req, res) => { requireKey(req); res.json({ map: await mapFor(req, false) }); }));
  v1.patch("/maps/:mapId", wrap(async (req, res) => {
    const p = requireWriter(req);
    const m = await mapFor(req, false);
    assertHospital(p, m.hospitalId);
    res.json({ map: await spatial.renameMap(m.id, z.object({ name: z.string().trim().min(1).max(120) }).parse(req.body).name) });
  }));
  v1.get("/maps/:mapId/graph", wrap(async (req, res) => {
    const m = await mapFor(req, false);
    const p = req.principal!;
    if (p.kind === "session" && p.session.mapId !== m.id) throw forbidden("This mapping link is limited to a different map.");
    res.json(await spatial.graph(m.id));
  }));
  v1.post("/maps/:mapId/graph/patch", wrap(async (req, res) => {
    const p = requireWriter(req);
    const m = await mapFor(req, true);
    res.json(await spatial.applyPatch(m.id, GraphPatch.parse(req.body), actorName(p)));
  }));
  v1.post("/maps/:mapId/validate", wrap(async (req, res) => {
    const p = requireWriter(req);
    const m = await mapFor(req, false);
    res.json({ validation: await spatial.validate(m.id, actorName(p)) });
  }));
  v1.post("/pathways/validate", wrap(async (req, res) => {
    const p = requireWriter(req);
    const { mapId } = z.object({ mapId: z.string().min(1) }).parse(req.body);
    const m = await spatial.getMap(mapId);
    assertHospital(p, m.hospitalId);
    res.json({ validation: await spatial.validate(m.id, actorName(p)) });
  }));
  v1.post("/maps/:mapId/submit", wrap(async (req, res) => {
    const p = requireWriter(req);
    const m = await mapFor(req, true);
    res.json({ map: await spatial.submit(m.id, actorName(p)) });
  }));
  v1.post("/maps/:mapId/approve", wrap(async (req, res) => {
    const p = requireReviewer(req);
    const m = await mapFor(req, false);
    res.json(await spatial.approve(m.id, actorName(p)));
  }));
  v1.post("/maps/:mapId/reject", wrap(async (req, res) => {
    const p = requireReviewer(req);
    const m = await mapFor(req, false);
    res.json({ map: await spatial.reject(m.id, z.object({ reason: z.string().trim().min(1).max(500) }).parse(req.body).reason, actorName(p)) });
  }));
  v1.post("/maps/:mapId/publish", wrap(async (req, res) => {
    const p = requireReviewer(req);
    const m = await mapFor(req, false);
    const input = PublishInput.parse(req.body ?? {});
    const v = await spatial.publish(m.id, input, actorName(p));
    res.status(201).json({ version: { id: v.id, version: v.version, status: v.status, publishedAt: v.publishedAt, publishedBy: v.publishedBy, note: v.note }, validation: v.validation });
  }));
  v1.post("/maps/:mapId/archive", wrap(async (req, res) => {
    const p = requireReviewer(req);
    const m = await mapFor(req, false);
    res.json({ map: await spatial.archive(m.id, actorName(p)) });
  }));
  v1.post("/maps/:mapId/rollback", wrap(async (req, res) => {
    const p = requireReviewer(req);
    const m = await mapFor(req, false);
    const input = z.object({ toVersion: z.number().int().min(1), confirmReplace: z.boolean().default(false) }).parse(req.body);
    const v = await spatial.rollback(m.id, input.toVersion, input.confirmReplace, actorName(p));
    res.status(201).json({ version: { id: v.id, version: v.version, status: v.status, rolledBackFrom: v.rolledBackFrom } });
  }));
  v1.get("/maps/:mapId/versions", wrap(async (req, res) => {
    requireKey(req);
    const m = await mapFor(req, false);
    res.json({ versions: await spatial.listVersions(m.id) });
  }));
  v1.get("/maps/:mapId/versions/:version", wrap(async (req, res) => {
    requireKey(req);
    const m = await mapFor(req, false);
    res.json({ version: await spatial.getVersion(m.id, Number(req.params.version)) });
  }));

  // ================= graph authoring =================
  v1.post("/waypoints", wrap(async (req, res) => {
    const p = requireWriter(req);
    const m = await mapFor(req, true);
    const r = await spatial.addWaypoint(m.id, NodeInput.parse(req.body), actorName(p));
    res.status(201).json({ waypointId: r.id, map: r.map });
  }));
  v1.post("/edges", wrap(async (req, res) => {
    const p = requireWriter(req);
    const m = await mapFor(req, true);
    const r = await spatial.addEdge(m.id, EdgeInput.parse(req.body), actorName(p));
    res.status(201).json({ edgeId: r.id, map: r.map });
  }));
  v1.post("/pathways", wrap(async (req, res) => {
    const p = requireWriter(req);
    const input = PathwayInput.parse(req.body);
    const m = await spatial.getMap(input.mapId);
    assertWriteScope(p, { hospitalId: m.hospitalId, buildingId: m.buildingId, mapId: m.id });
    res.status(201).json(await spatial.addPathway(input, actorName(p)));
  }));
  v1.post("/destinations", wrap(async (req, res) => {
    const p = requireWriter(req);
    const m = await mapFor(req, true);
    const r = await spatial.addDestination(m.id, DestinationInput.parse(req.body), actorName(p));
    res.status(201).json({ destinationId: r.id, map: r.map });
  }));
  v1.get("/destinations", wrap(async (req, res) => {
    requireKey(req);
    const hospitalId = z.string().min(1).parse(req.query.hospitalId);
    assertHospital(req.principal!, hospitalId);
    const buildingId = typeof req.query.buildingId === "string" ? req.query.buildingId : undefined;
    const q = typeof req.query.q === "string" ? req.query.q : undefined;
    res.json({ destinations: await spatial.publishedDestinations(hospitalId, buildingId, q) });
  }));
  v1.post("/locations", wrap(async (req, res) => {
    const input = LocationInput.parse(req.body);
    const p = req.principal!;
    assertWriteScope(p, { hospitalId: input.hospitalId, buildingId: input.buildingId, floorId: input.floorId });
    res.status(201).json(await spatial.createLocation(input, actorName(p)));
  }));

  // ================= anchors =================
  v1.post("/anchors", wrap(async (req, res) => {
    const input = AnchorInput.parse(req.body);
    const p = req.principal!;
    assertWriteScope(p, { hospitalId: input.hospitalId, buildingId: input.buildingId, floorId: input.floorId });
    const a = await spatial.anchors.create(input, actorName(p));
    res.status(201).json({ anchor: a, qrPayload: a.qrCode ? `clinova://anchor/${a.qrCode}` : null });
  }));
  v1.get("/anchors", wrap(async (req, res) => {
    requireKey(req);
    const hospitalId = z.string().min(1).parse(req.query.hospitalId);
    assertHospital(req.principal!, hospitalId);
    res.json({ anchors: await spatial.anchors.list(hospitalId, req.query.buildingId as string | undefined, req.query.floorId as string | undefined) });
  }));
  v1.post("/anchors/resolve", wrap(async (req, res) => {
    const { payload } = z.object({ payload: z.string().min(8).max(200) }).parse(req.body);
    const a = await spatial.anchors.resolveQr(payload);
    // An anchor from another hospital is indistinguishable from an unknown one.
    try {
      assertHospital(req.principal!, a.hospitalId);
    } catch {
      throw new HttpError(404, "not_found", "Anchor not found");
    }
    const floor = await spatial.getFloor(a.floorId);
    res.json({ anchor: spatial.anchors.describe(a, { name: floor.name, level: floor.level, elevationM: floor.elevationM }) });
  }));
  v1.post("/anchors/:id/revoke", wrap(async (req, res) => {
    const p = requireWriter(req);
    const a = await spatial.anchors.get(req.params.id);
    assertHospital(p, a.hospitalId);
    res.json({ anchor: await spatial.anchors.revoke(a.id, actorName(p)) });
  }));

  // ================= assets (Cloud Storage) =================
  const imageBody = express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: cfg.maxUploadBytes });
  v1.post("/assets", rateLimit({ windowMs: 60_000, max: 60 }), imageBody, wrap(async (req, res) => {
    const q = z.object({
      hospitalId: z.string().min(1), buildingId: z.string().min(1), floorId: z.string().optional(),
      kind: z.enum(["FLOOR_PLAN", "LOCATION_PHOTO", "MAPPING_EVIDENCE"]),
    }).parse(req.query);
    const p = req.principal!;
    assertWriteScope(p, { hospitalId: q.hospitalId, buildingId: q.buildingId, floorId: q.floorId });
    if (!Buffer.isBuffer(req.body)) throw unsupported("Send the image as the raw request body with Content-Type image/jpeg, image/png or image/webp.");
    if (p.kind === "session" && q.kind === "FLOOR_PLAN") throw forbidden("Floor plans are uploaded from Spatial Studio.");
    const a = await spatial.putAsset({ ...q, bytes: req.body, declaredType: req.header("content-type"), actor: actorName(p) });
    res.status(201).json({ asset: { id: a.id, kind: a.kind, contentType: a.contentType, bytes: a.bytes, floorId: a.floorId, buildingId: a.buildingId, createdAt: a.createdAt } });
  }));
  v1.get("/assets/:id", wrap(async (req, res) => {
    const { meta, bytes } = await spatial.getAsset(req.params.id);
    assertHospital(req.principal!, meta.hospitalId);
    res.setHeader("content-type", meta.contentType);
    res.setHeader("cache-control", "private, max-age=300");
    res.setHeader("x-content-type-options", "nosniff");
    res.send(bytes);
  }));

  // ================= mapping sessions =================
  const sessionRate = rateLimit({ windowMs: 60_000, max: 120 });
  const ownSession = (req: Request) => {
    const p = req.principal!;
    if (p.kind === "session" && p.session.id !== req.params.id) throw forbidden("Not permitted for this session.");
    return p;
  };
  v1.post("/mapping-sessions", wrap(async (req, res) => {
    const p = requireWriter(req);
    const input = SessionInput.parse(req.body);
    assertHospital(p, input.hospitalId);
    res.status(201).json(await sessions.create(input, actorName(p)));
  }));
  v1.get("/mapping-sessions", wrap(async (req, res) => {
    const hospitalId = z.string().min(1).parse(req.query.hospitalId);
    assertHospital(requireKey(req), hospitalId);
    res.json({ sessions: await sessions.list(hospitalId, req.query.buildingId as string | undefined) });
  }));
  v1.get("/mapping-sessions/:id", sessionRate, wrap(async (req, res) => {
    const p = ownSession(req);
    const s = await sessions.get(req.params.id);
    assertHospital(p, s.hospitalId);
    res.json({ session: s });
  }));
  v1.get("/mapping-sessions/:id/context", sessionRate, wrap(async (req, res) => {
    const p = ownSession(req);
    const c = await sessions.context(req.params.id);
    assertHospital(p, c.hospitalId);
    res.json(c);
  }));
  v1.post("/mapping-sessions/:id/connect", sessionRate, wrap(async (req, res) => {
    const p = ownSession(req);
    const s = await sessions.load(req.params.id);
    assertHospital(p, s.hospitalId);
    sessions.assertUsable(s);
    const body = z.object({ clientCapabilities: z.record(z.string(), z.unknown()).optional() }).parse(req.body ?? {});
    res.json({ session: await sessions.connect(s.id, body.clientCapabilities) });
  }));
  v1.put("/mapping-sessions/:id/draft", sessionRate, wrap(async (req, res) => {
    const p = ownSession(req);
    const s = await sessions.load(req.params.id);
    assertWriteScope(p, { hospitalId: s.hospitalId, buildingId: s.buildingId, floorId: s.floorId, mapId: s.mapId });
    sessions.assertUsable(s);
    res.json(await sessions.saveDraft(s.id, DraftInput.parse(req.body)));
  }));
  v1.post("/mapping-sessions/:id/submit", sessionRate, wrap(async (req, res) => {
    const p = ownSession(req);
    const s = await sessions.load(req.params.id);
    assertWriteScope(p, { hospitalId: s.hospitalId, buildingId: s.buildingId, floorId: s.floorId, mapId: s.mapId });
    sessions.assertUsable(s);
    res.json(await sessions.submit(s.id, actorName(p)));
  }));
  v1.post("/mapping-sessions/:id/revoke", wrap(async (req, res) => {
    const p = requireWriter(req);
    const s = await sessions.load(req.params.id);
    assertHospital(p, s.hospitalId);
    res.json({ session: await sessions.revoke(s.id, actorName(p)) });
  }));

  // ================= NAVIX / navigation =================
  v1.post("/routes/calculate", wrap(async (req, res) => {
    const p = requireKey(req);
    const input = RouteRequest.parse(req.body);
    assertHospital(p, input.hospitalId);
    res.json(await nav.route(input));
  }));

  // ================= events (pull) =================
  v1.get("/events", wrap(async (req, res) => {
    const hospitalId = z.string().min(1).parse(req.query.hospitalId);
    assertHospital(requireKey(req), hospitalId);
    const since = Number(req.query.since) || 0;
    res.json({ events: deps.events.since(hospitalId, since) });
  }));

  // Delivery status of webhook events, and a manual/scheduled retry of anything that is due.
  v1.get("/events/outbox", wrap(async (req, res) => {
    const p = requireReviewer(req);
    const hospitalId = z.string().min(1).parse(req.query.hospitalId);
    assertHospital(p, hospitalId);
    res.json({ webhookEnabled: deps.events.webhookEnabled, events: await deps.events.outbox(hospitalId) });
  }));
  v1.post("/events/sweep", wrap(async (req, res) => {
    requireReviewer(req);
    res.json(await deps.events.sweep(Math.min(200, Number(req.query.limit) || 50)));
  }));

  // ================= demo data =================
  v1.post("/demo/seed", wrap(async (req, res) => {
    const p = requireReviewer(req);
    assertHospital(p, DEMO_HOSPITAL_ID);
    res.status(201).json({ hospitalId: DEMO_HOSPITAL_ID, ...(await seedDemo(deps, spatial)) });
  }));
  v1.post("/demo/reset", wrap(async (req, res) => {
    const p = requireReviewer(req);
    const hospitalId = (req.body?.hospitalId as string) || DEMO_HOSPITAL_ID;
    assertHospital(p, hospitalId);
    res.json(await resetDemo(deps, hospitalId));
  }));

  app.use("/api/v1", v1);
  app.use(notFoundHandler);
  app.use(errorHandler as (err: unknown, req: Request, res: Response, next: NextFunction) => void);
  void badRequest;
  return { app, deps, spatial };
}
