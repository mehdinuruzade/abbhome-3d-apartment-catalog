import {
  BoxGeometry, BufferGeometry, CatmullRomCurve3, CylinderGeometry, Float32BufferAttribute, LatheGeometry, Matrix4, PlaneGeometry,
  TorusGeometry, TubeGeometry, Vector2, Vector3,
} from "three";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { roomAnchor, type Catalog } from "../catalog/catalog";
import { interiorOf, itemPoint, type Item, type Rect, type Wall, type WallKind } from "../catalog/interior";
import type { Apartment, Facade } from "../catalog/types";
import { HEAD, SILL, wallBoxes, type Mat } from "./Interiors";
import type { IMat } from "./interiorMaterials";

// The apartment's interior at full height as geometry: walls with skirting,
// tiled bathrooms and a kitchen splashback, door linings, architraves and
// panelled leaves with lever handles, windows with frames and stone sills,
// and the furniture the layout (catalog/interior.ts) places, modelled piece by
// piece where it has to fit the layout's sizes (beds, sofas, kitchen runs,
// wardrobes, bathroom fittings), or taken from the Poly Haven furniture kit
// (web/furniture.glb, see blender/build_furniture_kit.py) where a real model
// suits (armchairs, dining and desk chairs, side and coffee tables, plants,
// lamps, vases, books, pictures, the balcony set). Building metres, z up; the
// floor surface at `top`.

export const ROOM_H = 2.75;

/** A piece of the furniture kit, by its Poly Haven id, and where it goes. */
export interface KitPlacement { id: KitId; matrix: Matrix4 }
export type KitId =
  | "modern_arm_chair_01" | "modern_coffee_table_01" | "dining_chair_02" | "side_table_01"
  | "potted_plant_02" | "potted_plant_04" | "potted_plant_01" | "modern_ceiling_lamp_01"
  | "ceramic_vase_01" | "ceramic_vase_02" | "ceramic_vase_04" | "hanging_picture_frame_01"
  | "wicker_basket_02" | "outdoor_table_chair_set_01" | "book_encyclopedia_set_01";

/** Each kit piece's size as exported (x wide, y deep, z high; it faces -y). */
export const KIT_SIZE: Record<KitId, [number, number, number]> = {
  modern_arm_chair_01: [0.82, 0.987, 1.023], modern_coffee_table_01: [0.6, 1.202, 0.39],
  dining_chair_02: [0.434, 0.576, 0.973], side_table_01: [0.55, 0.45, 0.551],
  potted_plant_02: [0.701, 0.657, 0.841], potted_plant_04: [0.168, 0.185, 0.267], potted_plant_01: [0.587, 0.634, 1.35],
  modern_ceiling_lamp_01: [0.432, 0.432, 0.952],
  ceramic_vase_01: [0.204, 0.204, 0.4], ceramic_vase_02: [0.218, 0.218, 0.309], ceramic_vase_04: [0.181, 0.181, 0.342],
  hanging_picture_frame_01: [0.594, 0.016, 0.841],
  wicker_basket_02: [0.347, 0.254, 0.2], outdoor_table_chair_set_01: [0.742, 1.717, 0.859],
  book_encyclopedia_set_01: [0.551, 0.163, 0.237],
};

/** A lamp for the lighting: building position, power, room. */
export interface LampSpot { at: [number, number, number]; power: number; room: number; night: boolean; day: boolean }

export interface InteriorGeometry {
  geoms: Map<IMat, BufferGeometry>;
  kit: KitPlacement[];
  lamps: LampSpot[];
}

const NORMAL: Record<Facade, [number, number]> = { S: [0, -1], N: [0, 1], W: [-1, 0], E: [1, 0] };
const T: Record<WallKind, number> = { outer: 0.22, inner: 0.1, window: 0.22, glazing: 0.12, railing: 0.06 };
const Y_UP = new Matrix4().makeRotationX(Math.PI / 2);

/** Collects geometry per material in building coordinates. Pieces are given
 *  in the current frame (an item's u along its back, v out from it, z up). */
class Builder {
  private parts = new Map<IMat, BufferGeometry[]>();
  kit: KitPlacement[] = [];
  lamps: LampSpot[] = [];
  frame = new Matrix4();
  private seed = 1;

  constructor(readonly top: number) {
    this.plan();
  }

  rand() {
    this.seed = (this.seed * 16807) % 2147483647;
    return (this.seed - 1) / 2147483646;
  }

  /** Building coordinates, z from the floor surface. */
  plan() {
    this.frame.makeTranslation(0, 0, this.top);
  }

  item({ at, facing }: Pick<Item, "at" | "facing">) {
    const [fx, fy] = NORMAL[facing];
    this.frame.set(fy, fx, 0, at[0], -fx, fy, 0, at[1], 0, 0, 1, this.top, 0, 0, 0, 1);
  }

  /** A point of the current frame in building coordinates. */
  point(u: number, v: number, z: number): [number, number, number] {
    const p = new Vector3(u, v, z).applyMatrix4(this.frame);
    return [p.x, p.y, p.z];
  }

