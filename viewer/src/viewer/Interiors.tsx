import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Html } from "@react-three/drei";
import { MeshBasicMaterial, MeshStandardMaterial, type InstancedMesh, type Material } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { Catalog } from "../catalog/catalog";
import { interiorOf, itemRect, type Item, type Wall, type WallKind } from "../catalog/interior";
import type { Apartment, CoreFeature, Facade, RoomKind } from "../catalog/types";
import { placeBoxes } from "./geometry";
import { useT } from "../i18n";
import { NOISE_FNS, worldVaryings } from "./surfaces";

// The furnished floor view: walls cut at WALL_H with windows and open doors,
// furniture on legs with rounded upholstery, wood grain and fabric weave
// painted in the shaders, and the core's lift doors and stairs, standing on the
// floor plate. One mesh per material; building coordinates (z up), inside the
// group rotated by BUILDING_ROTATION.

export const WALL_H = 0.9;   // everything is cut here, like the building around it

export type Box = [number, number, number, number, number, number];
export type Mat =
  | "wall" | "cap" | "glass" | "steel" | "dark" | "stone" | "deck" | "door"
  | "fabric" | "fabricDark" | "linen" | "blanket" | "wood" | "woodLight" | "white" | "worktop" | "ceramic"
  | "water" | "rug" | "pot" | "leaf"
  // Only in the apartment's own full-height view (Inside.tsx):
  | "skirting" | "frame" | "curtain" | "art" | "lamp" | "ceiling" | "tile" | "pane" | "roofing";

/** Finishing packages for the inside view: the light one is the default
 *  everywhere; the dark one swaps woods, cabinetry, fabrics and floors. */
export type Finish = "light" | "dark";

const MATERIALS: Record<Mat, { color: string; roughness?: number; metalness?: number; opacity?: number }> = {
  wall: { color: "#f4f1ec", roughness: 0.9 },
  cap: { color: "#3f444b", roughness: 0.9 },     // the cut face on top of a wall, dark as on a plan
  glass: { color: "#9cc8de", roughness: 0.1, opacity: 0.45 },
  steel: { color: "#aab0b6", roughness: 0.35, metalness: 0.6 },
  dark: { color: "#4a4f56", roughness: 0.8 },
  stone: { color: "#c9c5bd", roughness: 0.85 },
  deck: { color: "#a8916f", roughness: 0.9 },
  door: { color: "#fbfaf7", roughness: 0.6 },
  fabric: { color: "#8e959d", roughness: 0.95 },
  fabricDark: { color: "#6d747c", roughness: 0.95 },
  linen: { color: "#f2efe9", roughness: 0.95 },
  blanket: { color: "#8fa8bf", roughness: 0.95 },
  wood: { color: "#8f6e4c", roughness: 0.7 },
  woodLight: { color: "#cdb18b", roughness: 0.7 },
  white: { color: "#efede8", roughness: 0.5 },
  worktop: { color: "#3b3936", roughness: 0.4 },
  ceramic: { color: "#fbfbfb", roughness: 0.25 },
  water: { color: "#bfe0ea", roughness: 0.15 },
  rug: { color: "#bba68a", roughness: 1 },
  pot: { color: "#b47d50", roughness: 0.9 },
  leaf: { color: "#5d8a48", roughness: 0.9 },
  skirting: { color: "#fbfaf7", roughness: 0.5 },
  frame: { color: "#4b5058", roughness: 0.45, metalness: 0.3 },
  curtain: { color: "#e9e2d6", roughness: 1 },
  art: { color: "#d8cbb5", roughness: 0.8 },
  lamp: { color: "#fff6e4", roughness: 0.3 },
  ceiling: { color: "#f7f6f3", roughness: 0.95 },
  tile: { color: "#e6e4df", roughness: 0.35 },
  pane: { color: "#d4e6ee", roughness: 0.05, opacity: 0.12 },   // window glass seen close up
  roofing: { color: "#a19e98", roughness: 0.95 },                // concrete roof pavers (Rooftops.tsx)
};
const DARK_FINISH: Partial<Record<Mat, string>> = {
  wood: "#4b3526", woodLight: "#5f4634", door: "#4a4440", white: "#3f3d3b", worktop: "#e2ded6",
  fabric: "#cfc5b6", fabricDark: "#ada291", blanket: "#7f6b58", rug: "#4a4540", curtain: "#8c8273",
  wall: "#ece7df", skirting: "#4a4440", frame: "#2c2f33", tile: "#7d7b77", art: "#9b7f5c",
};
/** Floor colours of the dark package (the light one is ROOM_FILL): walnut, slate, dark ceramic. */
export const DARK_FLOORS: Record<RoomKind, string> = {
  living: "#7a5a3f", bedroom: "#83634a", hall: "#6e523b", kitchen: "#5f5c57", bathroom: "#6b7073", balcony: "#8a7a62",
};
const ROUND = new Set<Mat>(["leaf"]);
// Upholstery and bedding: drawn with rounded edges, one merged mesh per material.
export const SOFT = new Set<Mat>(["fabric", "fabricDark", "linen", "blanket"]);

