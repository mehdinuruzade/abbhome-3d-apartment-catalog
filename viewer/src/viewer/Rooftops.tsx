import { useMemo } from "react";
import type { Catalog } from "../catalog/catalog";
import type { Tower } from "../catalog/types";
import { Instances, type Box, type Mat } from "./Interiors";

// The towers' roofs as in the client's aerial view: paving over the bare roof
// slabs, a parapet round each roof block, the lift overrun housing over the
// lift core, and two clusters of air-conditioning units with their fans. Laid
// out on tower A's plan (building metres) and placed on each tower as the
// model is. Building coordinates, inside the group rotated by BUILDING_ROTATION.

const S = 3.3 / 3.2;           // the model's measured units -> metres (build_building.py SCALE)
const ROOF = 48.9 * S;         // top of the roof slabs
// The four roof blocks of tower A's plan, metres (BLOCKS in build_building.py).
const BLOCKS: [number, number, number, number][] = [
  [0, 0, 18.3 * S, 15 * S], [21.1 * S, 0, 33.5 * S, 15 * S],
  [0, 17.9 * S, 12.45 * S, 26.2 * S], [21.2 * S, 17.9 * S, 33.5 * S, 26.2 * S],
];
// Where the two plant clusters stand: the middle of the two front blocks' roofs.
const CLUSTERS: [number, number][] = [[6.0, 6.5], [28.6, 7.5]];

/** A rectangle of tower A's plan where tower t stands (export_web.py `place`). */
function place(t: Tower, [x0, y0, x1, y1]: number[]): [number, number, number, number] {
  const [dx, dy] = t.offset;
  return t.turn ? [dx - x1, dy - y1, dx - x0, dy - y0] : [x0 + dx, y0 + dy, x1 + dx, y1 + dy];
}

/** `skip`: a tower cut open, whose roof is gone. */
export function Rooftops({ catalog, skip }: { catalog: Catalog; skip: string | null }) {
  const groups = useMemo(() => {
    const out = new Map<Mat, Box[]>();
    const add = (mat: Mat, t: Tower, rect: number[], z0: number, z1: number) => {
      const [x0, y0, x1, y1] = place(t, rect);
      if (!out.has(mat)) out.set(mat, []);
      out.get(mat)!.push([x0, y0, z0, x1, y1, z1]);
    };
    const towers = catalog.towers.filter((t) => t.id !== skip);
    for (const t of towers) {
      for (const [x0, y0, x1, y1] of BLOCKS) {
        add("roofing", t, [x0 + 0.2, y0 + 0.2, x1 - 0.2, y1 - 0.2], ROOF, ROOF + 0.06);      // pavers on the roof
        const p = 0.25, h = ROOF + 0.75;                                                  // parapet
        add("stone", t, [x0, y0, x1, y0 + p], ROOF, h);
        add("stone", t, [x0, y1 - p, x1, y1], ROOF, h);
        add("stone", t, [x0, y0 + p, x0 + p, y1 - p], ROOF, h);
        add("stone", t, [x1 - p, y0 + p, x1, y1 - p], ROOF, h);
      }
      for (const [cx, cy] of CLUSTERS) {
        // Six condensing units on a steel frame, in two rows facing apart.
        add("dark", t, [cx - 2.0, cy - 1.3, cx + 2.0, cy + 1.3], ROOF + 0.06, ROOF + 0.22);
        for (let i = 0; i < 3; i++) {
          for (const row of [-1, 1]) {
            const ux = cx - 1.35 + i * 1.35, uy = cy + row * 0.6;
            add("steel", t, [ux - 0.55, uy - 0.4, ux + 0.55, uy + 0.4], ROOF + 0.22, ROOF + 1.15);
            add("dark", t, [ux - 0.35, uy - 0.3, ux + 0.35, uy + 0.3], ROOF + 1.15, ROOF + 1.2);   // fan grille
          }
        }
      }
    }
    // The lift overrun over each tower's lift core, with its door and a vent.
    for (const t of towers) {
      const core = catalog.corePlan?.towers[t.id]?.find((f) => f.kind === "block" && f.label === "Lift core");
      if (!core) continue;
      const [x0, y0, x1, y1] = core.rect;
      const box = (mat: Mat, b: Box) => { if (!out.has(mat)) out.set(mat, []); out.get(mat)!.push(b); };
      box("stone", [x0, y0, ROOF, x1, y1, ROOF + 3.1]);
      box("cap", [x0 - 0.1, y0 - 0.1, ROOF + 3.1, x1 + 0.1, y1 + 0.1, ROOF + 3.25]);
      const front = t.turn ? y0 - 0.03 : y1 + 0.03;        // the door faces the stair core
      const xm = (x0 + x1) / 2;
      box("door", [xm - 0.5, Math.min(front, front + (t.turn ? 0.04 : -0.04)), ROOF, xm + 0.5,
        Math.max(front, front + (t.turn ? 0.04 : -0.04)), ROOF + 2.1]);
      box("steel", [x0 + 1.0, (y0 + y1) / 2 - 0.4, ROOF + 3.25, x0 + 1.8, (y0 + y1) / 2 + 0.4, ROOF + 3.85]);
    }
    return [...out.entries()];
  }, [catalog, skip]);
  return (
    <>
      {groups.map(([mat, boxes]) => <Instances key={`${mat}-${boxes.length}`} mat={mat} boxes={boxes} night={false} glow={0} />)}
    </>
  );
}