  put(mat: IMat, g: BufferGeometry, grain: "u" | "z" = "u") {
    const geo = g.index ? g.toNonIndexed() : g;
    if (geo !== g) g.dispose();
    for (const name of Object.keys(geo.attributes)) if (name !== "position" && name !== "normal") geo.deleteAttribute(name);
    if (!geo.attributes.normal) geo.computeVertexNormals();
    // UVs in metres, projected along the face's main axis in the piece's frame.
    const p = geo.attributes.position, n = geo.attributes.normal;
    const uv = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i++) {
      const [ax, ay, az] = [Math.abs(n.getX(i)), Math.abs(n.getY(i)), Math.abs(n.getZ(i))];
      let a: number, b: number;
      if (az >= ax && az >= ay) [a, b] = [p.getX(i), p.getY(i)];
      else if (ay >= ax) [a, b] = grain === "z" ? [p.getZ(i), p.getX(i)] : [p.getX(i), p.getZ(i)];
      else [a, b] = grain === "z" ? [p.getZ(i), p.getY(i)] : [p.getY(i), p.getZ(i)];
      uv[i * 2] = a;
      uv[i * 2 + 1] = b;
    }
    geo.setAttribute("uv", new Float32BufferAttribute(uv, 2));
    geo.applyMatrix4(this.frame);
    if (!this.parts.has(mat)) this.parts.set(mat, []);
    this.parts.get(mat)!.push(geo);
  }

  /** A box u0..u1 x v0..v1 x z0..z1, its edges rounded by r. */
  box(mat: IMat, u0: number, v0: number, z0: number, u1: number, v1: number, z1: number, r = 0, grain: "u" | "z" = "u") {
    const [w, d, h] = [u1 - u0, v1 - v0, z1 - z0];
    if (w <= 1e-4 || d <= 1e-4 || h <= 1e-4) return;
    const rr = Math.min(r, 0.49 * Math.min(w, d, h));
    const g = rr > 0.001 ? new RoundedBoxGeometry(w, d, h, rr > 0.015 ? 2 : 1, rr) : new BoxGeometry(w, d, h);
    g.translate((u0 + u1) / 2, (v0 + v1) / 2, (z0 + z1) / 2);
    this.put(mat, g, grain);
  }

  /** Upholstery: a rounded box swollen on top and bottom by `puff`, with soft
   *  creases, tipped by `tilt` (radians about u) and turned by `turn` (about z). */
  cushion(mat: IMat, u0: number, v0: number, z0: number, u1: number, v1: number, z1: number, r: number,
    puff = 0.02, tilt = 0, turn = 0, crease = 0.004) {
    const [w, d, h] = [u1 - u0, v1 - v0, z1 - z0];
    const rr = Math.min(r, 0.49 * Math.min(w, d, h));
    let g: BufferGeometry = new RoundedBoxGeometry(w, d, h, 4, rr);
    g.deleteAttribute("uv");
    g.deleteAttribute("normal");
    g = mergeVertices(g, 1e-4);
    const p = g.attributes.position;
    const s = this.rand() * 10;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i) / (w / 2), y = p.getY(i) / (d / 2), z = p.getZ(i) / (h / 2);
      const bulge = Math.max(0, 1 - x * x) * Math.max(0, 1 - y * y);
      const wav = crease * (Math.sin(x * 7.1 + s) * Math.sin(y * 5.3 + s * 1.7) + 0.5 * Math.sin(x * 13 + y * 11 + s));
      p.setZ(i, p.getZ(i) + Math.sign(z) * puff * bulge * Math.abs(z) + (z > 0 ? wav * bulge : 0));
      const side = Math.max(0, 1 - z * z) * puff * 0.4;
      p.setX(i, p.getX(i) * (1 + side * Math.max(0, 1 - y * y) / Math.max(w, 0.1)));
      p.setY(i, p.getY(i) * (1 + side * Math.max(0, 1 - x * x) / Math.max(d, 0.1)));
    }
    g.computeVertexNormals();
    if (tilt) g.rotateX(tilt);
    if (turn) g.rotateZ(turn);
    g.translate((u0 + u1) / 2, (v0 + v1) / 2, (z0 + z1) / 2);
    this.put(mat, g);
  }

  cyl(mat: IMat, u: number, v: number, z0: number, z1: number, r0: number, r1 = r0, seg = 24) {
    const g = new CylinderGeometry(r1, r0, z1 - z0, seg, 1).rotateX(Math.PI / 2).translate(u, v, (z0 + z1) / 2);
    this.put(mat, g, "z");
  }

  /** A turned shape: radius and height pairs from the bottom up, squashed to sx, sy. */
  lathe(mat: IMat, u: number, v: number, z: number, profile: [number, number][], seg = 32, sx = 1, sy = 1) {
    const g = new LatheGeometry(profile.map(([r, h]) => new Vector2(Math.max(r, 0.0001), h)), seg).rotateX(Math.PI / 2);
    g.scale(sx, sy, 1).translate(u, v, z);
    this.put(mat, g);
  }

  tube(mat: IMat, pts: [number, number, number][], r: number, seg = 16) {
    const curve = new CatmullRomCurve3(pts.map(([a, b, c]) => new Vector3(a, b, c)));
    this.put(mat, new TubeGeometry(curve, seg, r, 8, false));
  }

  /** A disc facing v. */
  disc(mat: IMat, u: number, v: number, z: number, r: number, t = 0.01) {
    this.put(mat, new CylinderGeometry(r, r, t, 40).translate(u, v, z));
  }

  ring(mat: IMat, u: number, v: number, z: number, r: number, t: number, facingV = false) {
    const g = new TorusGeometry(r, t, 8, 32);
    if (facingV) g.rotateX(Math.PI / 2);
    this.put(mat, g.translate(u, v, z));
  }

  /** A hanging fabric panel along u at v, pleated in folds `fold` deep. */
  drape(mat: IMat, u0: number, u1: number, v: number, z0: number, z1: number, fold: number) {
    const n = Math.max(8, Math.round((u1 - u0) / 0.025));
    const g = new PlaneGeometry(u1 - u0, z1 - z0, n, 6).rotateX(Math.PI / 2);
    const p = g.attributes.position;
    const k = (Math.PI * 2) / 0.16;
    for (let i = 0; i < p.count; i++) p.setY(i, Math.sin(p.getX(i) * k) * fold);
    g.computeVertexNormals();
    g.translate((u0 + u1) / 2, v, (z0 + z1) / 2);
    this.put(mat, g, "z");
  }

  /** A kit piece standing at u, v, z of the frame, its front turned to `face`
   *  (radians from +v), scaled by s. */
  piece(id: KitId, u: number, v: number, z: number, face = 0, s = 1) {
    const m = new Matrix4().multiplyMatrices(this.frame, new Matrix4().makeTranslation(u, v, z))
      .multiply(new Matrix4().makeRotationZ(Math.PI + face))
      .multiply(new Matrix4().makeScale(s, s, s))
      .multiply(Y_UP);
    this.kit.push({ id, matrix: m });
  }

  lamp(u: number, v: number, z: number, power: number, room: number, night = true, day = false) {
    this.lamps.push({ at: this.point(u, v, z), power, room, night, day });
  }

  result(): InteriorGeometry {
    const geoms = new Map<IMat, BufferGeometry>();
    for (const [mat, list] of this.parts) {
      const merged = mergeGeometries(list);
      list.forEach((g) => g.dispose());
      if (merged) {
        merged.computeBoundingSphere();
        geoms.set(mat, merged);
      }
    }
    return { geoms, kit: this.kit, lamps: this.lamps };
  }
}

// ------------------------------------------------------------------ fit --

/** The item moved off the walls it was set into: the layout puts backs on the
 *  walls' centre lines, so pieces would sink half a wall deep. The back moves
 *  forward to the wall's face; sides cut by a wall shrink (wide pieces) or
 *  move clear (narrow ones). */
function fitted(item: Item, walls: Wall[]): Item & { glassBack: boolean } {
  const [fx, fy] = NORMAL[item.facing];
  const toLocal = (x: number, y: number): [number, number] => {
    const [dx, dy] = [x - item.at[0], y - item.at[1]];
    return [dx * fy - dy * fx, dx * fx + dy * fy];
  };
  let u0 = -item.w / 2, u1 = item.w / 2, v0 = 0, v1 = item.d;
  let back = 0, front = 0, left = 0, right = 0;
  let glassBack = false;
  for (const w of walls) {
    if (w.kind === "railing") continue;
    const t = T[w.kind] / 2 + 0.004;
    const horizontal = Math.abs(w.a[1] - w.b[1]) < 1e-3;
    const [x0, y0, x1, y1] = horizontal
      ? [Math.min(w.a[0], w.b[0]) - (w.kind === "outer" || w.kind === "inner" ? t : 0), w.a[1] - t, Math.max(w.a[0], w.b[0]) + (w.kind === "outer" || w.kind === "inner" ? t : 0), w.a[1] + t]
      : [w.a[0] - t, Math.min(w.a[1], w.b[1]) - (w.kind === "outer" || w.kind === "inner" ? t : 0), w.a[0] + t, Math.max(w.a[1], w.b[1]) + (w.kind === "outer" || w.kind === "inner" ? t : 0)];
    const [pa, pb] = [toLocal(x0, y0), toLocal(x1, y1)];
    const [a0, a1] = [Math.min(pa[0], pb[0]), Math.max(pa[0], pb[0])];
    const [b0, b1] = [Math.min(pa[1], pb[1]), Math.max(pa[1], pb[1])];
    if (a1 <= u0 + 1e-3 || a0 >= u1 - 1e-3 || b1 <= v0 + 1e-3 || b0 >= v1 - 1e-3) continue;
    const alongU = a1 - a0 > b1 - b0;
    if (alongU) {
      if ((b0 + b1) / 2 < item.d / 2) {
        back = Math.max(back, b1 - v0);
        if (w.kind === "glazing" || w.kind === "window") glassBack = true;
      }
      else front = Math.max(front, v1 - b0);
    } else if ((a0 + a1) / 2 < 0) left = Math.max(left, a1 - u0);
    else right = Math.max(right, u1 - a0);
  }
  v0 += back;
  v1 += back;
  if (front > 0) v1 = Math.max(v0 + 0.2, Math.min(v1, item.d - front));
  if (item.w < 0.9 && (left > 0) !== (right > 0)) {
    const shift = left > 0 ? left : -right;
    u0 += shift;
    u1 += shift;
  } else {
    u0 += left;
    u1 -= right;
  }
  return { ...item, at: itemPoint(item, (u0 + u1) / 2, v0), w: u1 - u0, d: v1 - v0, glassBack };
}