/** Surface detail per material, in its shader (st: surface position in metres). */
const DETAIL: Partial<Record<Mat, string>> = {
  wood: /* glsl */ `diffuseColor.rgb *= 0.84 + 0.3 * (vnoise(vec2(st.x * 1.2, st.y * 38.0)) * 0.6 + vnoise(vec2(st.x * 5.0, st.y * 95.0)) * 0.4);`,
  fabric: /* glsl */ `diffuseColor.rgb *= (0.94 + 0.1 * vnoise(st * 4.0)) * (0.9 + 0.2 * mix(vnoise(st * 75.0), 0.5, smoothstep(0.004, 0.012, fwidth(st.x))));`,
  linen: /* glsl */ `diffuseColor.rgb *= 0.95 + 0.07 * vnoise(st * 7.0);`,
  blanket: /* glsl */ `diffuseColor.rgb *= (0.93 + 0.1 * vnoise(st * 5.0)) * (0.94 + 0.06 * step(0.5, fract(st.x * 5.0)));`,
  rug: /* glsl */ `diffuseColor.rgb *= 0.86 + 0.22 * vnoise(st * 14.0);`,
  curtain: /* glsl */ `diffuseColor.rgb *= 0.84 + 0.16 * sin(st.x * 40.0) * sin(st.x * 40.0) + 0.04 * vnoise(st * 30.0);`,
  // An abstract print: soft blocks of colour.
  art: /* glsl */ `{ vec2 c = floor(st * vec2(3.0, 2.0) + 0.3 * vnoise(st * 2.0));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.75 + 0.2 * h21(c), 0.55 + 0.3 * h21(c + 7.0), 0.45 + 0.35 * h21(c + 3.0)), 0.7); }`,
  roofing: /* glsl */ `{ vec2 g = fract(st / 0.6); float e = min(min(g.x, 1.0 - g.x), min(g.y, 1.0 - g.y));
    diffuseColor.rgb *= (0.9 + 0.12 * h21(floor(st / 0.6)) + 0.06 * vnoise(st * 3.0)) * (1.0 - 0.25 * (1.0 - smoothstep(0.004, 0.02, e))); }`,
  tile: /* glsl */ `{ vec2 g = fract(st / 0.3); float e = min(min(g.x, 1.0 - g.x), min(g.y, 1.0 - g.y));
    diffuseColor.rgb *= 0.97 - 0.18 * (1.0 - smoothstep(0.01, 0.03, e)); }`,
  stone: /* glsl */ `diffuseColor.rgb *= 0.92 + 0.12 * vnoise(st * 22.0);`,
  deck: /* glsl */ `diffuseColor.rgb *= 0.86 + 0.24 * vnoise(vec2(st.x * 1.5, st.y * 30.0));`,
};
DETAIL.woodLight = DETAIL.wood;
DETAIL.fabricDark = DETAIL.fabric;

/** `glow`: how much the piece lights itself (the floor view's rooms glow at
 *  night; the inside view has real lamps and only a touch of bounce light). */
