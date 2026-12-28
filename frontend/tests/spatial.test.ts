// Run from services/spatial-service tooling:  see docs/spatial/DEPLOYMENT.md ("Tests").
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { detectCapabilities } from "../src/features/spatial-studio/arCapabilities.ts";
import { arToFloor, initialState, localIssues, reduce, toPatch, fromPatch, type PencilState } from "../src/features/spatial-studio/pencilModel.ts";

describe("AR capability detection", () => {
  it("chooses WebXR AR only when immersive-ar is confirmed on a secure page", async () => {
    const r = await detectCapabilities({ isSecureContext: true, navigator: { mediaDevices: { getUserMedia: () => 0 }, xr: { isSessionSupported: async (m) => m === "immersive-ar" }, geolocation: {} }, BarcodeDetector: class {} });
    assert.equal(r.mode, "WEBXR_AR");
    assert.equal(r.immersiveAr, true);
    assert.equal(r.qrScan, true);
  });

  it("falls back to floor plan mode when WebXR is missing and says it is not AR", async () => {
    const r = await detectCapabilities({ isSecureContext: true, navigator: { mediaDevices: { getUserMedia: () => 0 }, userAgent: "Chrome Android" } });
    assert.equal(r.mode, "FLOOR_PLAN");
    assert.equal(r.immersiveAr, false);
    assert.ok(r.notes.some((n) => /not augmented reality/.test(n)));
  });

  it("explains iOS limits", async () => {
    const r = await detectCapabilities({ isSecureContext: true, navigator: { userAgent: "iPhone" } });
    assert.equal(r.mode, "FLOOR_PLAN");
    assert.ok(r.notes.some((n) => /iPhone/.test(n)));
  });

  it("falls back when WebXR exists but immersive-ar is refused or throws", async () => {
    const no = await detectCapabilities({ isSecureContext: true, navigator: { xr: { isSessionSupported: async () => false } } });
    assert.equal(no.mode, "FLOOR_PLAN");
    const boom = await detectCapabilities({ isSecureContext: true, navigator: { xr: { isSessionSupported: async () => { throw new Error("x"); } } } });
    assert.equal(boom.mode, "FLOOR_PLAN");
  });

  it("never reports AR on an insecure page", async () => {
    const r = await detectCapabilities({ isSecureContext: false, navigator: { xr: { isSessionSupported: async () => true } } });
    assert.equal(r.mode, "FLOOR_PLAN");
    assert.ok(r.notes.some((n) => /HTTPS/.test(n)));
  });
});

const add = (s: PencilState, x: number, y: number, extra = {}) => reduce(s, { t: "addPoint", floorId: "F", x, y, type: "WAYPOINT", connect: true, accessible: true, restricted: false, ...extra });

describe("pencil model", () => {
  it("draws a connected path and supports undo and redo", () => {
    let s = initialState();
    s = add(s, 0, 0, { type: "ENTRANCE" });
    s = add(s, 0, 5);
    s = add(s, 5, 5);
    assert.equal(s.doc.nodes.length, 3);
    assert.equal(s.doc.edges.length, 2);
    s = reduce(s, { t: "undo" });
    assert.equal(s.doc.nodes.length, 2);
    s = reduce(s, { t: "redo" });
    assert.equal(s.doc.nodes.length, 3);
    s = reduce(s, { t: "undo" });
    s = add(s, 9, 9);
    assert.equal(s.future.length, 0, "a new action clears redo");
  });

  it("starts a new path after endPath and deletes a node with its edges and destination", () => {
    let s = initialState();
    s = add(s, 0, 0, { type: "ENTRANCE" });
    s = add(s, 0, 5);
    const mid = s.doc.nodes[1].id;
    s = reduce(s, { t: "addDestination", nodeId: mid, name: "OPD", airgents: [] });
    s = reduce(s, { t: "endPath" });
    s = add(s, 20, 20);
    assert.equal(s.doc.edges.length, 1, "new path is not joined to the old one");
    s = reduce(s, { t: "delete", id: mid });
    assert.equal(s.doc.nodes.length, 2);
    assert.equal(s.doc.edges.length, 0);
    assert.equal(s.doc.destinations.length, 0);
  });

  it("never marks stairs segments accessible and marks restricted segments restricted", () => {
    let s = initialState();
    s = add(s, 0, 0);
    s = add(s, 0, 3, { type: "STAIRS" });
    assert.equal(s.doc.edges[0].accessible, false);
    s = add(s, 0, 6, { restricted: true });
    assert.equal(s.doc.edges[1].restricted, true);
  });

  it("reports unconnected destinations before submit", () => {
    let s = initialState();
    s = add(s, 0, 0, { type: "ENTRANCE" });
    s = add(s, 0, 4);
    s = reduce(s, { t: "endPath" });
    s = add(s, 30, 30, { type: "OPD" });
    s = reduce(s, { t: "addDestination", nodeId: s.doc.nodes[2].id, name: "Lost OPD", airgents: [] });
    assert.ok(localIssues(s.doc).some((m) => /Lost OPD/.test(m)));
  });

  it("round-trips through the service patch format using floor-relative frames", () => {
    let s = initialState();
    s = add(s, 1.23456789, 2);
    s = add(s, 3, 4);
    const patch = toPatch(s.doc);
    assert.ok(patch.nodes.every((n) => n.coordinateFrame === "FLOOR"));
    assert.equal(patch.nodes[0].position.x, 1.235);
    assert.equal(fromPatch(patch).edges.length, 1);
  });
});

describe("AR to floor conversion", () => {
  const ref = { floorX: 10, floorY: 20, headingDeg: 0, worldX: 1, worldZ: 1, yawRad: 0, source: "QR_ANCHOR" as const };
  const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);

  it("walking forward moves along the reference heading", () => {
    // yaw 0 faces -z in three.js. Walking 5 m forward changes z by -5.
    const p = arToFloor(ref, 1, 1 - 5);
    close(p.x, 10);
    close(p.y, 25);
  });

  it("walking right moves right of the heading", () => {
    const p = arToFloor(ref, 1 + 3, 1);
    close(p.x, 13);
    close(p.y, 20);
  });

  it("applies the reference heading", () => {
    const east = { ...ref, headingDeg: 90 };
    const p = arToFloor(east, 1, 1 - 5);
    close(p.x, 15);
    close(p.y, 20);
  });

  it("compensates for the viewer's yaw at the reference", () => {
    // Viewer turned 90 degrees left (yaw +90deg about y). Forward is now -x.
    const turned = { ...ref, yawRad: Math.PI / 2 };
    const p = arToFloor(turned, 1 - 5, 1);
    close(p.x, 10);
    close(p.y, 25);
  });
});
