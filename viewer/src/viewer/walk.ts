import type { Catalog } from "../catalog/catalog";
import { interiorOf, itemRect, WALL_THICKNESS, type Point, type Rect } from "../catalog/interior";
import type { Apartment } from "../catalog/types";

/** A horizontal slice of the furnished plan. Doorways are already cut out of
 * the walls. The front door leads outside the simulation and stays blocked. */
export function walkingPlan(catalog: Catalog, apt: Apartment) {
  const { walls, doors, items } = interiorOf(catalog, apt);
  const solids: Rect[] = [];
  for (const it of items) {
    if (it.kind === "rug") continue;
    // A single box around the table and chairs blocks the path past
    // the planters on the 1B balcony. Use the narrower chair footprints.
    if (it.kind === "bistro") {
      const x = it.w / 2, y = it.d / 2;
      solids.push(itemRect(it, -0.3, y - 0.3, 0.3, y + 0.3),
        itemRect(it, -x, y - 0.18, x, y + 0.18));
    } else if (it.kind === "plant") {
      const x = it.w / 2 - 0.06;
      solids.push(itemRect(it, -x, 0.06, x, it.d - 0.06));
    } else solids.push(itemRect(it));
  }
  const line = ([x, y]: Point, [u, v]: Point, pad: number) =>
    solids.push([Math.min(x, u) - pad, Math.min(y, v) - pad, Math.max(x, u) + pad, Math.max(y, v) + pad]);
  for (const w of walls) line(w.a, w.b, WALL_THICKNESS[w.kind] / 2);
  for (const { hinge, swing, width } of doors) {
    line(hinge, [hinge[0] + width * swing[0], hinge[1] + width * swing[1]], 0.035);
  }
  if (doors.length) line(doors[0].a, doors[0].b, 0.08);
  const roomAt = (x: number, y: number) => apt.rooms.findIndex((room) =>
    room.rects.some(([l, b, r, t]) => x >= l && x <= r && y >= b && y <= t));
  const distanceSq = (x: number, y: number, [l, b, r, t]: Rect) =>
    Math.max(l - x, x - r, 0) ** 2 + Math.max(b - y, y - t, 0) ** 2;
  // A camera shot may begin close to an object. Allow stepping away from it.
  function clear(x: number, y: number, fromX: number, fromY: number) {
    for (const rect of solids) {
      const d = distanceSq(x, y, rect);
      if (d < 0.19 ** 2 && d <= distanceSq(fromX, fromY, rect)) return false;
    }
    return roomAt(x, y) >= 0;
  }
  function move(x: number, y: number, dx: number, dy: number): Point {
    // Short steps prevent tunnelling on a slow frame. Resolve axes separately
    // to slide alongside a wall when approaching a doorway at an angle.
    const steps = Math.ceil(Math.hypot(dx, dy) / 0.045);
    for (let i = 0; i < steps; i++) {
      const nx = x + dx / steps, ny = y + dy / steps;
      if (dx && clear(nx, y, x, y)) x = nx;
      if (dy && clear(x, ny, x, y)) y = ny;
    }
    return [x, y];
  }
  return { move, roomAt };
}