export function furnitureMaterial(mat: Mat, night: boolean, finish: Finish = "light", glow = night ? 0.55 : 0): MeshStandardMaterial {
  const { roughness = 0.8, metalness = 0, opacity } = MATERIALS[mat];
  const color = (finish === "dark" && DARK_FINISH[mat]) || MATERIALS[mat].color;
  const lamp = mat === "lamp";
  const m = new MeshStandardMaterial({
    color, roughness, metalness, emissive: color, emissiveIntensity: lamp ? (night ? 2.2 : 0.3) : glow,
    transparent: opacity !== undefined, opacity: opacity ?? 1, depthWrite: opacity === undefined,
  });
  const detail = DETAIL[mat];
  if (detail) {
    m.onBeforeCompile = (shader) => {
      worldVaryings(shader);
      shader.fragmentShader = shader.fragmentShader.replace("#include <color_fragment>", `#include <color_fragment>
        vec2 st = surfaceUv(vWorldPos, normalize(vWorldNormal));
        ${detail}`);
    };
    m.customProgramCacheKey = () => `furniture-${mat}`;
  }
  if (lamp) m.toneMapped = false;
  return m;
}

/** Four legs under u0..u1 x v0..v1, up to height h. */
const legs = (mat: Mat, u0: number, v0: number, u1: number, v1: number, h: number, t = 0.035): Part[] =>
  [[u0, v0], [u1 - t, v0], [u0, v1 - t], [u1 - t, v1 - t]].map(([u, v]): Part => [mat, u, v, 0, u + t, v + t, h]);

/** A chair seat facing +v from its back at v0 (or -v from v1 when `flip`). */
function chairParts(u: number, v0: number, v1: number, flip: boolean): Part[] {
  const [b0, b1] = flip ? [v1 - 0.06, v1] : [v0, v0 + 0.06];
  return [
    ["fabric", u - 0.21, v0, 0.42, u + 0.21, v1, 0.48], ["fabricDark", u - 0.21, b0, 0.48, u + 0.21, b1, 0.86],
    ...legs("dark", u - 0.2, v0 + 0.02, u + 0.2, v1 - 0.02, 0.42, 0.03),
  ];
}

/** An item's parts: material and u0, v0, z0, u1, v1, z1 in the item's frame (see interior.ts). */
type Part = [Mat, number, number, number, number, number, number];

/** `h`: the wall height. Tall pieces stop at the cut in the floor view; at
 *  full height they get their real size, and the kitchen its wall units and
 *  the sofa and bed a picture over them. */
export function partsOf(item: Item, h = WALL_H): Part[] {
  const parts = basicParts(item, h);
  if (h <= WALL_H) return parts;
  const { kind, w } = item;
  const l = -w / 2, r = w / 2;
  if (kind === "kitchen") parts.push(["white", l, 0, 1.45, r, 0.35, 2.2], ["steel", r - 0.85, 0.05, 1.4, r - 0.25, 0.45, 1.45]);
  if (kind === "sofa" && w > 1.4) parts.push(["frame", -0.52, 0, 1.25, 0.52, 0.03, 1.93], ["art", -0.48, 0.03, 1.29, 0.48, 0.035, 1.89]);
  if (kind === "bed") parts.push(["frame", -0.4, 0, 1.15, 0.4, 0.03, 1.69], ["art", -0.37, 0.03, 1.18, 0.37, 0.035, 1.66]);
  if (kind === "tv_unit") parts.push(["dark", -0.08, 0.1, 0.45, 0.08, 0.18, 0.5], ["dark", -w * 0.36, 0.12, 0.5, w * 0.36, 0.16, 1.1]);
  return parts;
}

