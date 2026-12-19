// Development-only catalog check. Run in the Vite browser console after
// changing a vendor layout, the furniture fitting rules or the room cameras.
import { buildCatalog } from "./catalog/catalog";
import { interiorOf, itemRect, type Rect } from "./catalog/interior";
import { roomShot } from "./viewer/Inside";

export async function checkInteriors(base = "/") {
  const [cells, apartments] = await Promise.all(["cells.json", "apartments.json"].map(async (file) => {
    const response = await fetch(base + file);
    if (!response.ok) throw new Error(`Cannot load ${file} (${response.status})`);
    return response.json();
  }));
  const catalog = buildCatalog(cells, apartments);
  const issues: string[] = [];
  let shots = 0;
  for (const apt of catalog.apartments) {
    const { items, doors } = interiorOf(catalog, apt);
    const furniture = items.filter((item) => item.kind !== "rug");
    const leaves = doors.map(({ hinge: [x, y], width, swing: [sx, sy] }): Rect => {
      const a = x + sx * width, b = y + sy * width;
      return [Math.min(x, a), Math.min(y, b), Math.max(x, a), Math.max(y, b)];
    });
    for (const item of items) {
      if (!(item.w > 0 && item.d > 0)) issues.push(`${apt.id} invalid ${item.kind} dimensions`);
    }
    apt.rooms.forEach((room, i) => {
      shots++;
      const { eye: [x, y], dir: [dx, dy] } = roomShot(catalog, apt, i);
      const label = `${apt.id} room ${i} (${room.kind})`;
      const hit = ([a, b, c, d]: Rect, pad = 0, ahead = 0) =>
        x + dx * ahead > a - pad && x + dx * ahead < c + pad && y + dy * ahead > b - pad && y + dy * ahead < d + pad;
      if (!Number.isFinite(x + y + dx + dy) || Math.abs(Math.hypot(dx, dy) - 1) > 1e-4 ||
          !room.rects.some((rect) => hit(rect))) issues.push(`${label} invalid camera`);
      if (leaves.some((leaf) => hit(leaf, 0.13))) issues.push(`${label} camera at open door`);
      for (const item of furniture) {
        const rect = itemRect(item);
        if (hit(rect, 0.02)) issues.push(`${label} camera inside ${item.kind}`);
        if (["wardrobe", "fridge", "hall_storage"].includes(item.kind) && hit(rect, 0.02, 0.55)) {
          issues.push(`${label} facing nearby ${item.kind}`);
        }
      }
    });
  }
  if (issues.length) throw new Error(issues.join("\n"));
  return { apartments: catalog.apartments.length, shots };
}
