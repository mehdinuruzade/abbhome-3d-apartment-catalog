// Writes blender/plans/interiors.json: one typical floor of tower A (all its
// apartments with rooms, walls, doors and furniture from the catalog's own
// interior generator, viewer/src/catalog/interior.ts, plus the core's lifts and
// stairs), for blender/plans/render_plans.py.
//
//     node blender/plans/export_interiors.mjs [floor=5] [out=blender/plans/interiors.json]
//     node blender/plans/export_interiors.mjs --check   # read-only, includes every tower and floor
//
// Hooks let Node load the viewer's TypeScript as it is: the resolve hook adds
// the ".ts" its imports leave out (Vite resolves them there) and stands in for
// three.js, which interior.ts only reaches through geometry.ts and never calls;
// the load hook compiles with the viewer's own esbuild, since interior.ts uses
// parameter properties, which Node's type stripping does not accept.

import { createRequire, registerHooks } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { existsSync } from "node:fs";

const THREE_STUB = "data:text/javascript," + encodeURIComponent(
  ["BufferGeometry", "Float32BufferAttribute", "InstancedMesh", "Matrix4"]
    .map((n) => `export class ${n} {}`).join("\n"));

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const esbuild = createRequire(`${ROOT}/viewer/package.json`)("esbuild");

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "three") return { url: THREE_STUB, shortCircuit: true };
    if (specifier.startsWith(".") && context.parentURL?.startsWith("file:") && !/\.[cm]?[jt]sx?$/.test(specifier)) {
      const base = fileURLToPath(new URL(specifier, context.parentURL));
      for (const ext of [".ts", ".tsx"]) {
        if (existsSync(base + ext)) return { url: pathToFileURL(base + ext).href, shortCircuit: true };
      }
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (!/\.tsx?$/.test(url)) return next(url, context);
    const source = readFileSync(fileURLToPath(url), "utf8");
    const { code } = esbuild.transformSync(source, { loader: url.endsWith("x") ? "tsx" : "ts", format: "esm" });
    return { format: "module", source: code, shortCircuit: true };
  },
});
const check = process.argv.includes("--check");
const args = process.argv.slice(2).filter((arg) => arg !== "--check");
const FLOOR = Number(args[0] ?? 5);
const OUT = resolve(args[1] ?? `${ROOT}/blender/plans/interiors.json`);
const TOWER = "A";

const { doorLeafTip, interiorOf, OPPOSITE } = await import(pathToFileURL(`${ROOT}/viewer/src/catalog/interior.ts`).href);
const cellsFile = JSON.parse(readFileSync(`${ROOT}/web/cells.json`, "utf8"));
const aptsFile = JSON.parse(readFileSync(`${ROOT}/web/apartments.json`, "utf8"));

const catalog = { cells: cellsFile.cells, towers: cellsFile.towers };
const r3 = (v) => (Array.isArray(v) ? v.map(r3) : typeof v === "number" ? Math.round(v * 1000) / 1000 : v);
const planDoor = (d, point = r3) => ({
  a: point(d.a), b: point(d.b), hinge: point(d.hinge), tip: point(doorLeafTip(d)), entrance: d.entrance,
});

const apartments = aptsFile.apartments
  .filter((a) => a.tower === TOWER && a.floor === FLOOR)
  .map((apt) => {
    const { walls, doors, items } = interiorOf(catalog, apt);
    const cells = apt.cells.map((id) => cellsFile.cells.find((c) => c.id === id));
    return {
      id: apt.id,
      id_pattern: `${TOWER}-F{floor}-${apt.type}`,
      number: apt.number,
      type: apt.type,
      position: apt.position,
      area_m2: apt.area_m2,
      rooms: apt.rooms.map((r) => ({ name: r.name, name_en: r.name_en, kind: r.kind, area_m2: r.area_m2, rects: r3(r.rects) })),
      cells: cells.map((c) => ({ id: c.id, label: c.label, rect: r3(c.rect) })),
      walls: walls.map((w) => ({ kind: w.kind, a: r3(w.a), b: r3(w.b) })),
      doors: doors.map((d) => planDoor(d)),
      items: items.map((i) => ({ kind: i.kind, at: r3(i.at), w: r3(i.w), d: r3(i.d), facing: i.facing })),
    };
  });