function basicParts({ kind, w, d }: Item, h: number): Part[] {
  const l = -w / 2, r = w / 2;
  const full = h > WALL_H;
  switch (kind) {
    case "bed": {
      const n = w > 1.2 ? 2 : 1;
      const pw = (w - 0.3 - (n - 1) * 0.1) / n;
      return [
        ["wood", l, 0, 0, r, d, 0.28], ["woodLight", l, 0, 0, r, 0.08, 0.85],
        ["linen", l + 0.03, 0.08, 0.28, r - 0.03, d - 0.03, 0.5], ["blanket", l + 0.01, 0.62, 0.46, r - 0.01, d - 0.01, 0.56],
        ["linen", l + 0.02, 0.6, 0.5, r - 0.02, 0.8, 0.575],
        ...Array.from({ length: n }, (_, k): Part => ["linen", l + 0.15 + k * (pw + 0.1), 0.14, 0.5, l + 0.15 + k * (pw + 0.1) + pw, 0.5, 0.6]),
      ];
    }
    case "nightstand": return [["wood", l, 0, 0, r, d, 0.5]];
    case "wardrobe": case "hall_storage": return [["woodLight", l, 0, 0, r, d, full ? 2.2 : WALL_H]];
    case "desk": return [["woodLight", l, 0, 0.71, r, d, 0.75], ["woodLight", l, 0, 0, l + 0.04, d, 0.71], ["woodLight", r - 0.04, 0, 0, r, d, 0.71]];
    case "chair": return chairParts(0, 0, d, false);
    case "sofa": case "armchair": {
      const seats = Math.max(1, Math.round((w - 0.4) / 0.75));
      const sw = (w - 0.4) / seats;
      return [
        ["fabricDark", l, 0, 0.08, r, d, 0.38], ["fabricDark", l, 0, 0.38, r, 0.2, 0.84],
        ["fabricDark", l, 0.2, 0.38, l + 0.2, d, 0.62], ["fabricDark", r - 0.2, 0.2, 0.38, r, d, 0.62],
        ...legs("dark", l + 0.04, 0.04, r - 0.04, d - 0.04, 0.08, 0.05),
        ...Array.from({ length: seats }, (_, k): Part[] => {
          const u0 = l + 0.2 + k * sw;
          return [["fabric", u0 + 0.01, 0.2, 0.38, u0 + sw - 0.01, d - 0.03, 0.5], ["fabric", u0 + 0.02, 0.2, 0.5, u0 + sw - 0.02, 0.36, 0.78]];
        }).flat(),
      ];
    }
    case "coffee_table": return [["wood", l, 0, 0.37, r, d, 0.41], ...legs("wood", l + 0.03, 0.03, r - 0.03, d - 0.03, 0.37, 0.04)];
    case "rug": return [["rug", l, 0, 0, r, d, 0.012]];
    case "tv_unit": return full ? [["wood", l, 0, 0, r, d, 0.45]] : [["wood", l, 0, 0, r, d, 0.45], ["dark", -w * 0.38, 0.06, 0.45, w * 0.38, 0.11, 0.9]];
    case "dining": {
      const n = Math.max(1, Math.floor(w / 0.6));
      const chairs = Array.from({ length: n }, (_, k) => l + (k + 0.5) * (w / n));
      return [
        ["wood", l, 0.55, 0.72, r, d - 0.55, 0.76], ...legs("wood", l + 0.05, 0.6, r - 0.05, d - 0.6, 0.72, 0.05),
        ...chairs.flatMap((u) => [...chairParts(u, 0.06, 0.48, false), ...chairParts(u, d - 0.48, d - 0.06, true)]),
      ];
    }
    case "kitchen": {
      const sink = l + Math.min(1.0, w * 0.32);
      return [
        ["white", l, 0, 0, r, d, 0.86], ["worktop", l, 0, 0.86, r, d, 0.9],
        ["steel", sink - 0.28, 0.1, 0.9, sink + 0.28, 0.5, 0.905],
        ...(w >= 1.7 ? [["dark", r - 0.85, 0.06, 0.9, r - 0.25, 0.56, 0.905] as Part] : []),
      ];
    }
    case "fridge": return [["steel", l, 0, 0, r, d, full ? 1.9 : WALL_H]];
    case "bath": return [["ceramic", l, 0, 0, r, d, 0.55], ["water", l + 0.07, 0.07, 0.55, r - 0.07, d - 0.07, 0.553]];
    case "shower": return [["ceramic", l, 0, 0, r, d, 0.05], ["glass", l, d - 0.03, 0.05, r, d, full ? 2.0 : WALL_H]];
    case "toilet": return [["ceramic", -0.19, 0, 0, 0.19, 0.18, 0.78], ["ceramic", -0.17, 0.18, 0, 0.17, 0.66, 0.4]];
    case "basin": return [["white", l, 0, 0, r, d, 0.8], ["ceramic", -0.2, 0.08, 0.8, 0.2, 0.4, 0.86]];
    case "washer": return [["white", l, 0, 0, r, d, 0.85], ["dark", -0.18, d - 0.01, 0.28, 0.18, d, 0.64]];
    case "bistro":
      return [["wood", -0.3, d / 2 - 0.3, 0.7, 0.3, d / 2 + 0.3, 0.73], ["dark", -0.04, d / 2 - 0.04, 0, 0.04, d / 2 + 0.04, 0.7],
        ...legs("dark", l, d / 2 - 0.18, l + 0.36, d / 2 + 0.18, 0.42, 0.03), ["fabric", l, d / 2 - 0.18, 0.42, l + 0.36, d / 2 + 0.18, 0.47],
        ...legs("dark", r - 0.36, d / 2 - 0.18, r, d / 2 + 0.18, 0.42, 0.03), ["fabric", r - 0.36, d / 2 - 0.18, 0.42, r, d / 2 + 0.18, 0.47]];
    case "plant": return [["pot", l + 0.06, 0.06, 0, r - 0.06, d - 0.06, 0.32], ["leaf", l, 0, 0.25, r, d, 0.85]];
  }
}

