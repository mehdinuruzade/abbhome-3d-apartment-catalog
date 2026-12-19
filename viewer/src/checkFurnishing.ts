// Offline only. Check a continuous route from the front door to the places a
// buyer actually needs to stand, using the same obstacles as keyboard walking.
import type { Catalog } from "./catalog/catalog";
import type { Apartment } from "./catalog/types";
import { interiorOf, itemPoint, itemRect, GLASS_CLEARANCE, needsSolidWall, overlaps, wallRect, type Door, type ItemKind, type Rect } from "./catalog/interior";
import { walkingPlan } from "./viewer/walk";

// Project design targets, in metres. These are clearance probes for the
// furnished demo. The fixed 700 mm bathroom openings have projecting jambs.
const step = 0.02;
const primaryRadius = 0.31;
const bathroomRadius = 0.28;
const frontClearance: Partial<Record<ItemKind, number>> = {
  kitchen: 0.9, fridge: 0.85, wardrobe: 0.6, hall_storage: 0.7, bed: 0.6,
  basin: 0.5, washer: 0.5, toilet: 0.4, sofa: 0.35,
};

// Rasterize only the actual room polygons. Dilate obstacles by a walking
// radius, then flood from just inside the entry without diagonal shortcuts.
// 0 = blocked, 1 = open but disconnected, 2 = reachable.
function routes(apt: Apartment, walk: ReturnType<typeof walkingPlan>, entry: Door, radius: number) {
  const { solids, roomAt } = walk;
  const rooms = apt.rooms.flatMap((room) => room.rects);
  const x0 = Math.min(...rooms.map((r) => r[0])) - step;
  const y0 = Math.min(...rooms.map((r) => r[1])) - step;
  const nx = Math.ceil((Math.max(...rooms.map((r) => r[2])) - x0) / step) + 2;
  const ny = Math.ceil((Math.max(...rooms.map((r) => r[3])) - y0) / step) + 2;
  const grid = new Uint8Array(nx * ny);
  const each = ([l, b, r, t]: Rect, visit: (k: number, x: number, y: number) => void) => {
    const right = Math.min(nx - 1, Math.floor((r - x0) / step));
    const top = Math.min(ny - 1, Math.floor((t - y0) / step));
    for (let j = Math.max(0, Math.ceil((b - y0) / step)); j <= top; j++) {
      for (let i = Math.max(0, Math.ceil((l - x0) / step)); i <= right; i++) {
        visit(j * nx + i, x0 + i * step, y0 + j * step);
      }
    }
  };
  for (const r of rooms) each(r, (k) => { grid[k] = 1; });
  for (const [l, b, r, t] of solids) {
    each([l - radius, b - radius, r + radius, t + radius], (k, x, y) => {
      if (Math.max(l - x, x - r, 0) ** 2 + Math.max(b - y, y - t, 0) ** 2 < radius ** 2) grid[k] = 0;
    });
  }
  const [dx, dy] = entry.swing;
  const sx = (entry.a[0] + entry.b[0]) / 2 + 0.5 * dx;
  const sy = (entry.a[1] + entry.b[1]) / 2 + 0.5 * dy;
  const start = Math.round((sy - y0) / step) * nx + Math.round((sx - x0) / step);
  if (!grid[start]) return null;
  const queue = new Uint32Array(grid.length);
  let size = 1;
  queue[0] = start;
  grid[start] = 2;
  const offsets = [1, -1, nx, -nx];
  for (let i = 0; i < size; i++) {
    for (const offset of offsets) {
      const next = queue[i] + offset;
      if (grid[next] === 1) { grid[next] = 2; queue[size++] = next; }
    }
  }
  return (r: Rect, room: number) => {
    let found = false;
    each(r, (k, x, y) => { if (!found && grid[k] === 2 && roomAt(x, y) === room) found = true; });
    return found;
  };
}