// -------------------------------------------------------------- the shell --

const SHELL_MAT: Partial<Record<Mat, IMat>> = {
  wall: "paint", skirting: "skirting", white: "sill", pane: "glass", frame: "frame", steel: "steel",
};

function wallThicknessAt(walls: Wall[], p: [number, number], horizontal: boolean) {
  let t = 0.1;
  for (const w of walls) {
    if ((Math.abs(w.a[1] - w.b[1]) < 1e-3) !== horizontal) continue;
    for (const e of [w.a, w.b]) if (Math.hypot(e[0] - p[0], e[1] - p[1]) < 0.03) t = Math.max(t, T[w.kind]);
  }
  return t;
}

const inRect = (r: Rect, x: number, y: number, pad = 0) => x > r[0] - pad && x < r[2] + pad && y > r[1] - pad && y < r[3] + pad;

function shell(b: Builder, apt: Apartment, walls: Wall[], doors: ReturnType<typeof interiorOf>["doors"]) {
  b.plan();
  for (const w of walls) {
    wallBoxes(w, (mat, [x0, y0, z0, x1, y1, z1]) => {
      const m = SHELL_MAT[mat];
      if (m) b.box(m, x0, y0, z0, x1, y1, z1, 0, mat === "wall" ? "u" : "u");
    }, ROOM_H);
  }
  // Tiles on the bathroom walls to door height, a stone sill inside each window.
  const baths = apt.rooms.filter((r) => r.kind === "bathroom").flatMap((r) => r.rects);
  for (const w of walls) {
    if (w.kind !== "outer" && w.kind !== "inner") continue;
    const horizontal = Math.abs(w.a[1] - w.b[1]) < 1e-3;
    const t = T[w.kind] / 2;
    for (const R of baths) {
      if (horizontal) {
        const y = w.a[1];
        const lo = Math.max(Math.min(w.a[0], w.b[0]), R[0]), hi = Math.min(Math.max(w.a[0], w.b[0]), R[2]);
        if (hi - lo < 0.05) continue;
        if (Math.abs(y - R[1]) < 0.02) b.box("wallTile", lo + t, y + t, 0, hi - t, y + t + 0.014, 2.1);
        if (Math.abs(y - R[3]) < 0.02) b.box("wallTile", lo + t, y - t - 0.014, 0, hi - t, y - t, 2.1);
      } else {
        const x = w.a[0];
        const lo = Math.max(Math.min(w.a[1], w.b[1]), R[1]), hi = Math.min(Math.max(w.a[1], w.b[1]), R[3]);
        if (hi - lo < 0.05) continue;
        if (Math.abs(x - R[0]) < 0.02) b.box("wallTile", x + t, lo - t, 0, x + t + 0.014, hi + t, 2.1);
        if (Math.abs(x - R[2]) < 0.02) b.box("wallTile", x - t - 0.014, lo - t, 0, x - t, hi + t, 2.1);
      }
    }
  }
  // Doors: lintel, lining, architraves both sides, and the leaf, open.
  doors.forEach(({ a, b: e, hinge, swing, width }, k) => {
    const horizontal = Math.abs(a[1] - e[1]) < 1e-3;
    const t = wallThicknessAt(walls, a, horizontal);
    const [lo, hi] = horizontal ? [Math.min(a[0], e[0]), Math.max(a[0], e[0])] : [Math.min(a[1], e[1]), Math.max(a[1], e[1])];
    const at = horizontal ? a[1] : a[0];
    const across = (mat: IMat, u0: number, u1: number, d0: number, d1: number, z0: number, z1: number) => horizontal
      ? b.box(mat, u0, at + d0, z0, u1, at + d1, z1)
      : b.box(mat, at + d0, u0, z0, at + d1, u1, z1);
    const glazed = walls.some((w) => w.kind === "glazing" && [w.a, w.b].some((p) => Math.hypot(p[0] - a[0], p[1] - a[1]) < 0.03 || Math.hypot(p[0] - e[0], p[1] - e[1]) < 0.03));
    const H = glazed ? HEAD : 2.1;
    across("paint", lo, hi, -t / 2, t / 2, H, ROOM_H);
    if (glazed) {
      across("frame", lo, hi, -0.035, 0.035, H - 0.06, H);
      across("frame", lo, lo + 0.06, -0.035, 0.035, 0, H);
      across("frame", hi - 0.06, hi, -0.035, 0.035, 0, H);
    } else {
      // Lining in the opening, architraves round it on both faces.
      across("skirting", lo, lo + 0.018, -t / 2 - 0.002, t / 2 + 0.002, 0, H);
      across("skirting", hi - 0.018, hi, -t / 2 - 0.002, t / 2 + 0.002, 0, H);
      across("skirting", lo, hi, -t / 2 - 0.002, t / 2 + 0.002, H - 0.018, H);
      for (const s of [-1, 1]) {
        const [d0, d1] = s < 0 ? [-t / 2 - 0.016, -t / 2] : [t / 2, t / 2 + 0.016];
        across("skirting", lo - 0.07, lo, d0, d1, 0, H + 0.07);
        across("skirting", hi, hi + 0.07, d0, d1, 0, H + 0.07);
        across("skirting", lo - 0.07, hi + 0.07, d0, d1, H, H + 0.07);
      }
    }
    // The leaf, open 90° along the swing from the hinge.
    const leafW = width - (glazed ? 0.1 : 0.04);
    const entrance = k === 0 && !glazed;
    const facing: Facade = horizontal ? (swing[1] > 0 ? "N" : "S") : (swing[0] > 0 ? "E" : "W");
    // A frame whose v runs along the swing from the hinge and u across the wall line.
    const hingeIn: [number, number] = [hinge[0] + (horizontal ? (hinge[0] < (lo + hi) / 2 ? 0.03 : -0.03) : 0),
      hinge[1] + (horizontal ? 0 : (hinge[1] < (lo + hi) / 2 ? 0.03 : -0.03))];
    b.item({ at: hingeIn, facing });
    const leaf: IMat = glazed ? "frame" : entrance ? "entrance" : "doorLeaf";
    const lz = glazed ? H - 0.07 : 2.08;
    if (glazed) {
      b.box("frame", -0.03, 0.02, 0.01, 0.03, leafW, 0.08);
      b.box("frame", -0.03, 0.02, lz - 0.07, 0.03, leafW, lz);
      b.box("frame", -0.03, 0.02, 0.01, 0.03, 0.08, lz);
      b.box("frame", -0.03, leafW - 0.06, 0.01, 0.03, leafW, lz);
      b.box("glass", -0.01, 0.08, 0.08, 0.01, leafW - 0.06, lz - 0.07);
      b.box("chrome", -0.05, leafW - 0.1, 1.0, 0.05, leafW - 0.08, 1.2, 0.008);
    } else {
      const th = entrance ? 0.06 : 0.04;
      b.box(leaf, -th / 2, 0.02, 0.01, th / 2, leafW, lz, 0.004);
      // Two shaker panels, a raised rim round each, on both faces.
      for (const s of [-1, 1]) {
        const f = s * th / 2;
        for (const [z0, z1] of [[0.15, 0.95], [1.12, lz - 0.15]]) {
          const [v0, v1] = [0.15, leafW - 0.13];
          const rim = (a0: number, b0: number, a1: number, b1: number) => b.box(leaf, Math.min(f, f + s * 0.006), a0, b0, Math.max(f, f + s * 0.006), a1, b1);
          rim(v0, z0, v1, z0 + 0.02);
          rim(v0, z1 - 0.02, v1, z1);
          rim(v0, z0, v0 + 0.02, z1);
          rim(v1 - 0.02, z0, v1, z1);
        }
        // Lever handle on a round rose.
        const hv = leafW - 0.07;
        b.box("chrome", Math.min(f, f + s * 0.012), hv - 0.027, 0.973, Math.max(f, f + s * 0.012), hv + 0.027, 1.027, 0.01);
        b.box("chrome", Math.min(f + s * 0.05, f + s * 0.062), hv - 0.13, 0.99, Math.max(f + s * 0.05, f + s * 0.062), hv + 0.01, 1.01, 0.006);
        b.box("chrome", Math.min(f, f + s * 0.06), hv - 0.008, 0.992, Math.max(f, f + s * 0.06), hv + 0.008, 1.008, 0.006);
      }
      for (const z of [0.25, 1.85]) b.box("chrome", -th / 2 - 0.004, 0.012, z, th / 2 + 0.004, 0.024, z + 0.1, 0.003);
    }
    b.plan();
  });
}