/** A wall's boxes: solid walls run on past their ends so corners close, and
 *  carry a dark cap where they are cut. At full height (`h` over WALL_H) they
 *  rise to the ceiling with skirting, and windows get a sill, frames and a
 *  lintel. */
export function wallBoxes({ a, b, kind }: Wall, add: (mat: Mat, box: Box) => void, h = WALL_H) {
  const T: Record<WallKind, number> = { outer: 0.22, inner: 0.1, window: 0.22, glazing: 0.12, railing: 0.06 };
  const slab = (t: number, z0: number, z1: number, extend: number): Box => {
    const horizontal = Math.abs(a[1] - b[1]) < 1e-3;
    const [lo, hi] = horizontal ? [Math.min(a[0], b[0]), Math.max(a[0], b[0])] : [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
    return horizontal
      ? [lo - extend, a[1] - t / 2, z0, hi + extend, a[1] + t / 2, z1]
      : [a[0] - t / 2, lo - extend, z0, a[0] + t / 2, hi + extend, z1];
  };
  const t = T[kind];
  if (h > WALL_H) {
    fullWall(a, b, kind, t, slab, add, h);
    return;
  }
  if (kind === "outer" || kind === "inner") {
    add("wall", slab(t, 0, WALL_H - 0.02, t / 2));
    add("cap", slab(t, WALL_H - 0.02, WALL_H, t / 2));
  } else if (kind === "window") {
    add("wall", slab(t, 0, 0.43, 0));
    add("cap", slab(t, 0.43, 0.45, 0));
    add("glass", slab(0.05, 0.45, WALL_H, 0));
  }
  else if (kind === "glazing") { add("steel", slab(0.08, 0, 0.04, 0)); add("glass", slab(0.05, 0.04, WALL_H, 0)); }
  else { add("glass", slab(0.04, 0, 0.75, 0)); add("steel", slab(0.06, 0.75, 0.8, 0)); }
}

/** Window heights at full height: sill, head. */
export const SILL = 0.85, HEAD = 2.35;

function fullWall(a: [number, number], b: [number, number], kind: WallKind, t: number,
  slab: (t: number, z0: number, z1: number, extend: number) => Box, add: (mat: Mat, box: Box) => void, h: number) {
  // A post across the wall at distance s along it from a (frames, mullions).
  const horizontal = Math.abs(a[1] - b[1]) < 1e-3;
  const lo = horizontal ? Math.min(a[0], b[0]) : Math.min(a[1], b[1]);
  const len = Math.abs(horizontal ? a[0] - b[0] : a[1] - b[1]);
  const post = (s: number, w: number, depth: number, z0: number, z1: number): Box => horizontal
    ? [lo + s - w / 2, a[1] - depth / 2, z0, lo + s + w / 2, a[1] + depth / 2, z1]
    : [a[0] - depth / 2, lo + s - w / 2, z0, a[0] + depth / 2, lo + s + w / 2, z1];
  const frame = (z0: number, z1: number) => {
    add("frame", slab(0.07, z0, z0 + 0.06, 0));
    add("frame", slab(0.07, z1 - 0.06, z1, 0));
    for (const s of [0.03, len - 0.03, ...(len > 1.4 ? [len / 2] : [])]) add("frame", post(s, 0.06, 0.07, z0, z1));
  };
  if (kind === "outer" || kind === "inner") {
    add("wall", slab(t, 0, h, t / 2));
    add("skirting", slab(t + 0.024, 0, 0.08, 0));
  } else if (kind === "window") {
    add("wall", slab(t, 0, SILL, 0));
    add("skirting", slab(t + 0.024, 0, 0.08, 0));
    add("white", slab(t + 0.08, SILL, SILL + 0.03, 0));
    add("pane", slab(0.03, SILL + 0.03, HEAD, 0));
    frame(SILL + 0.03, HEAD);
    add("wall", slab(t, HEAD, h, 0));
  } else if (kind === "glazing") {
    add("pane", slab(0.03, 0.02, HEAD, 0));
    frame(0, HEAD);
    add("wall", slab(0.16, HEAD, h, 0));
  } else {
    add("pane", slab(0.03, 0, 1.0, 0));
    add("steel", slab(0.06, 1.0, 1.05, 0));
  }
}

/** The core: walled lift and stair blocks with openings, lift doors, shafts,
 *  stepped flights, and the open-air landing with its railing. */
function coreBoxes(features: CoreFeature[], add: (mat: Mat, box: Box) => void, floorZ: number) {
  const wall = (a: [number, number], b: [number, number], kind: WallKind) => wallBoxes({ a, b, kind }, add);
  const edge = (r: CoreFeature["rect"], side: Facade) => ({ S: r[1], N: r[3], W: r[0], E: r[2] })[side];
  const span = (r: CoreFeature["rect"], side: Facade): [number, number] => (side === "S" || side === "N" ? [r[0], r[2]] : [r[1], r[3]]);
  const line = (side: Facade, at: number, from: number, to: number, kind: WallKind) =>
    side === "S" || side === "N" ? wall([from, at], [to, at], kind) : wall([at, from], [at, to], kind);
  const inside = (f: CoreFeature, b: CoreFeature) =>
    f.rect[0] >= b.rect[0] - 0.05 && f.rect[1] >= b.rect[1] - 0.05 && f.rect[2] <= b.rect[2] + 0.05 && f.rect[3] <= b.rect[3] + 0.05;

  for (const block of features.filter((f) => f.kind === "block")) {
    add("stone", [block.rect[0], block.rect[1], floorZ, block.rect[2], block.rect[3], -0.003]);
    const within = features.filter((f) => f !== block && inside(f, block));
    for (const side of ["S", "N", "W", "E"] as Facade[]) {
      const at = edge(block.rect, side);
      const holes: [number, number, boolean][] = [];   // from, to, lift door
      for (const f of within) {
        const [lo, hi] = span(f.rect, side);
        const mid = (lo + hi) / 2;
        const reaches = (gap: number) => Math.abs(edge(f.rect, side) - at) < gap;
        if (f.kind === "lift" && f.side === side && reaches(1.0)) {
          const w = Math.min(1.1, hi - lo - 0.3);
          holes.push([mid - w / 2, mid + w / 2, true]);
        } else if ((f.kind === "stairs" && f.side === side && reaches(1.0)) ||
          (f.kind === "vestibule" && (side === "S" || side === "N") && reaches(0.1))) {
          const w = Math.min(1.0, hi - lo - 0.3);
          holes.push([mid - w / 2, mid + w / 2, false]);
        }
      }
      holes.sort((p, q) => p[0] - q[0]);
      let from = span(block.rect, side)[0];
      for (const [a, b, lift] of holes) {
        line(side, at, from, a, "outer");
        if (lift) {
          const box: Box = side === "S" || side === "N" ? [a, at - 0.04, 0, b, at + 0.04, WALL_H] : [at - 0.04, a, 0, at + 0.04, b, WALL_H];
          add("steel", box);
        }
        from = b;
      }
      line(side, at, from, span(block.rect, side)[1], "outer");
    }
  }
  for (const f of features) {
    const [x0, y0, x1, y1] = f.rect;
    const ring = (skip?: Facade) => {
      for (const side of ["S", "N", "W", "E"] as Facade[]) {
        if (side !== skip) line(side, edge(f.rect, side), ...span(f.rect, side), "inner");
      }
    };
    if (f.kind === "lift") {
      add("dark", [x0, y0, 0, x1, y1, 0.02]);
      ring(f.side);
    } else if (f.kind === "shaft") add("dark", [x0, y0, 0, x1, y1, WALL_H]);
    else if (f.kind === "utility") ring();
    else if (f.kind === "landing") {
      add("deck", [x0, y0, floorZ, x1, y1, 0]);
      line("N", y1, x0, x1, "railing");
      line("W", x0, y0, y1, "railing");
      line("E", x1, y0, y1, "railing");
    } else if (f.kind === "stairs") {
      ring(f.side);
      const xm = (x0 + x1) / 2;
      const [f0, f1] = [y0 + 1.4, y1 - 1.1];
      const n = 21, step = (f1 - f0) / n, rise = 0.04;
      add("wall", [xm - 0.05, f0, 0, xm + 0.05, f1, WALL_H]);
      for (let k = 0; k < n; k++) {
        add("stone", [x0 + 0.05, f1 - (k + 1) * step, 0, xm - 0.05, f1 - k * step, (k + 1) * rise]);   // climbs south
        add("stone", [xm + 0.05, f0 + k * step, 0, x1 - 0.05, f0 + (k + 1) * step, (k + 1) * rise]);   // climbs north
      }
    }
  }
}

interface Props {
  catalog: Catalog;
  tower: string;
  floor: number;
  apartments: Apartment[];
  /** Height of the floor plate's top: everything stands on it. */
  top: number;
  /** The plate's thickness, for floor pieces that reach past the cells. */
  plate: number;
  labels: boolean;
  /** Lights on inside: the moon alone would leave the rooms black. */
  night: boolean;
}

const NO_CORE: CoreFeature[] = [];

/** Walls, doors and furniture of every apartment on the floor, and its core. */
export function FloorInteriors({ catalog, tower, floor, apartments, top, plate, labels, night }: Props) {
  const core = catalog.corePlan?.floors.includes(floor) ? catalog.corePlan.towers[tower] ?? NO_CORE : NO_CORE;
  const groups = useMemo(() => {
    const out = new Map<Mat, Box[]>();
    const add = (mat: Mat, [x0, y0, z0, x1, y1, z1]: Box) => {
      if (!out.has(mat)) out.set(mat, []);
      out.get(mat)!.push([x0, y0, top + z0, x1, y1, top + z1]);
    };
    for (const apt of apartments) {
      const { walls, doors, items } = interiorOf(catalog, apt);
      for (const w of walls) wallBoxes(w, add);
      for (const { hinge: [hx, hy], swing: [sx, sy], width } of doors) {
        const [tx, ty] = [hx + sx * width, hy + sy * width];
        add("door", sx !== 0
          ? [Math.min(hx, tx), hy - 0.02, 0, Math.max(hx, tx), hy + 0.02, WALL_H - 0.04]
          : [hx - 0.02, Math.min(hy, ty), 0, hx + 0.02, Math.max(hy, ty), WALL_H - 0.04]);
      }
      for (const item of items) {
        for (const [mat, u0, v0, z0, u1, v1, z1] of partsOf(item)) {
          const [x0, y0, x1, y1] = itemRect(item, u0, v0, u1, v1);
          add(mat, [x0, y0, z0, x1, y1, z1]);
        }
      }
    }
    coreBoxes(core, add, -plate);
    return [...out.entries()];
  }, [catalog, apartments, core, top, plate]);

  const t = useT();
  const blocks = core.filter((f) => f.kind === "block");
  return (
    <>
      {groups.map(([mat, boxes]) => SOFT.has(mat)
        ? <Rounded key={mat} mat={mat} boxes={boxes} night={night} />
        : <Instances key={`${mat}-${boxes.length}`} mat={mat} boxes={boxes} night={night} />)}
      {labels && blocks.map((b, i) => (
        <Html key={i} position={[(b.rect[0] + b.rect[2]) / 2, (b.rect[1] + b.rect[3]) / 2, top + WALL_H + 0.3]}
          center zIndexRange={[20, 0]} style={{ pointerEvents: "none" }}>
          <div className="room-label"><span>{b.label === "Lift core" ? t.lifts : t.stairs}</span></div>
        </Html>
      ))}
    </>
  );
}

export function Instances({ mat, boxes, night, finish, glow, onClick }:
  { mat: Mat; boxes: Box[]; night: boolean; finish?: Finish; glow?: number; onClick?: () => void }) {
  const ref = useRef<InstancedMesh>(null!);
  useLayoutEffect(() => placeBoxes(ref.current, boxes), [boxes]);
  const material = useMemo(() => furnitureMaterial(mat, night, finish, glow), [mat, night, finish, glow]);
  useEffect(() => () => material.dispose(), [material]);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, boxes.length]} material={material} frustumCulled={false}
      castShadow={MATERIALS[mat].opacity === undefined && mat !== "lamp"} receiveShadow onClick={onClick}>
      {ROUND.has(mat) ? <sphereGeometry args={[0.5, 12, 8]} /> : <boxGeometry />}
    </instancedMesh>
  );
}

