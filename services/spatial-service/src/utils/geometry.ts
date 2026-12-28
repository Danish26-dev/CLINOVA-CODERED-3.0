import type { Position, Traversal } from "../models/schemas.js";

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/** Frame: x = east, y = north, metres. Heading 0 = +y, increasing clockwise. */
export function distance(a: Position, b: Position): number {
  const dz = a.z !== undefined && b.z !== undefined ? a.z - b.z : 0;
  return Math.hypot(a.x - b.x, a.y - b.y, dz);
}

export function bearing(a: Position, b: Position): number {
  const deg = (Math.atan2(b.x - a.x, b.y - a.y) * 180) / Math.PI;
  return (deg + 360) % 360;
}

/** Signed turn in (-180, 180]; positive = clockwise (right). */
export function turnDelta(fromHeading: number, toHeading: number): number {
  let d = (toHeading - fromHeading) % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}

export function edgeMetrics(
  from: { floorId: string; position: Position },
  to: { floorId: string; position: Position },
  traversal: Traversal,
  provided: number | null | undefined,
): { distanceM: number | null; directionDeg: number | null } {
  if (from.floorId === to.floorId && traversal === "WALK") {
    return { distanceM: round(distance(from.position, to.position)), directionDeg: round(bearing(from.position, to.position), 1) };
  }
  // Vertical transitions: never invent a distance. Only a value the hospital supplied is kept.
  return { distanceM: provided ?? null, directionDeg: null };
}

export { round };