/** Window openings, for the lighting: corners in building coordinates, wound
 *  so the window's normal points out of `room`. */
export interface WindowLight { room: number; corners: [number, number, number][] }

function windowsOf(apt: Apartment, walls: Wall[], top: number): WindowLight[] {
  const out: WindowLight[] = [];
  for (const w of walls) {
    if (w.kind !== "window" && w.kind !== "glazing") continue;
    const [mx, my] = [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2];
    const horizontal = Math.abs(w.a[1] - w.b[1]) < 1e-3;
    const [z0, z1] = w.kind === "window" ? [SILL, HEAD] : [0.02, HEAD];
    for (const n of [1, -1]) {
      const [px, py] = horizontal ? [mx, my + n * 0.2] : [mx + n * 0.2, my];
      const room = apt.rooms.findIndex((r) => r.rects.some((R) => inRect(R, px, py)));
      if (room < 0 || apt.rooms[room].kind === "balcony") continue;
      const t = T[w.kind] / 2;
      const [ax, ay] = horizontal ? [w.a[0], my + n * t] : [mx + n * t, w.a[1]];
      const [bx, by] = horizontal ? [w.b[0], my + n * t] : [mx + n * t, w.b[1]];
      let c: [number, number, number][] = [[ax, ay, top + z0], [bx, by, top + z0], [bx, by, top + z1], [ax, ay, top + z1]];
      // Right-hand normal of the quad must point out of the room (away from it).
      const e1 = [c[1][0] - c[0][0], c[1][1] - c[0][1], 0], e2 = [0, 0, 1];
      const nrm = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2]];
      const inward = horizontal ? [0, n] : [n, 0];
      if (nrm[0] * inward[0] + nrm[1] * inward[1] > 0) c = [c[1], c[0], c[3], c[2]];
      out.push({ room, corners: c });
    }
  }
  return out;
}

// ----------------------------------------------------------- furniture --

const FREE = new Set<Item["kind"]>(["rug", "coffee_table", "chair", "armchair", "dining", "bistro"]);

const roomOf = (apt: Apartment, x: number, y: number) => apt.rooms.findIndex((r) => r.rects.some((R) => inRect(R, x, y)));

function furnish(b: Builder, apt: Apartment, items: Item[], walls: Wall[]) {
  let plants = 0;
  for (const raw of items) {
    const it = FREE.has(raw.kind) ? { ...raw, glassBack: false } : fitted(raw, walls);
    b.item(it);
    const { w, d } = it;
    const l = -w / 2, r = w / 2;
    const c = itemPoint(it, 0, d / 2);
    const room = roomOf(apt, c[0], c[1]);
    switch (it.kind) {
      case "bed": bed(b, w, d, room); break;
      case "nightstand":
      {
        const s = Math.min(1, w / 0.55, d / 0.45);
        b.piece("side_table_01", 0, d / 2, 0, 0, s);
        tableLamp(b, -0.06 * s, d / 2, 0.551 * s, room);
        break;
      }
      case "wardrobe": wardrobe(b, w, d, 2.3, it.kind); break;
      case "hall_storage":
        if (d >= 0.5) wardrobe(b, w, d, 2.3, it.kind);
        else hallUnit(b, w, d);
        break;
      case "desk": desk(b, w, d, room); break;
      case "chair": b.piece("dining_chair_02", 0, d / 2, 0, 0, 1); break;
      case "armchair": b.piece("modern_arm_chair_01", 0, d / 2, 0, 0, Math.min(1, w / 0.82, d / 0.95)); break;
      case "sofa": sofa(b, w, d); break;
      case "coffee_table":
        b.piece("modern_coffee_table_01", 0, d / 2, 0, Math.PI / 2, Math.min(1.1, w / 1.2, d / 0.6) * 1.0);
        b.piece("ceramic_vase_02", w * 0.22, d / 2, 0.39, 0, 0.55);
        break;
      case "rug": b.box("rug", l, 0, 0, r, d, 0.014, 0.006); break;
      case "tv_unit": tvUnit(b, w, d, it.glassBack); break;
      case "dining": dining(b, w, d); break;
      case "kitchen": kitchen(b, w, d); break;
      case "fridge": tall(b, w, d); break;
      case "bath": bath(b, w, d); break;
      case "shower": shower(b, w, d); break;
      case "toilet": toilet(b, w, d); break;
      case "basin": basin(b, w, d); break;
      case "washer": washer(b, w, d); break;
      case "bistro":
        b.piece("outdoor_table_chair_set_01", 0, d / 2, 0, Math.PI / 2, Math.max(0.8, Math.min(1, w / 1.717)));
        break;
      case "plant": {
        const big = w >= 0.48;
        const id: KitId = big && plants++ % 2 === 1 ? "potted_plant_01" : "potted_plant_02";
        const [sx, , sz] = KIT_SIZE[id];
        b.piece(id, 0, d / 2, 0, b.rand() * 6, Math.min(w * 1.25 / sx, (big ? 1.3 : 0.75) / sz));
        break;
      }
    }
  }
}

function tableLamp(b: Builder, u: number, v: number, z: number, room: number) {
  b.lathe("ceramic", u, v, z, [[0, 0], [0.05, 0], [0.07, 0.06], [0.065, 0.16], [0.03, 0.24], [0.012, 0.26], [0.012, 0.3], [0, 0.3]], 24);
  b.lathe("shade", u, v, z + 0.27, [[0.13, 0], [0.1, 0.2]], 32);
  b.lamp(u, v, z + 0.36, 0.35, room);
}