/** Upholstery: every box with softly rounded edges, merged into one mesh. */
export function Rounded({ mat, boxes, night, finish, glow }:
  { mat: Mat; boxes: Box[]; night: boolean; finish?: Finish; glow?: number }) {
  const geometry = useMemo(() => mergeGeometries(boxes.map(([x0, y0, z0, x1, y1, z1]) => {
    const r = Math.min(0.05, 0.4 * Math.min(x1 - x0, y1 - y0, z1 - z0));
    return new RoundedBoxGeometry(x1 - x0, y1 - y0, z1 - z0, 2, r).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  }))!, [boxes]);
  const material = useMemo(() => furnitureMaterial(mat, night, finish, glow), [mat, night, finish, glow]);
  useEffect(() => () => { geometry.dispose(); material.dispose(); }, [geometry, material]);
  return <mesh geometry={geometry} material={material} castShadow receiveShadow />;
}

/** Finish codes for the floor-plate tiles' aFinish attribute: 0 plain. */
export const FINISH_CODE: Record<RoomKind, number> = { living: 1, bedroom: 1, hall: 1, kitchen: 2, bathroom: 3, balcony: 4 };

/** The floor plate's tiles: plain colours, or (where aFinish says) oak
 *  planks, stone or ceramic tiles, or deck boards drawn over the colour. Lit
 *  so furniture shadows fall on them, or flat at night when the rooms glow. */
