import type { NextFunction, Request, Response } from "express";
import type { Config } from "../config/env.js";
import { Role, type MappingSession } from "../models/schemas.js";
import { COL, type Store } from "../repositories/store.js";
import { forbidden, HttpError, unauthorized } from "../utils/errors.js";
import { safeEqual, sha256 } from "../utils/util.js";

export type Principal =
  | { kind: "key"; name: string; role: Role; hospitalIds: string[] | "*" }
  | { kind: "session"; name: string; session: MappingSession };

declare module "express-serve-static-core" {
  interface Request {
    principal?: Principal;
  }
}

interface KeyRecord { name: string; hash: string; role: Role; hospitalIds: string[] | "*" }

export const DEV_ADMIN_KEY = "dev-admin-key";
export const DEV_VIEWER_KEY = "dev-viewer-key";
export const DEV_SERVICE_KEY = "dev-service-key";

export function loadKeys(cfg: Config): KeyRecord[] {
  const out: KeyRecord[] = [];
  if (cfg.apiKeysJson) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(cfg.apiKeysJson);
    } catch {
      throw new Error("SPATIAL_API_KEYS is not valid JSON");
    }
    if (!Array.isArray(parsed)) throw new Error("SPATIAL_API_KEYS must be a JSON array");
    for (const k of parsed as Array<Record<string, unknown>>) {
      const role = Role.parse(k.role);
      const hospitalIds = k.hospitalIds === "*" ? "*" : Array.isArray(k.hospitalIds) ? (k.hospitalIds as string[]) : [];
      if (typeof k.key !== "string" || k.key.length < 16) throw new Error(`API key "${String(k.name)}" must be at least 16 characters`);
      out.push({ name: String(k.name || "key"), hash: sha256(k.key), role, hospitalIds });
    }
  }
  if (cfg.devAuth) {
    const demo = ["CLN-HOSP-0001", "SPATIAL-DEMO-HOSPITAL"];
    out.push({ name: "dev-admin", hash: sha256(DEV_ADMIN_KEY), role: "admin", hospitalIds: demo });
    out.push({ name: "dev-viewer", hash: sha256(DEV_VIEWER_KEY), role: "viewer", hospitalIds: demo });
    out.push({ name: "dev-service", hash: sha256(DEV_SERVICE_KEY), role: "service", hospitalIds: demo });
  }
  return out;
}

/** Resolves the caller. Never trusts a hospital id from the request; scope comes from the key or session. */
export function authenticate(cfg: Config, store: Store) {
  const keys = loadKeys(cfg);
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const mapping = req.header("x-mapping-token");
      if (mapping) {
        req.principal = await resolveSession(store, mapping);
        return next();
      }
      const auth = req.header("authorization");
      const m = auth && /^Bearer\s+(.+)$/i.exec(auth);
      if (!m) throw unauthorized();
      const h = sha256(m[1].trim());
      const rec = keys.find((k) => safeEqual(k.hash, h));
      if (!rec) throw unauthorized("Invalid credentials");
      req.principal = { kind: "key", name: rec.name, role: rec.role, hospitalIds: rec.hospitalIds };
      next();
    } catch (e) {
      next(e);
    }
  };
}

export async function resolveSession(store: Store, token: string): Promise<Principal> {
  const dot = token.indexOf(".");
  if (dot < 1) throw unauthorized("Invalid mapping token");
  const sessionId = token.slice(0, dot);
  const session = await store.get<MappingSession>(COL.sessions, sessionId);
  // Same response for unknown id and wrong secret, so ids cannot be probed.
  if (!session || !safeEqual(session.tokenHash, sha256(token))) throw unauthorized("Invalid mapping token");
  if (session.status === "REVOKED") throw new HttpError(410, "session_revoked", "This mapping link has been revoked.");
  if (Date.parse(session.expiresAt) <= Date.now()) throw new HttpError(410, "session_expired", "This mapping link has expired. Generate a new one in Spatial Studio.");
  return { kind: "session", name: `session:${session.id}`, session };
}

const WRITE: Role[] = ["admin", "editor"];
const REVIEW: Role[] = ["admin"];

export const can = {
  read: (p: Principal) => p.kind === "session" || true,
  write: (p: Principal) => p.kind === "key" && WRITE.includes(p.role),
  review: (p: Principal) => p.kind === "key" && REVIEW.includes(p.role),
  route: (p: Principal) => p.kind === "key" && ["admin", "editor", "viewer", "service"].includes(p.role),
};

export function requireKey(req: Request): Extract<Principal, { kind: "key" }> {
  if (!req.principal || req.principal.kind !== "key") throw forbidden("This operation requires an authenticated CLINOVA account, not a mapping link.");
  return req.principal;
}

export function requireWriter(req: Request) {
  const p = requireKey(req);
  if (!can.write(p)) throw forbidden("Your role cannot modify spatial data.");
  return p;
}

export function requireReviewer(req: Request) {
  const p = requireKey(req);
  if (!can.review(p)) throw forbidden("Only an administrator can approve, publish or roll back maps.");
  return p;
}

/** Hospital isolation. Called for every hospital-scoped operation. */
export function assertHospital(p: Principal, hospitalId: string): void {
  if (p.kind === "session") {
    if (p.session.hospitalId !== hospitalId) throw forbidden("Not permitted for this hospital.");
    return;
  }
  if (p.hospitalIds !== "*" && !p.hospitalIds.includes(hospitalId)) throw forbidden("Not permitted for this hospital.");
}

/** Writers: an editor/admin key (hospital-checked) or a live mapping session limited to its own building and floor. */
export function assertWriteScope(p: Principal, scope: { hospitalId: string; buildingId: string; floorId?: string; mapId?: string }): void {
  assertHospital(p, scope.hospitalId);
  if (p.kind === "session") {
    const s = p.session;
    if (s.status === "SUBMITTED") throw forbidden("This mapping session was already submitted.");
    if (s.buildingId !== scope.buildingId) throw forbidden("This mapping link is limited to a different building.");
    if (scope.floorId && s.floorId !== scope.floorId) throw forbidden("This mapping link is limited to a different floor.");
    if (scope.mapId && s.mapId !== scope.mapId) throw forbidden("This mapping link is limited to a different map.");
    return;
  }
  if (!can.write(p)) throw forbidden("Your role cannot modify spatial data.");
}

export function actorName(p: Principal): string {
  return p.name;
}