function bed(b: Builder, w: number, d: number, _room: number) {
  const l = -w / 2, r = w / 2;
  // A rug under the lower two thirds of the bed.
  b.box("rug", l - 0.45, 0.75, 0, r + 0.45, d + 0.55, 0.014, 0.006);
  // Upholstered headboard, oak frame on short legs, mattress.
  b.cushion("sofa", l - 0.05, 0, 0.12, r + 0.05, 0.09, 1.12, 0.04, 0.012, 0, 0, 0.002);
  b.box("oak", l, 0.06, 0.1, r, d, 0.3, 0.012);
  for (const [u, v] of [[l + 0.06, 0.15], [r - 0.06, 0.15], [l + 0.06, d - 0.06], [r - 0.06, d - 0.06]]) b.cyl("oak", u, v, 0, 0.1, 0.022, 0.026, 12);
  b.cushion("linen", l + 0.02, 0.1, 0.3, r - 0.02, d - 0.01, 0.52, 0.06, 0.008, 0, 0, 0.001);
  // The duvet over the lower two thirds, hanging over the sides, its top turned back.
  b.cushion("duvet", l - 0.045, 0.66, 0.3, r + 0.045, d + 0.04, 0.6, 0.06, 0.03, 0, 0, 0.009);
  b.cushion("duvet", l - 0.035, 0.57, 0.5, r + 0.035, 0.82, 0.64, 0.05, 0.02, 0.05, 0, 0.006);
  // Pillows, euro pillows leaning on the headboard, a cushion and a throw.
  const n = w > 1.2 ? 2 : 1;
  const pw = (w - 0.14 - (n - 1) * 0.06) / n;
  for (let k = 0; k < n; k++) {
    const u0 = l + 0.07 + k * (pw + 0.06);
    b.cushion("linen", u0, 0.14, 0.5, u0 + pw, 0.56, 0.64, 0.07, 0.045, 0, (b.rand() - 0.5) * 0.06, 0.004);
    b.cushion("duvet", u0 + 0.05, 0.12, 0.56, u0 + pw - 0.05, 0.26, 0.92, 0.06, 0.04, -0.35, (b.rand() - 0.5) * 0.08, 0.004);
  }
  b.cushion("accent", -0.2, 0.42, 0.6, 0.2, 0.56, 0.86, 0.05, 0.035, -0.45, (b.rand() - 0.5) * 0.3, 0.003);
  b.cushion("throw", l - 0.07, d - 0.62, 0.47, r + 0.07, d - 0.18, 0.625, 0.02, 0.008, 0, 0, 0.006);
  // A picture over the bed.
  b.piece("hanging_picture_frame_01", w > 1.2 ? -0.36 : 0, 0.01, 1.3, 0, 0.75);
  if (w > 1.2) b.piece("hanging_picture_frame_01", 0.36, 0.01, 1.3, 0, 0.75);
}

/** Tall cupboards: carcass, doors with a shadow gap and bar handles, a plinth. */
function wardrobe(b: Builder, w: number, d: number, h: number, _kind: string) {
  const l = -w / 2, r = w / 2;
  b.box("plinth", l + 0.02, 0, 0, r - 0.02, d - 0.05, 0.08);
  b.box("cabinet", l, 0, 0.08, l + 0.018, d - 0.02, h);
  b.box("cabinet", r - 0.018, 0, 0.08, r, d - 0.02, h);
  b.box("cabinet", l, 0, h - 0.02, r, d - 0.02, h);
  const n = Math.max(1, Math.round(w / 0.5));
  const dw = w / n;
  for (let k = 0; k < n; k++) {
    const u0 = l + k * dw + 0.002, u1 = l + (k + 1) * dw - 0.002;
    b.box("oak", u0, d - 0.022, 0.085, u1, d, h - 0.004, 0.002);
    const hu = k % 2 === 0 ? u1 - 0.05 : u0 + 0.05;
    b.box("black", hu - 0.007, d, 0.95, hu + 0.007, d + 0.03, 1.35, 0.005);
  }
  // Air over the cupboard to the ceiling is painted wall: a bulkhead.
  b.box("paint", l, 0, h, r, d, ROOM_H);
}

/** A low hall cabinet with a mirror and a row of coat hooks over it, a pouffe. */
function hallUnit(b: Builder, w: number, d: number) {
  const l = -w / 2, r = w / 2;
  b.box("plinth", l + 0.02, 0, 0, r - 0.02, d - 0.04, 0.1);
  b.box("cabinet", l, 0, 0.1, r, d - 0.02, 0.86, 0.004);
  const n = Math.max(1, Math.round(w / 0.45));
  for (let k = 0; k < n; k++) {
    const u0 = l + (k * w) / n + 0.003, u1 = l + ((k + 1) * w) / n - 0.003;
    b.box("cabinet", u0, d - 0.02, 0.105, u1, d, 0.855, 0.003);
    b.box("black", (u0 + u1) / 2 - 0.06, d, 0.8, (u0 + u1) / 2 + 0.06, d + 0.022, 0.812, 0.004);
  }
  b.box("oak", l - 0.01, 0, 0.86, r + 0.01, d + 0.01, 0.89, 0.004);
  b.piece("wicker_basket_02", l + 0.25, d / 2, 0.89, 0, 0.9);
  b.piece("ceramic_vase_04", r - 0.18, d / 2, 0.89, 0, 0.75);
  // Mirror over it, hooks to one side.
  b.box("oak", -Math.min(0.35, w / 2 - 0.05), 0, 1.05, Math.min(0.35, w / 2 - 0.05), 0.025, 1.95, 0.01);
  b.box("mirror", -Math.min(0.32, w / 2 - 0.08), 0.025, 1.08, Math.min(0.32, w / 2 - 0.08), 0.03, 1.92);
}

function desk(b: Builder, w: number, d: number, room: number) {
  const l = -w / 2, r = w / 2;
  b.box("oak", l, 0, 0.72, r, d, 0.75, 0.006);
  for (const u of [l + 0.04, r - 0.04]) for (const v of [0.05, d - 0.05]) b.box("black", u - 0.015, v - 0.015, 0, u + 0.015, v + 0.015, 0.72, 0.004);
  b.box("cabinet", l + 0.06, 0.04, 0.6, r - 0.06, d - 0.04, 0.72, 0.004);
  // A laptop, a lamp and a few books.
  b.box("steel", -0.17, d * 0.4, 0.75, 0.17, d * 0.4 + 0.24, 0.764, 0.004);
  b.box("steel", -0.17, d * 0.4 - 0.01, 0.764, 0.17, d * 0.4 + 0.004, 0.98, 0.004);
  b.box("screen", -0.16, d * 0.4 + 0.004, 0.774, 0.16, d * 0.4 + 0.006, 0.97);
  tableLamp(b, r - 0.18, 0.15, 0.75, room);
  b.piece("book_encyclopedia_set_01", l + 0.25, 0.12, 0.75, 0, 0.6);
  b.piece("potted_plant_04", l + 0.55, 0.12, 0.75, 0, 1);
}

function sofa(b: Builder, w: number, d: number) {
  const l = -w / 2, r = w / 2;
  const seats = Math.max(1, Math.round((w - 0.4) / 0.75));
  const sw = (w - 0.36) / seats;
  for (const [u, v] of [[l + 0.07, 0.07], [r - 0.07, 0.07], [l + 0.07, d - 0.07], [r - 0.07, d - 0.07]]) b.cyl("oak", u, v, 0, 0.1, 0.02, 0.026, 12);
  b.cushion("sofa", l + 0.01, 0.01, 0.1, r - 0.01, d - 0.01, 0.4, 0.04, 0.004, 0, 0, 0.001);
  b.cushion("sofa", l, 0, 0.3, r, 0.2, 0.8, 0.07, 0.012, 0, 0, 0.002);
  b.cushion("sofa", l, 0, 0.3, l + 0.18, d, 0.64, 0.07, 0.012, 0, 0, 0.002);
  b.cushion("sofa", r - 0.18, 0, 0.3, r, d, 0.64, 0.07, 0.012, 0, 0, 0.002);
  for (let k = 0; k < seats; k++) {
    const u0 = l + 0.18 + k * sw;
    b.cushion("sofa", u0 + 0.006, 0.19, 0.38, u0 + sw - 0.006, d - 0.01, 0.55, 0.06, 0.025, 0, 0, 0.004);
    b.cushion("sofa", u0 + 0.01, 0.13, 0.53, u0 + sw - 0.01, 0.34, 0.92, 0.07, 0.035, -0.2, 0, 0.004);
  }
  // Scatter cushions and a throw over one arm.
  b.cushion("accent", l + 0.22, 0.3, 0.52, l + 0.64, 0.44, 0.93, 0.06, 0.045, -0.75, 0.25, 0.004);
  b.cushion("accent2", r - 0.64, 0.3, 0.52, r - 0.22, 0.44, 0.93, 0.06, 0.045, -0.75, -0.3, 0.004);
  if (w > 2.0) b.cushion("linen", r - 1.02, 0.3, 0.52, r - 0.66, 0.42, 0.86, 0.05, 0.04, -0.75, 0.15, 0.004);
  b.cushion("throw", l - 0.015, -0.01, 0.6, l + 0.38, d + 0.015, 0.66, 0.02, 0.006, 0, 0, 0.004);
  // Pictures over it.
  if (w > 1.4) {
    b.piece("hanging_picture_frame_01", -0.34, 0.01, 1.2, 0, 0.8);
    b.piece("hanging_picture_frame_01", 0.34, 0.01, 1.2, 0, 0.8);
  }
}

