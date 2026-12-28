import type { AddressInfo } from "node:net";
import { createServer, type Server } from "node:http";
import { buildDeps, createApp } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { DEV_ADMIN_KEY, DEV_SERVICE_KEY, DEV_VIEWER_KEY } from "../src/middleware/auth.js";
import { DEMO_BUILDING_ID, DEMO_FLOORS, DEMO_HOSPITAL_ID } from "../src/services/demo/demoSeed.js";

process.env.SPATIAL_LOG_LEVEL = "silent";
export const OTHER_HOSPITAL = "OTHER-HOSPITAL";
export { DEMO_BUILDING_ID, DEMO_FLOORS, DEMO_HOSPITAL_ID, DEV_ADMIN_KEY, DEV_SERVICE_KEY, DEV_VIEWER_KEY };

export const OTHER_KEY = "other-hospital-key-0123456789";

// 1x1 PNG
export const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

export async function startServer(env: Record<string, string> = {}) {
  const cfg = loadConfig({
    NODE_ENV: "test",
    SPATIAL_PERSISTENCE: "memory",
    SPATIAL_OBJECT_STORE: "memory",
    CLINOVA_FRONTEND_BASE_URL: "https://clinova.test",
    SPATIAL_API_KEYS: JSON.stringify([{ name: "other-admin", key: OTHER_KEY, role: "admin", hospitalIds: [OTHER_HOSPITAL] }]),
    ...env,
  } as NodeJS.ProcessEnv);
  const built = createApp(buildDeps(cfg));
  const server: Server = createServer(built.app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  async function call(method: string, path: string, opts: { key?: string | null; session?: string; body?: unknown; raw?: Buffer; contentType?: string } = {}) {
    const headers: Record<string, string> = {};
    if (opts.key !== null && !opts.session) headers.authorization = `Bearer ${opts.key ?? DEV_ADMIN_KEY}`;
    if (opts.session) headers["x-mapping-token"] = opts.session;
    let body: BodyInit | undefined;
    if (opts.raw) {
      headers["content-type"] = opts.contentType ?? "image/png";
      body = new Uint8Array(opts.raw);
    } else if (opts.body !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(opts.body);
    }
    const res = await fetch(base + path, { method, headers, body });
    const ct = res.headers.get("content-type") || "";
    const data = ct.includes("json") ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, data: data as any, headers: res.headers };
  }
  return { ...built, base, call, close: () => new Promise<void>((r) => server.close(() => r())) };
}

export type TestServer = Awaited<ReturnType<typeof startServer>>;

/** Creates a blank hospital with a building and two floors. */
export async function blankBuilding(s: TestServer, hospitalId = DEMO_HOSPITAL_ID, key?: string) {
  const buildingId = `B-${Math.random().toString(36).slice(2, 8)}`;
  await s.call("POST", `/api/v1/hospitals/${hospitalId}/buildings`, { key, body: { buildingId, name: "Test Block" } });
  const f0 = await s.call("POST", `/api/v1/buildings/${buildingId}/floors`, { key, body: { floorId: `${buildingId}-L0`, level: 0, name: "Ground", elevationM: 0 } });
  const f1 = await s.call("POST", `/api/v1/buildings/${buildingId}/floors`, { key, body: { floorId: `${buildingId}-L1`, level: 1, name: "First", elevationM: 4.2 } });
  const map = await s.call("POST", "/api/v1/maps", { key, body: { hospitalId, buildingId } });
  return { buildingId, ground: f0.data.floor.id as string, first: f1.data.floor.id as string, mapId: map.data.map.id as string };
}

export const node = (id: string, floorId: string, type: string, x: number, y: number, extra: Record<string, unknown> = {}) => ({ id, floorId, type, label: id, position: { x, y }, verified: true, ...extra });
export const edge = (id: string, a: string, b: string, extra: Record<string, unknown> = {}) => ({ id, fromNodeId: a, toNodeId: b, ...extra });
