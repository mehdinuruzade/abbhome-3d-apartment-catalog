// Development-only catalog check. Run in the Vite browser console after
// changing a vendor layout, the furniture fitting rules or the room cameras.
import { buildCatalog } from "./catalog/catalog";
import { doorLeafTip, interiorOf, itemPoint, itemRect, type Rect } from "./catalog/interior";
import { doorways, floorTop, roomShot } from "./viewer/Inside";
import { buildInterior } from "./viewer/interiorBuild";
import { walkingPlan } from "./viewer/walk";
import { Mesh, MeshBasicMaterial, Raycaster, Vector3 } from "three";

async function loadPlans(base: string) {
  const [cells, apartments] = await Promise.all(["cells.json", "apartments.json"].map(async (file) => {
    const response = await fetch(base + file);
    if (!response.ok) throw new Error(`Cannot load ${file} (${response.status})`);
    return response.json();
  }));
  return buildCatalog(cells, apartments);
}

// Slower than the plan checks. Test the actual geometry, since an invisible
// collision barrier can still leave a view into an unmodelled corridor.
export async function checkEntranceMeshes(base = "/") {
  const catalog = await loadPlans(base);
  const ray = new Raycaster(), material = new MeshBasicMaterial();
  const issues: string[] = [];
  let hits = 0;
  try {
    for (const [i, apt] of catalog.apartments.entries()) {
      if (i % 6 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
      const entries = doorways(catalog, apt).filter((d) => d.rooms.includes(-1));
      if (entries.length !== 1) {
        issues.push(`${apt.id} expected one entrance`);
        continue;
      }
      const { mid: [x, y], door: { swing: [dx, dy], width } } = entries[0];
      const top = floorTop(catalog, apt);
      const built = buildInterior(catalog, apt, top);
      try {
        const geometry = built.geoms.get("entrance");
        if (!geometry) {
          issues.push(`${apt.id} missing entrance mesh`);
          continue;
        }
        const mesh = new Mesh(geometry, material);
        const direction = new Vector3(-dx, -dy, 0);
        for (const f of [-0.41, 0, 0.41]) for (const z of [0.15, 1.52, 1.99]) {
          ray.set(new Vector3(x + 0.6 * dx + f * width * dy, y + 0.6 * dy - f * width * dx, top + z), direction);
          const [hit] = ray.intersectObject(mesh);
          // The near face of the 60 mm door is 570 mm from the probe.
          if (!hit || Math.abs(hit.distance - 0.57) > 0.02) issues.push(`${apt.id} entrance gap at ${f}, ${z} m`);
          else hits++;
        }
      } finally {
        built.geoms.forEach((g) => g.dispose());
        built.ceiling.geoms.forEach((g) => g.dispose());
      }
    }
  } finally {
    material.dispose();
  }
  if (issues.length) throw new Error(issues.join("\n"));
  return { apartments: catalog.apartments.length, hits };
}

export async function checkInteriors(base = "/") {
  const catalog = await loadPlans(base);
  const issues: string[] = [];
  const overlap = (a: Rect, b: Rect) => Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 0.001 &&
    Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 0.001;
  let shots = 0, conversions = 0;
  for (const apt of catalog.apartments) {
    const { items, doors } = interiorOf(catalog, apt);
    const furniture = items.filter((item) => item.kind !== "rug");
    const leaves = doors.map((door): Rect => {
      const [x, y] = door.hinge, [a, b] = doorLeafTip(door);
      return [Math.min(x, a), Math.min(y, b), Math.max(x, a), Math.max(y, b)];
    });
    const edges = doorways(catalog, apt);
    const entries = edges.filter((d) => d.rooms.includes(-1));
    if (entries.length !== 1 || !entries[0].door.entrance || doors.filter((d) => d.entrance).length !== 1 ||
        !entries[0].rooms.some((i) => apt.rooms[i]?.kind === "hall")) {
      issues.push(`${apt.id} missing or ambiguous entrance`);
    } else {
      const { door, mid } = entries[0];
      const [x, y] = doorLeafTip(door);
      if (Math.hypot((x + door.hinge[0]) / 2 - mid[0], (y + door.hinge[1]) / 2 - mid[1]) > 0.001) {
        issues.push(`${apt.id} entrance is open`);
      }
    }
    const walk = walkingPlan(catalog, apt);
    for (const { mid: [x, y], rooms, door: { swing: [dx, dy] } } of edges) {
      // Approach from the side the leaf opens into, then walk back through.
      const start: [number, number] = [x + dx * 0.35, y + dy * 0.35];
      const end = walk.move(...start, -dx * 0.7, -dy * 0.7);
      if (rooms.includes(-1)) {
        if (walk.roomAt(...end) < 0 || Math.hypot(end[0] - x, end[1] - y) < 0.19) {
          issues.push(`${apt.id} can walk through the front door`);
        }
      } else {
        const [u, v] = walk.move(...end, dx * 0.7, dy * 0.7);
        if (Math.hypot(end[0] - x + dx * 0.35, end[1] - y + dy * 0.35) > 0.001 ||
            Math.hypot(u - start[0], v - start[1]) > 0.001) {
          issues.push(`${apt.id} blocked passage between rooms ${rooms.join(" and ")}`);
        }
      }
    }
    // No bedroom should be the only route to the kitchen, lounge or main bath.
    const reached = new Set([-1]);
    for (let n = 0; n < apt.rooms.length; n++) {
      for (const { rooms } of edges) {
        if (rooms.some((i) => reached.has(i) && (i < 0 || ["hall", "living", "kitchen"].includes(apt.rooms[i].kind)))) {
          rooms.forEach((i) => reached.add(i));
        }
      }
    }
    if (!apt.rooms.some((r, i) => r.kind === "bathroom" && reached.has(i))) issues.push(`${apt.id} no shared bathroom`);
    const sweeps: Rect[] = [];
    // A turned tower reverses both endpoints.
    for (const [i, door] of doors.entries()) {
      const { a, b, width, swing: [sx, sy] } = door;
      const sweep: Rect = [Math.min(a[0], b[0]) + Math.min(0, sx * width), Math.min(a[1], b[1]) + Math.min(0, sy * width),
        Math.max(a[0], b[0]) + Math.max(0, sx * width), Math.max(a[1], b[1]) + Math.max(0, sy * width)];
      if (sweeps.some((r) => overlap(r, sweep))) issues.push(`${apt.id} conflicting door ${i}`);
      sweeps.push(sweep);
    }
    const footprints = furniture.map((it) => itemRect(it));
    footprints.forEach((rect, i) => {
      if (sweeps.some((r) => overlap(r, rect))) issues.push(`${apt.id} door hits ${furniture[i].kind}`);
      if (footprints.slice(0, i).some((r) => overlap(r, rect))) issues.push(`${apt.id} overlap at ${furniture[i].kind}`);
    });
    if (apt.rooms.some((r) => r.kitchenette)) {
      conversions++;
      if (apt.bedrooms !== 1 || apt.rooms.filter((r) => r.kind === "bedroom").length !== 1 ||
          apt.rooms.some((r) => r.kind === "kitchen") ||
          Math.abs(apt.rooms.reduce((sum, r) => sum + r.area_m2, 0) - apt.area_m2) > 0.001) {
        issues.push(`${apt.id} inconsistent conversion`);
      }
    }
    for (const item of items) {
      if (!(item.w > 0 && item.d > 0)) issues.push(`${apt.id} invalid ${item.kind} dimensions`);
    }
    apt.rooms.forEach((room, i) => {
      shots++;
      const { eye: [x, y], dir: [dx, dy] } = roomShot(catalog, apt, i);
      const label = `${apt.id} room ${i} (${room.kind})`;
      const ensuite = room.kind === "bathroom" && edges.some((d) => d.rooms.includes(i) &&
        d.rooms.some((j) => reached.has(j) && apt.rooms[j]?.kind === "bedroom"));
      if (!reached.has(i) && !ensuite) issues.push(`${label} unreachable or through a private room`);
      const fixtures = furniture.filter((it) => {
        const [u, v] = itemPoint(it, 0, it.d / 2);
        return room.rects.some(([a, b, c, d]) => a < u && u < c && b < v && v < d);
      });
      const has = (kind: string) => fixtures.some((it) => it.kind === kind);
      if (room.kitchenette && (!has("sofa") || !has("fridge") || !has("dining") ||
          !fixtures.some((it) => it.kind === "kitchen" && it.w >= 1.7))) issues.push(`${label} incomplete studio`);
      if (room.kind === "bedroom" && (!has("bed") || !has("wardrobe"))) issues.push(`${label} incomplete bedroom`);
      if (room.kind === "bathroom" && (!has("toilet") || !has("basin") || !(has("bath") || has("shower")))) {
        issues.push(`${label} incomplete bathroom`);
      }
      const hit = ([a, b, c, d]: Rect, pad = 0, ahead = 0) =>
        x + dx * ahead > a - pad && x + dx * ahead < c + pad && y + dy * ahead > b - pad && y + dy * ahead < d + pad;
      if (!Number.isFinite(x + y + dx + dy) || Math.abs(Math.hypot(dx, dy) - 1) > 1e-4 ||
          !room.rects.some((rect) => hit(rect))) issues.push(`${label} invalid camera`);
      const studio = room.kind === "hall" && room.rects.length === 1 &&
        edges.find((d) => d.rooms.includes(i) && d.rooms.some((j) => apt.rooms[j]?.kitchenette));
      if (studio) {
        if (sweeps.some((r) => hit(r, 0.1))) issues.push(`${label} starts in a door swing`);
        const distance = Math.hypot(studio.mid[0] - x, studio.mid[1] - y);
        if (Math.hypot(x + dx * distance - studio.mid[0], y + dy * distance - studio.mid[1]) > 0.1) {
          issues.push(`${label} studio doorway out of view`);
        }
      }
      if (leaves.some((leaf) => hit(leaf, 0.13))) issues.push(`${label} camera at door`);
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
  return { apartments: catalog.apartments.length, conversions, shots };
}