export function checkFurnishing(catalog: Catalog, apt: Apartment): string[] {
  const { items, walls, doors } = interiorOf(catalog, apt);
  const walk = walkingPlan(catalog, apt);
  const issues: string[] = [];
  const entry = doors.find((d) => d.entrance);
  if (!entry || !apt.rooms.length) return ["missing entrance or room plan"];
  const main = routes(apt, walk, entry, primaryRadius);
  const bath = routes(apt, walk, entry, bathroomRadius);
  if (!main || !bath) return ["blocked entrance landing"];
  const reaches = (r: Rect, room: number) => (apt.rooms[room]?.kind === "bathroom" ? bath : main)(r, room);

  const furniture = items.filter((it) => it.kind !== "rug");
  const footprints = furniture.map((it) => itemRect(it));
  const roomIds = furniture.map((it) => walk.roomAt(...itemPoint(it, 0, it.d / 2)));
  const windows = walls.filter((w) => w.kind === "window" || w.kind === "glazing");
  apt.rooms.forEach((room, i) => {
    const name = `${room.kind} ${i}`;
    if (!room.rects.some((r) => reaches(r, i))) issues.push(`unreachable ${name}`);
    const has = (kind: ItemKind) => furniture.some((it, j) => roomIds[j] === i && it.kind === kind);
    const cooking = room.kind === "kitchen" || room.kitchenette;
    if (cooking && (!has("fridge") || !furniture.some((it, j) =>
      roomIds[j] === i && it.kind === "kitchen" && it.w >= 1.7))) issues.push(`missing cooking facilities in ${name}`);
    if (room.kind === "bedroom" && (!has("wardrobe") || !has("bed"))) issues.push(`incomplete ${name}`);
    if (room.kind === "living" && !has("sofa")) issues.push(`missing sofa in ${name}`);
    if (room.kind === "bathroom" && (!has("toilet") || !has("basin") || !(has("bath") || has("shower")))) {
      issues.push(`incomplete ${name}`);
    }
    if (["living", "bedroom", "kitchen"].includes(room.kind) && !windows.some((w) =>
      room.rects.some((r) => overlaps(wallRect(w), r)) && reaches(wallRect(w, 0.95), i))) {
      issues.push(`no reachable window or glazing in ${name}`);
    }
  });
  if (!furniture.some((it) => it.kind === "dining")) issues.push("missing dining area");

  // A door must still open fully even if it is shown closed in the tour.
  const landings = doors.map(({ a, b, swing: [x, y], width }): Rect => [
    Math.min(a[0], b[0]) + Math.min(x * width, -x * 0.7), Math.min(a[1], b[1]) + Math.min(y * width, -y * 0.7),
    Math.max(a[0], b[0]) + Math.max(x * width, -x * 0.7), Math.max(a[1], b[1]) + Math.max(y * width, -y * 0.7),
  ]);
  for (const [i, it] of furniture.entries()) {
    const { w, d, kind } = it;
    const room = roomIds[i];
    const radius = apt.rooms[room]?.kind === "bathroom" ? bathroomRadius : primaryRadius;
    const name = `${kind} in room ${room}`;
    const rect = footprints[i];
    if (room < 0 || w <= 0 || d <= 0 || !apt.rooms[room].rects.some(([l, b, r, t]) =>
      rect[0] >= l - 0.001 && rect[1] >= b - 0.001 && rect[2] <= r + 0.001 && rect[3] <= t + 0.001)) {
      issues.push(`invalid footprint for ${name}`);
    }
    if (footprints.slice(0, i).some((other) => overlaps(rect, other))) issues.push(`overlap at ${name}`);
    for (const wall of walls) {
      if (overlaps(rect, wallRect(wall))) issues.push(`${name} intersects ${wall.kind}`);
      if ((wall.kind === "window" || wall.kind === "glazing") && needsSolidWall(kind) &&
          overlaps(rect, wallRect(wall, GLASS_CLEARANCE))) issues.push(`${name} blocks ${wall.kind}`);
    }
    if (landings.some((zone) => overlaps(zone, rect))) issues.push(`door swing or landing at ${name}`);
    const clear = frontClearance[kind];
    if (clear) {
      const aisle = itemRect(it, -w / 2, d, w / 2, d + clear);
      if (footprints.some((other, j) => i !== j && overlaps(aisle, other)) ||
          walls.some((wall) => overlaps(aisle, wallRect(wall)))) issues.push(`blocked working aisle at ${name}`);
    }
    const usable = (l: number, b: number, r: number, t: number) => reaches(itemRect(it, l, b, r, t), room);
    if (kind === "bed") {
      for (const s of [-1, 1]) {
        if (!usable(s * (w / 2 + radius), 0.55, s * (w / 2 + 0.55), d - 0.15)) issues.push(`blocked side ${s} of ${name}`);
      }
    } else if (kind === "shower") {
      if (!usable(-w / 2, d + radius, -w / 2 + 0.58, d + 0.55)) issues.push(`no access to screen opening at ${name}`);
    } else if (clear || kind === "bath") {
      if (!usable(-w * 0.42, d + radius, w * 0.42, d + 0.55)) issues.push(`no front access to ${name}`);
    } else if (kind === "chair") {
      if (!usable(-w / 2, -0.6, w / 2, -radius)) issues.push(`no pull-out space for ${name}`);
    } else if (kind === "dining" || kind === "bistro") {
      if (![-1, 1].some((s) => usable(s * (w / 2 + radius), 0, s * (w / 2 + 0.55), d))) issues.push(`no side access to ${name}`);
    }
  }
  return issues;
}