export function floorTileMaterial(lit: boolean): Material {
  const m = lit ? new MeshStandardMaterial({ roughness: 0.85 }) : new MeshBasicMaterial({ toneMapped: false });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float aFinish;\nvarying float vFinish;\nvarying vec3 vFloorPos;")
      .replace("#include <project_vertex>", `#include <project_vertex>
        vFinish = aFinish;
        vFloorPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying float vFinish;\nvarying vec3 vFloorPos;\n${NOISE_FNS}`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        if (vFinish > 0.5) {
          vec2 p = vec2(vFloorPos.x, -vFloorPos.z);      // plan metres
          float w = fwidth(p.x);
          float fine = 1.0 - smoothstep(0.01, 0.035, w);  // seams fade once finer than a pixel
          vec2 size = vFinish < 1.5 ? vec2(1.2, 0.16) : vFinish < 2.5 ? vec2(0.6) : vFinish < 3.5 ? vec2(0.3) : vec2(2.4, 0.14);
          vec2 q = p / size;
          if (vFinish < 1.5 || vFinish > 3.5) q.x += h21(vec2(floor(q.y), 3.0));   // staggered boards
          vec2 g = fract(q), id = floor(q);
          float d = min(min(g.x, 1.0 - g.x) * size.x, min(g.y, 1.0 - g.y) * size.y);
          float seam = (1.0 - smoothstep(0.002, 0.006 + w, d)) * fine;
          float tint = vFinish < 1.5 || vFinish > 3.5
            ? (0.9 + 0.16 * h21(id)) * (0.93 + 0.12 * vnoise(vec2(q.x * 7.0, q.y * 1.5)))
            : 0.97 + 0.05 * h21(id);
          diffuseColor.rgb *= tint * (1.0 - (vFinish < 1.5 || vFinish > 3.5 ? 0.3 : 0.18) * seam);
        }`);
  };
  m.customProgramCacheKey = () => `floor-tiles-${lit}`;
  return m;
}