const tower = cellsFile.towers.find((t) => t.id === TOWER);
const coreCells = cellsFile.cells.filter((c) => c.tower === TOWER && c.floor === FLOOR && c.kind === "core");
const out = {
  source: "viewer/src/catalog/interior.ts via blender/plans/export_interiors.mjs",
  units: "m; building coordinates, x east, y north",
  tower: TOWER,
  floor: FLOOR,
  tower_rect: tower.rect,
  apartments,
  core: {
    cells: coreCells.map((c) => ({ id: c.id, label: c.label, rect: r3(c.rect) })),
    features: cellsFile.core_plan.towers[TOWER].map((f) => ({ ...f, rect: r3(f.rect) })),
  },
};
if (!apartments.length) throw new Error(`No apartment plans for ${TOWER} floor ${FLOOR}`);
if (check) {
  if (readFileSync(OUT, "utf8") !== JSON.stringify(out, null, 1)) {
    throw new Error(`Stale Blender input at ${OUT}. Export the interiors and rebuild the plans.`);
  }
  // A rendered plan is reused by type. Compare in the reference tower's
  // coordinates before relying on that one image for every copy.
  const { checkFurnishing } = await import(pathToFileURL(`${ROOT}/viewer/src/checkFurnishing.ts`).href);
  let pieces = 0;
  const layouts = new Map(apartments.map((a) => [a.type, a]));
  // A translated half-millimetre coordinate can round either way.
  const samePoint = (p, q) => p.every((v, i) => Math.abs(Math.round(v * 1000) - Math.round(q[i] * 1000)) <= 1);
  const sameDoor = (p, q) => p.entrance === q.entrance &&
    ["a", "b", "hinge", "tip"].every((key) => samePoint(p[key], q[key]));
  for (const apt of aptsFile.apartments) {
    const plan = layouts.get(apt.type);
    if (!plan) throw new Error(`${apt.id} has no matching plan in tower ${TOWER} floor ${FLOOR}`);
    const source = catalog.towers.find((t) => t.id === apt.tower);
    const sign = source.turn === tower.turn ? 1 : -1;
    const transform = (p) => r3(p.map((v, i) => tower.offset[i] + sign * (v - source.offset[i])));
    const interior = interiorOf(catalog, apt);
    const issues = checkFurnishing(catalog, apt);
    if (issues.length) throw new Error(`${apt.id}: ${issues.join("; ")}`);
    pieces += interior.items.length;
    if (plan.items.length !== interior.items.length || interior.items.some((it, i) => {
      const ref = plan.items[i];
      return it.kind !== ref.kind || (sign < 0 ? OPPOSITE[it.facing] : it.facing) !== ref.facing ||
        !samePoint(transform(it.at), ref.at) || !samePoint([it.w, it.d], [ref.w, ref.d]);
    })) throw new Error(`${apt.id} furnishings differ from the shared plan ${plan.id}.`);
    const doors = interior.doors.map((d) => planDoor(d, transform));
    const entries = doors.filter((d) => d.entrance);
    const [entry] = entries;
    if (entries.length !== 1 || !samePoint(entry.tip, samePoint(entry.hinge, entry.a) ? entry.b : entry.a)) {
      throw new Error(`${apt.id} needs one closed entrance`);
    }
    if (doors.length !== plan.doors.length || doors.some((d, i) => !sameDoor(d, plan.doors[i]))) {
      throw new Error(`${apt.id} door positions differ from ${plan.id}. Check the layout and tower orientation.`);
    }
  }
  console.log(`Checked ${aptsFile.apartments.length} apartments against ${layouts.size} plans, ${pieces} items, walking routes and one closed entrance each.`);
  process.exit(0);
}
writeFileSync(OUT, JSON.stringify(out, null, 1));
console.log(`wrote ${OUT}: ${apartments.length} apartments, ` +
  `${apartments.reduce((s, a) => s + a.walls.length, 0)} walls, ` +
  `${apartments.reduce((s, a) => s + a.doors.length, 0)} doors, ` +
  `${apartments.reduce((s, a) => s + a.items.length, 0)} items`);