function tvUnit(b: Builder, w: number, d: number, onStand: boolean) {
  const l = -w / 2, r = w / 2;
  for (const u of [l + 0.08, r - 0.08]) for (const v of [0.06, d - 0.06]) b.cyl("black", u, v, 0, 0.12, 0.014, 0.014, 10);
  b.box("oak", l, 0, 0.12, r, d, 0.5, 0.006);
  const n = 3;
  for (let k = 0; k < n; k++) {
    const u0 = l + 0.01 + (k * (w - 0.02)) / n + 0.002, u1 = l + 0.01 + ((k + 1) * (w - 0.02)) / n - 0.002;
    b.box("oak", u0, d, 0.14, u1, d + 0.006, 0.48, 0.002);
    b.box("black", (u0 + u1) / 2 - 0.08, d + 0.006, 0.44, (u0 + u1) / 2 + 0.08, d + 0.02, 0.452, 0.004);
  }
  // A 55" screen on the wall (on a stand when the unit stands at a window), a few things on the unit.
  const tw = Math.min(1.24, w - 0.3);
  const [tz, tv] = onStand ? [0.6, d * 0.35] : [0.95, 0.01];
  if (onStand) {
    b.box("black", -0.2, tv - 0.08, 0.5, 0.2, tv + 0.12, 0.51, 0.004);
    b.box("black", -0.03, tv + 0.01, 0.51, 0.03, tv + 0.03, tz + 0.1);
  } else b.box("black", -0.25, d * 0.5, 0.5, 0.25, d * 0.5 + 0.08, 0.58, 0.02);
  b.box("black", -tw / 2, tv, tz, tw / 2, tv + 0.04, tz + tw * 0.57, 0.006);
  b.box("screen", -tw / 2 + 0.008, tv + 0.04, tz + 0.008, tw / 2 - 0.008, tv + 0.042, tz + tw * 0.57 - 0.008);
  b.piece("ceramic_vase_01", l + 0.2, d / 2, 0.5, 0, 0.8);
  b.piece("book_encyclopedia_set_01", r - 0.35, d / 2, 0.5, 0, 0.55);
  b.piece("potted_plant_04", r - 0.12, d / 2, 0.5, 0, 1.1);
}

function dining(b: Builder, w: number, d: number) {
  const l = -w / 2, r = w / 2;
  const [t0, t1] = [0.55, d - 0.55];
  b.box("oak", l, t0, 0.725, r, t1, 0.765, 0.01);
  b.box("oak", l + 0.06, t0 + 0.06, 0.65, r - 0.06, t1 - 0.06, 0.725, 0.004);
  for (const [u, v] of [[l + 0.08, t0 + 0.08], [r - 0.08, t0 + 0.08], [l + 0.08, t1 - 0.08], [r - 0.08, t1 - 0.08]]) {
    b.box("oak", u - 0.025, v - 0.025, 0, u + 0.025, v + 0.025, 0.725, 0.006, "z");
  }
  const n = Math.max(1, Math.floor(w / 0.6));
  for (let k = 0; k < n; k++) {
    const u = l + (k + 0.5) * (w / n);
    b.piece("dining_chair_02", u, t0 - 0.12, 0, 0, 1);
    b.piece("dining_chair_02", u, t1 + 0.12, 0, Math.PI, 1);
  }
  b.piece("ceramic_vase_04", 0, d / 2, 0.765, 0, 0.8);
}

/** The kitchen run: plinth, carcasses with doors and drawers, an oven under
 *  the hob, a sink with a mixer tap, stone worktop, tiled splashback, wall
 *  units with a hood and a light strip under them. */
function kitchen(b: Builder, w: number, d: number) {
  const l = -w / 2, r = w / 2;
  const WT = 0.88, TOP = 0.92;
  b.box("plinth", l, 0, 0, r, d - 0.06, 0.1);
  const sink = l + Math.min(0.9, Math.max(0.35, w * 0.3));
  const hob = w >= 1.7 ? r - 0.5 : null;
  // Modules about 0.6 wide; the one under the hob is the oven.
  const n = Math.max(1, Math.round(w / 0.6));
  const mw = w / n;
  for (let k = 0; k < n; k++) {
    const u0 = l + k * mw + 0.002, u1 = l + (k + 1) * mw - 0.002, uc = (u0 + u1) / 2;
    b.box("cabinet", u0, 0, 0.1, u1, d - 0.03, WT - 0.004);
    const oven = hob !== null && Math.abs(uc - hob) < mw / 2;
    const drawers = !oven && Math.abs(uc - sink) > mw / 2 && k % 2 === 1;
    if (oven) {
      b.box("cabinet", u0, d - 0.03, 0.104, u1, d - 0.01, 0.24, 0.002);
      b.box("blackGlass", u0 + 0.01, d - 0.03, 0.25, u1 - 0.01, d - 0.008, 0.84, 0.004);
      b.box("steel", u0 + 0.06, d - 0.008, 0.78, u1 - 0.06, d + 0.035, 0.8, 0.008);
      b.box("steel", u0 + 0.03, d - 0.009, 0.25, u1 - 0.03, d - 0.006, 0.3);
    } else if (drawers) {
      for (const [z0, z1] of [[0.104, 0.36], [0.364, 0.62], [0.624, WT - 0.006]]) {
        b.box("cabinet", u0, d - 0.03, z0, u1, d - 0.008, z1, 0.002);
        b.box("steel", uc - 0.12, d - 0.008, z1 - 0.06, uc + 0.12, d + 0.025, z1 - 0.048, 0.005);
      }
    } else {
      b.box("cabinet", u0, d - 0.03, 0.104, u1, d - 0.008, WT - 0.006, 0.002);
      b.box("steel", uc - 0.12, d - 0.008, WT - 0.07, uc + 0.12, d + 0.025, WT - 0.058, 0.005);
    }
  }
  // Worktop round the sink's cut-out, the sink, its tap.
  const [s0, s1] = [sink - 0.27, sink + 0.27];
  const [sv0, sv1] = [0.1, d - 0.1];
  b.box("worktop", l, 0, WT, s0, d + 0.02, TOP, 0.003);
  b.box("worktop", s1, 0, WT, r, d + 0.02, TOP, 0.003);
  b.box("worktop", s0, 0, WT, s1, sv0, TOP);
  b.box("worktop", s0, sv1, WT, s1, d + 0.02, TOP, 0.003);
  b.box("steel", s0 + 0.005, sv0, WT - 0.2, s1 - 0.005, sv1, WT - 0.19);
  b.box("steel", s0 + 0.005, sv0, WT - 0.2, s0 + 0.012, sv1, TOP - 0.002);
  b.box("steel", s1 - 0.012, sv0, WT - 0.2, s1 - 0.005, sv1, TOP - 0.002);
  b.box("steel", s0, sv0, WT - 0.2, s1, sv0 + 0.007, TOP - 0.002);
  b.box("steel", s0, sv1 - 0.007, WT - 0.2, s1, sv1, TOP - 0.002);
  b.cyl("chrome", sink, sv0 + 0.03, WT - 0.19, WT - 0.18, 0.025);
  b.cyl("chrome", sink, 0.06, TOP, TOP + 0.06, 0.028, 0.024);
  b.tube("chrome", [[sink, 0.06, TOP + 0.05], [sink, 0.06, TOP + 0.3], [sink, 0.14, TOP + 0.36], [sink, 0.24, TOP + 0.3], [sink, 0.25, TOP + 0.24]], 0.012);
  b.box("chrome", sink + 0.02, 0.05, TOP + 0.1, sink + 0.08, 0.07, TOP + 0.112, 0.004);
  if (hob !== null) {
    b.box("blackGlass", hob - 0.29, 0.06, TOP, hob + 0.29, 0.56, TOP + 0.006, 0.003);
    for (const [du, dv, rad] of [[-0.14, 0.18, 0.09], [0.14, 0.18, 0.07], [-0.14, 0.42, 0.07], [0.14, 0.42, 0.09]]) {
      b.ring("steel", hob + du, dv, TOP + 0.0065, rad, 0.0018);
    }
    // Hood over the hob.
    b.box("steel", hob - 0.3, 0, 1.5, hob + 0.3, 0.5, 1.58, 0.01);
    b.box("steel", hob - 0.14, 0, 1.58, hob + 0.14, 0.26, 2.3, 0.004);
  }
  // Splashback tiles to the wall units, the wall units and their light.
  b.box("splash", l, -0.004, TOP, r, 0.008, 1.5);
  const units = Math.max(1, Math.round(w / 0.6));
  const uw = w / units;
  for (let k = 0; k < units; k++) {
    const u0 = l + k * uw + 0.002, u1 = l + (k + 1) * uw - 0.002;
    if (hob !== null && u1 > hob - 0.3 && u0 < hob + 0.3) continue;
    b.box("cabinet", u0, 0.008, 1.5, u1, 0.33, 2.3);
    b.box("cabinet", u0, 0.33, 1.502, u1, 0.35, 2.298, 0.002);
    b.box("steel", u0 + 0.02, 0.35, 1.52, u1 - 0.02, 0.37, 1.532, 0.004);
    b.box("glow", u0 + 0.02, 0.05, 1.495, u1 - 0.02, 0.07, 1.5);
  }
  b.box("paint", l, 0, 2.3, r, 0.35, ROOM_H);
  // Things on the worktop.
  b.box("oak", sink + 0.4, 0.04, TOP, sink + 0.78, 0.07, TOP + 0.28, 0.01);
  b.box("oak", sink + 0.36, 0.08, TOP, sink + 0.66, 0.3, TOP + 0.02, 0.006);
  b.piece("potted_plant_04", l + 0.15, 0.15, TOP, 0, 1);
  b.lathe("ceramic", r - 0.16, 0.15, TOP, [[0, 0], [0.07, 0], [0.075, 0.12], [0.07, 0.16], [0.0, 0.17]], 24);
  b.cyl("black", r - 0.16, 0.15, TOP + 0.16, TOP + 0.18, 0.02);
}

