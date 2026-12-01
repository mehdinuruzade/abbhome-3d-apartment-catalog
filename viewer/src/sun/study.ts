import type { Catalog } from "../catalog/catalog";
import type { Facade } from "../catalog/types";

/** The sun of the sun study, written by its panel every time the clock moves
 *  and read by the scene every frame (so playing doesn't re-render React). */
export const SUN_STUDY = { on: false, azimuth: 180, elevation: 45 };

export const FACES: Facade[] = ["S", "E", "N", "W"];

/** True compass bearing a facade of the complex faces (all towers stand square
 *  to the street, so S, N, E, W of the plan are the same four bearings). */
export function facadeBearing(catalog: Catalog, face: Facade): number {
  const turn = { N: 0, E: 90, S: 180, W: 270 }[face];
  return (catalog.site.north_bearing + turn) % 360;
}

/** What a facade (S, N, E, W of the site plan) is to a tower: its front, back
 *  or a side. Tower C is turned, so its front is the plan's north face. */
export function facadeRole(catalog: Catalog, tower: string, face: Facade): string {
  const own = catalog.towerById.get(tower)?.turn ? ({ S: "N", N: "S", E: "W", W: "E" } as const)[face] : face;
  return own === "S" ? "front" : own === "N" ? "back" : "side";
}
