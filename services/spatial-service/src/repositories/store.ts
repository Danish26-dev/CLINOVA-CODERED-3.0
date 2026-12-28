import { Firestore } from "@google-cloud/firestore";

export type Where = Record<string, string | number | boolean>;

/**
 * Minimal document-store port. Two adapters: Firestore (production, same project
 * as the core app, Application Default Credentials) and memory (tests and local
 * development only; refused in production by config).
 */
export interface Store {
  get<T>(collection: string, id: string): Promise<T | null>;
  set<T extends object>(collection: string, id: string, data: T): Promise<void>;
  /** Read-modify-write. Atomic in Firestore (transaction) and in memory. */
  update<T extends object>(collection: string, id: string, fn: (current: T | null) => T): Promise<T>;
  delete(collection: string, id: string): Promise<void>;
  /** Equality filters only, so no composite indexes are needed. */
  list<T>(collection: string, where: Where, limit?: number): Promise<T[]>;
  ping(): Promise<void>;
}

export class MemoryStore implements Store {
  private data = new Map<string, Map<string, unknown>>();
  private col(c: string) {
    let m = this.data.get(c);
    if (!m) this.data.set(c, (m = new Map()));
    return m;
  }
  async get<T>(c: string, id: string) {
    const v = this.col(c).get(id);
    return v === undefined ? null : (structuredClone(v) as T);
  }
  async set<T extends object>(c: string, id: string, data: T) {
    this.col(c).set(id, structuredClone(data));
  }
  async update<T extends object>(c: string, id: string, fn: (cur: T | null) => T) {
    const cur = this.col(c).get(id);
    const next = fn(cur === undefined ? null : (structuredClone(cur) as T));
    this.col(c).set(id, structuredClone(next));
    return structuredClone(next);
  }
  async delete(c: string, id: string) {
    this.col(c).delete(id);
  }
  async list<T>(c: string, where: Where, limit = 5000) {
    const out: T[] = [];
    for (const v of this.col(c).values()) {
      const rec = v as Record<string, unknown>;
      if (Object.entries(where).every(([k, val]) => rec[k] === val)) out.push(structuredClone(v) as T);
      if (out.length >= limit) break;
    }
    return out;
  }
  async ping() {}
}

export class FirestoreStore implements Store {
  private db: Firestore;
  constructor(projectId?: string) {
    this.db = new Firestore({ projectId, ignoreUndefinedProperties: true });
  }
  async get<T>(c: string, id: string) {
    const snap = await this.db.collection(c).doc(id).get();
    return snap.exists ? (snap.data() as T) : null;
  }
  async set<T extends object>(c: string, id: string, data: T) {
    await this.db.collection(c).doc(id).set(data as FirebaseFirestore.DocumentData);
  }
  async update<T extends object>(c: string, id: string, fn: (cur: T | null) => T) {
    const ref = this.db.collection(c).doc(id);
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const next = fn(snap.exists ? (snap.data() as T) : null);
      tx.set(ref, next as FirebaseFirestore.DocumentData);
      return next;
    });
  }
  async delete(c: string, id: string) {
    await this.db.collection(c).doc(id).delete();
  }
  async list<T>(c: string, where: Where, limit = 5000) {
    let q: FirebaseFirestore.Query = this.db.collection(c);
    for (const [k, v] of Object.entries(where)) q = q.where(k, "==", v);
    const snap = await q.limit(limit).get();
    return snap.docs.map((d) => d.data() as T);
  }
  async ping() {
    // A real read against the real database (readiness must not be a constant).
    await this.db.collection("spatial_buildings").limit(1).get();
  }
}

export const COL = {
  buildings: "spatial_buildings",
  floors: "spatial_floors",
  maps: "spatial_maps",
  nodes: "spatial_waypoints",
  edges: "spatial_edges",
  destinations: "spatial_destinations",
  anchors: "spatial_anchors",
  versions: "spatial_map_versions",
  sessions: "spatial_mapping_sessions",
  assets: "spatial_assets",
  audit: "spatial_audit_logs",
  events: "spatial_event_outbox",
} as const;

/** Graph documents (waypoints, edges, destinations) are keyed by map + client id. */
export const docKey = (mapId: string, id: string) => `${mapId}:${id}`;