/** A tall housing with the fridge in it: two doors with bar handles. */
function tall(b: Builder, w: number, d: number) {
  const l = -w / 2, r = w / 2;
  b.box("plinth", l, 0, 0, r, d - 0.06, 0.1);
  b.box("cabinet", l, 0, 0.1, r, d - 0.025, 2.3);
  b.box("cabinet", l + 0.002, d - 0.025, 0.104, r - 0.002, d - 0.004, 1.2, 0.002);
  b.box("cabinet", l + 0.002, d - 0.025, 1.204, r - 0.002, d - 0.004, 2.296, 0.002);
  b.box("steel", r - 0.06, d - 0.004, 0.75, r - 0.045, d + 0.03, 1.15, 0.006);
  b.box("steel", r - 0.06, d - 0.004, 1.26, r - 0.045, d + 0.03, 1.66, 0.006);
  b.box("paint", l, 0, 2.3, r, d, ROOM_H);
}

function bath(b: Builder, w: number, d: number) {
  const l = -w / 2, r = w / 2;
  // A built-in tub: tiled apron, white rim, a deep basin.
  b.box("wallTile", l, d - 0.03, 0, r, d, 0.5);
  b.box("wallTile", l, 0, 0, l + 0.03, d, 0.5);
  b.box("wallTile", r - 0.03, 0, 0, r, d, 0.5);
  b.box("ceramic", l, 0, 0.5, r, 0.07, 0.56, 0.01);
  b.box("ceramic", l, d - 0.07, 0.5, r, d, 0.56, 0.01);
  b.box("ceramic", l, 0, 0.5, l + 0.07, d, 0.56, 0.01);
  b.box("ceramic", r - 0.07, 0, 0.5, r, d, 0.56, 0.01);
  // The basin inside the rim: a floor and four sloping sides.
  b.box("ceramicIn", l + 0.07, 0.07, 0.1, r - 0.07, d - 0.07, 0.13, 0.02);
  b.box("ceramicIn", l + 0.07, 0.07, 0.1, l + 0.1, d - 0.07, 0.56);
  b.box("ceramicIn", r - 0.1, 0.07, 0.1, r - 0.07, d - 0.07, 0.56);
  b.box("ceramicIn", l + 0.07, 0.07, 0.1, r - 0.07, 0.1, 0.56);
  b.box("ceramicIn", l + 0.07, d - 0.1, 0.1, r - 0.07, d - 0.07, 0.56);
  // Mixer on the wall, a hand shower, a towel over the rim.
  b.box("chrome", r - 0.45, 0, 0.75, r - 0.25, 0.04, 0.81, 0.012);
  b.tube("chrome", [[r - 0.35, 0.04, 0.78], [r - 0.35, 0.12, 0.76], [r - 0.35, 0.16, 0.72]], 0.012, 8);
  b.box("chrome", r - 0.2, 0, 0.9, r - 0.18, 0.04, 1.9);
  b.cyl("chrome", r - 0.19, 0.08, 1.75, 1.8, 0.05);
  b.box("glass", r - 0.75, d - 0.02, 0.56, r - 0.01, d - 0.008, 2.0);
  b.cushion("linen", l + 0.25, d - 0.08, 0.32, l + 0.6, d + 0.02, 0.6, 0.02, 0.005);
}

function shower(b: Builder, w: number, d: number) {
  const l = -w / 2, r = w / 2;
  b.box("ceramic", l, 0, 0, r, d, 0.04, 0.01);
  b.box("steel", -0.06, d / 2 - 0.06, 0.04, 0.06, d / 2 + 0.06, 0.043);
  b.box("glass", l + 0.02, d - 0.02, 0.04, r - 0.3, d - 0.01, 2.0);
  b.box("chrome", l + 0.01, d - 0.025, 0.04, l + 0.03, d - 0.005, 2.0);
  b.box("chrome", l + 0.02, d - 0.025, 1.98, r - 0.3, d - 0.005, 2.0);
  // Rain head on an arm, mixer.
  b.box("chrome", -0.01, 0, 2.05, 0.01, 0.3, 2.07);
  b.cyl("chrome", 0, 0.3, 2.02, 2.04, 0.11, 0.11, 32);
  b.box("chrome", -0.08, 0, 1.0, 0.08, 0.035, 1.12, 0.01);
  b.cyl("chrome", 0, 0.05, 1.04, 1.08, 0.022);
}

function toilet(b: Builder, w: number, d: number) {
  // Wall-hung: a boxed-in cistern with a flush plate, an egg-shaped bowl.
  const half = Math.max(w / 2, 0.22);
  b.box("wallTile", -half, 0, 0, half, 0.14, 1.1);
  b.box("ceramic", -half, 0, 1.1, half, 0.16, 1.13, 0.004);
  b.box("chrome", -0.11, 0.14, 0.86, 0.11, 0.146, 1.0, 0.004);
  b.lathe("ceramic", 0, 0.14 + Math.min(0.28, (d - 0.14) / 2), 0.25,
    [[0, 0], [0.09, 0], [0.13, 0.02], [0.17, 0.08], [0.185, 0.15], [0.18, 0.17], [0, 0.17]], 32, 1, Math.min(1.4, (d - 0.15) / 0.36));
  b.lathe("ceramic", 0, 0.14 + Math.min(0.28, (d - 0.14) / 2), 0.42,
    [[0, 0], [0.18, 0], [0.185, 0.015], [0.17, 0.03], [0, 0.03]], 32, 1, Math.min(1.4, (d - 0.15) / 0.36));
}

function basin(b: Builder, w: number, d: number) {
  const l = -w / 2, r = w / 2;
  // A floating oak vanity with a drawer, a ceramic top with a bowl, a mirror.
  b.box("oak", l, 0, 0.42, r, d - 0.02, 0.8, 0.006);
  b.box("black", -0.1, d - 0.02, 0.7, 0.1, d + 0.005, 0.712, 0.004);
  b.box("oak", l, 0, 0.8, r, d, 0.82, 0.004);
  // A vessel bowl on the top.
  const bs = Math.min(1, (w - 0.1) / 0.42, (d - 0.08) / 0.38);
  b.lathe("ceramicIn", 0, d / 2 + 0.02, 0.82, [[0.0, 0.0], [0.1, 0.0], [0.16, 0.025], [0.19, 0.08], [0.2, 0.13], [0.192, 0.135], [0.18, 0.085], [0.15, 0.035], [0.09, 0.012], [0, 0.012]], 40, bs, bs * 0.85);
  b.cyl("chrome", 0, 0.04, 0.82, 1.08, 0.016);
  b.box("chrome", -0.012, 0.04, 1.06, 0.012, 0.17, 1.075, 0.006);
  b.box("chrome", -0.006, 0.06, 1.075, 0.006, 0.08, 1.12, 0.003);
  b.box("mirror", l + 0.02, 0, 1.15, r - 0.02, 0.02, 1.9, 0.01);
  b.box("glow", l + 0.04, 0.02, 1.16, r - 0.04, 0.026, 1.175);
  b.piece("ceramic_vase_04", r - 0.07, 0.07, 0.82, 0, 0.35);
}

function washer(b: Builder, w: number, d: number) {
  const l = -w / 2, r = w / 2;
  b.box("ceramic", l, 0, 0, r, d, 0.85, 0.02);
  b.box("black", l + 0.03, d, 0.72, r - 0.03, d + 0.004, 0.82, 0.004);
  b.box("ceramic", l + 0.04, d, 0.74, l + 0.22, d + 0.01, 0.8, 0.004);
  b.ring("chrome", 0, d + 0.012, 0.42, 0.17, 0.018, true);
  b.disc("blackGlass", 0, d + 0.004, 0.42, 0.155);
  b.cushion("linen", l + 0.06, 0.1, 0.85, r - 0.1, 0.4, 0.93, 0.02, 0.006);
}

// -------------------------------------------------------------- dressing --

function curtains(b: Builder, apt: Apartment, walls: Wall[]) {
  b.plan();
  for (const w of walls) {
    if (w.kind !== "window") continue;
    const [mx, my] = [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2];
    const horizontal = Math.abs(w.a[1] - w.b[1]) < 1e-3;
    for (const n of [1, -1]) {
      const [px, py] = horizontal ? [mx, my + n * 0.3] : [mx + n * 0.3, my];
      const room = roomOf(apt, px, py);
      if (room < 0 || !["living", "bedroom"].includes(apt.rooms[room].kind)) continue;
      const facing: Facade = horizontal ? (n > 0 ? "N" : "S") : (n > 0 ? "E" : "W");
      const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
      b.item({ at: [mx + (horizontal ? 0 : n * 0.11), my + (horizontal ? n * 0.11 : 0)], facing });
      b.box("frame", -len / 2 - 0.2, 0.12, HEAD + 0.14, len / 2 + 0.2, 0.14, HEAD + 0.16, 0.008);
      for (const s of [-1, 1]) {
        const [u0, u1] = s < 0 ? [-len / 2 - 0.18, -len / 2 + 0.25] : [len / 2 - 0.25, len / 2 + 0.18];
        b.drape("curtain", u0, u1, 0.1, 0.02, HEAD + 0.13, 0.028);
      }
      b.plan();
    }
  }
}

/** Ceiling, lights in it (a pendant over tables, flush drums elsewhere), and
 *  the lamps for the lighting. */
function ceilings(b: Builder, apt: Apartment, items: Item[], walk: boolean) {
  b.plan();
  apt.rooms.forEach((room, i) => {
    if (room.kind === "balcony") return;
    const [cx, cy] = roomAnchor(room);
    const area = room.area_m2;
    const table = items.find((it) => it.kind === "dining" && roomOf(apt, ...itemPoint(it, 0, it.d / 2)) === i);
    const windowless = room.kind === "hall" || room.kind === "bathroom";
    const power = Math.min(2.6, 0.9 + area * 0.09);
    if (walk) for (const [x0, y0, x1, y1] of room.rects) b.box("ceiling", x0, y0, ROOM_H, x1, y1, ROOM_H + 0.06);
    if (table) {
      const [tx, ty] = itemPoint(table, 0, table.d / 2);
      if (walk) {
        b.item({ at: [tx, ty], facing: "N" });
        b.piece("modern_ceiling_lamp_01", 0, 0, ROOM_H - 0.952, 0, 1);
        b.plan();
      }
      b.lamp(tx, ty, ROOM_H - 0.85, power * 0.7, i);
    }
    if (walk && (!table || Math.hypot(tx(table) - cx, ty(table) - cy) > 1.2)) {
      b.cyl("ceiling", cx, cy, ROOM_H - 0.07, ROOM_H, 0.2, 0.2, 40);
      b.cyl("glow", cx, cy, ROOM_H - 0.072, ROOM_H - 0.07, 0.18, 0.18, 40);
    }
    if (!table || Math.hypot(tx(table) - cx, ty(table) - cy) > 1.2) b.lamp(cx, cy, ROOM_H - 0.3, power, i, true, windowless);
    else if (windowless) b.lamp(cx, cy, ROOM_H - 0.3, power, i, true, true);
  });
  function tx(t: Item) { return itemPoint(t, 0, t.d / 2)[0]; }
  function ty(t: Item) { return itemPoint(t, 0, t.d / 2)[1]; }
}

const FLOOR: Record<Apartment["rooms"][number]["kind"], IMat> = {
  living: "floorOak", bedroom: "floorOak", kitchen: "floorOak", hall: "floorHall", bathroom: "floorBath", balcony: "deck",
};
export const FLOOR_MATS = new Set<IMat>(Object.values(FLOOR));

function floors(b: Builder, apt: Apartment) {
  b.plan();
  for (const room of apt.rooms) for (const [x0, y0, x1, y1] of room.rects) b.box(FLOOR[room.kind], x0, y0, -0.12, x1, y1, 0);
}

// ----------------------------------------------------------------- entry --

export interface BuiltInterior extends InteriorGeometry { windows: WindowLight[] }

/** The apartment's walls, doors, windows and furniture at full height, and
 *  with `walk` the ceiling and its lights. */
export function buildInterior(catalog: Catalog, apt: Apartment, top: number, walk: boolean): BuiltInterior {
  const { walls, doors, items } = interiorOf(catalog, apt);
  const b = new Builder(top);
  floors(b, apt);
  shell(b, apt, walls, doors);
  furnish(b, apt, items, walls);
  curtains(b, apt, walls);
  ceilings(b, apt, items, walk);
  return { ...b.result(), windows: windowsOf(apt, walls, top) };
}
