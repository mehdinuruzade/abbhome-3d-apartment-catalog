import { subtract } from "../viewer/shapes";
import type { Catalog } from "./catalog";
import type { Apartment, Cell, Facade, RoomKind } from "./types";

// A suggested interior for an apartment, worked out from its room plan: walls
// with windows, doors, and furniture to suit each kind of room. The exported
// layout fixes the rooms; doors, windows and furniture here are illustrative.
// Everything is in building metres (x east, y north), shared by the plan
// drawing in the details panel and the furnished floor view.

export type Point = [number, number];
export type Rect = [number, number, number, number];

export type WallKind = "outer" | "inner" | "window" | "glazing" | "railing";

/** A straight wall on the plan. window: low wall under glass; glazing: glass to
 *  the floor (onto a balcony); railing: a balcony's open edge. */
export interface Wall { a: Point; b: Point; kind: WallKind }

/** A door opening a..b. The leaf turns on `hinge` and opens 90° along `swing`. */
export interface Door { a: Point; b: Point; hinge: Point; swing: Point; width: number; entrance: boolean }

/** Keep the swing for plan drawings and furniture clearance. In 3D only
 * the entrance stays shut, with its latch at the opposite jamb. */
export function doorLeafTip({ a, b, hinge, swing, width, entrance }: Door): Point {
  if (entrance) return hinge === a ? b : a;
  return [hinge[0] + width * swing[0], hinge[1] + width * swing[1]];
}

export type ItemKind =
  | "bed" | "nightstand" | "wardrobe" | "desk" | "chair"
  | "sofa" | "armchair" | "coffee_table" | "rug" | "tv_unit" | "dining"
  | "kitchen" | "fridge"
  | "bath" | "shower" | "toilet" | "basin" | "washer"
  | "hall_storage" | "bistro" | "plant";

/** A piece of furniture `w` wide along the wall it backs onto and `d` deep from
 *  it; `at` is the middle of its back edge and it faces `facing`. Free-standing
 *  pieces use the same frame. */
export interface Item { kind: ItemKind; at: Point; w: number; d: number; facing: Facade }

export interface Interior { walls: Wall[]; doors: Door[]; items: (Item & { glassBack: boolean })[] }

const EPS = 0.02;
const NORMAL: Record<Facade, Point> = { S: [0, -1], N: [0, 1], W: [-1, 0], E: [1, 0] };
export const OPPOSITE: Record<Facade, Facade> = { S: "N", N: "S", W: "E", E: "W" };
const along = (side: Facade) => side === "S" || side === "N";    // the span runs along x
const near = (a: number, b: number) => Math.abs(a - b) < EPS;

/** Where (u along the back, v out from it) of an item lands in building metres. */
export function itemPoint({ at, facing }: Pick<Item, "at" | "facing">, u: number, v: number): Point {
  const [fx, fy] = NORMAL[facing];
  return [at[0] + u * fy + v * fx, at[1] - u * fx + v * fy];   // along the back = facing turned clockwise
}

/** The building-metre box covered by u0..u1 x v0..v1 of an item (the whole item by default). */
export function itemRect(item: Item, u0 = -item.w / 2, v0 = 0, u1 = item.w / 2, v1 = item.d): Rect {
  const [ax, ay] = itemPoint(item, u0, v0);
  const [bx, by] = itemPoint(item, u1, v1);
  return [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
}

export const overlaps = (a: Rect, b: Rect) =>
  a[0] < b[2] - 0.001 && b[0] < a[2] - 0.001 && a[1] < b[3] - 0.001 && b[1] < a[3] - 0.001;
const within = (r: Rect, o: Rect) =>
  r[0] > o[0] - EPS && r[1] > o[1] - EPS && r[2] < o[2] + EPS && r[3] < o[3] + EPS;
const area = (r: Rect) => (r[2] - r[0]) * (r[3] - r[1]);

/** A stretch of edge: `side` is its outward normal, `at` the line's y (S, N) or
 *  x (W, E), from..to its extent along the line. */
interface Span { side: Facade; at: number; from: number; to: number }

function sides([x0, y0, x1, y1]: Rect): Span[] {
  return [
    { side: "S", at: y0, from: x0, to: x1 }, { side: "N", at: y1, from: x0, to: x1 },
    { side: "W", at: x0, from: y0, to: y1 }, { side: "E", at: x1, from: y0, to: y1 },
  ];
}

/** The stretch of `span` that rectangle r covers from the outside, if any. */
function touching(span: Span, [x0, y0, x1, y1]: Rect): [number, number] | null {
  const [at, lo, hi] = { S: [y1, x0, x1], N: [y0, x0, x1], W: [x1, y0, y1], E: [x0, y0, y1] }[span.side];
  if (!near(at, span.at)) return null;
  const a = Math.max(lo, span.from), b = Math.min(hi, span.to);
  return b - a > EPS ? [a, b] : null;
}

function ends(s: Span, from = s.from, to = s.to): [Point, Point] {
  return along(s.side) ? [[from, s.at], [to, s.at]] : [[s.at, from], [s.at, to]];
}

function merge(spans: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const [a, b] of [...spans].sort((p, q) => p[0] - q[0])) {
    const last = out[out.length - 1];
    if (last && a <= last[1] + EPS) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** What lies beyond a stretch of a room's edge: another room (`depth`: how far
 *  its rectangle reaches back from the edge), the core, a neighbouring
 *  apartment, or the outside. */
type Beyond = { room: number; depth: number } | "core" | "unit" | "outside";
interface Piece extends Span { room: number; beyond: Beyond }

function roomPieces(apt: Apartment, others: Cell[]): Piece[] {
  const out: Piece[] = [];
  apt.rooms.forEach((room, i) => {
    for (const rect of room.rects) {
      for (const span of sides(rect)) {
        const own = room.rects.flatMap((r) => (r === rect ? [] : [touching(span, r)])).filter((s) => s !== null);
        for (const [from, to] of subtract(span.from, span.to, own)) {
          const part = { ...span, from, to };
          const hits: [number, number, Beyond][] = [];
          apt.rooms.forEach((o, j) => {
            if (j !== i) for (const r of o.rects) {
              const t = touching(part, r);
              if (t) hits.push([t[0], t[1], { room: j, depth: along(part.side) ? r[3] - r[1] : r[2] - r[0] }]);
            }
          });
          for (const c of others) {
            const t = touching(part, c.rect);
            if (t) hits.push([t[0], t[1], c.kind === "core" ? "core" : "unit"]);
          }
          for (const [a, b, beyond] of hits) out.push({ ...part, from: a, to: b, room: i, beyond });
          for (const [a, b] of subtract(from, to, hits.map(([a, b]) => [a, b]))) {
            if (b - a > EPS) out.push({ ...part, from: a, to: b, room: i, beyond: "outside" });
          }
        }
      }
    }
  });
  return out;
}

const WINDOWED = new Set<RoomKind>(["living", "bedroom", "kitchen"]);
const DOOR_WIDTH: Record<RoomKind, number> = { living: 0.85, bedroom: 0.8, kitchen: 0.8, bathroom: 0.7, hall: 1.0, balcony: 0.8 };
// Who a room's door opens from when no hallway touches it, best first.
const FALLBACK: Record<RoomKind, RoomKind[]> = {
  living: ["kitchen", "bedroom"], kitchen: ["living", "bedroom"], bedroom: ["living", "kitchen"],
  bathroom: ["bedroom", "living", "kitchen"], hall: [], balcony: [],
};
const BALCONY_FROM: RoomKind[] = ["living", "kitchen", "bedroom"];
const MIN_DEPTH = 0.6;          // metres: a room any shallower is no place for a door to open onto

const cache = new WeakMap<Apartment, Interior>();

/** The apartment's walls, doors and furniture (nothing for an apartment without a room plan). */
export function interiorOf(catalog: Catalog, apt: Apartment): Interior {
  const hit = cache.get(apt);
  if (hit) return hit;
  const mine = new Set(apt.cells);
  const others = catalog.cells.filter((c) => c.floor === apt.floor && c.tower === apt.tower && !mine.has(c.id));
  const tower = catalog.towers.find((t) => t.id === apt.tower);
  const build = (unit: Apartment, neighbours: Cell[]): Interior =>
    unit.rooms.length ? furnish(unit, roomPieces(unit, neighbours)) : { walls: [], doors: [], items: [] };
  let result: Interior;
  if (tower && (tower.turn || tower.offset.some(Boolean))) {
    // Work in plan coordinates. A turned tower must agree with the same
    // rendered plan rotated 180°, including hinge choices and furniture.
    const [x, y] = tower.offset, sign = tower.turn ? -1 : 1;
    const mm = (n: number) => Math.round(n * 1000) / 1000;
    const local = ([a, b, c, d]: Rect): Rect => tower.turn
      ? [mm(x - c), mm(y - d), mm(x - a), mm(y - b)]
      : [mm(a - x), mm(b - y), mm(c - x), mm(d - y)];
    const world = ([u, v]: Point): Point => [x + sign * u, y + sign * v];
    const rooms = apt.rooms.map((r) => ({ ...r, rects: r.rects.map(local) }));
    const plan = build({ ...apt, rooms }, others.map((c) => ({ ...c, rect: local(c.rect) })));
    result = {
      walls: plan.walls.map((w) => ({ ...w, a: world(w.a), b: world(w.b) })),
      doors: plan.doors.map((d) => {
        const a = world(d.a), b = world(d.b);
        return { ...d, a, b, hinge: d.hinge === d.a ? a : b, swing: [sign * d.swing[0], sign * d.swing[1]] };
      }),
      items: plan.items.map((i) => ({ ...i, at: world(i.at), facing: tower.turn ? OPPOSITE[i.facing] : i.facing })),
    };
  } else result = build(apt, others);
  cache.set(apt, result);
  return result;
}

export const WALL_THICKNESS: Record<WallKind, number> = { outer: 0.22, inner: 0.1, window: 0.22, glazing: 0.12, railing: 0.06 };

/** Solid walls close the corners. Glass ends at its jamb. Allow an extra
 * reveal for blinds and curtains where tall pieces meet a window end-on. */
export function wallRect(w: Wall, reveal = 0, trim = 0): Rect {
  const t = WALL_THICKNESS[w.kind] / 2 + trim;
  const end = w.kind === "outer" || w.kind === "inner" ? t : 0;
  const alongX = Math.abs(w.a[1] - w.b[1]) < 0.001;
  const dx = alongX ? end : t + reveal, dy = alongX ? t + reveal : end;
  return [Math.min(w.a[0], w.b[0]) - dx, Math.min(w.a[1], w.b[1]) - dy,
    Math.max(w.a[0], w.b[0]) + dx, Math.max(w.a[1], w.b[1]) + dy];
}

export function needsSolidWall(kind: ItemKind) {
  return ["bed", "kitchen", "fridge", "wardrobe", "hall_storage", "tv_unit"].includes(kind);
}

export const GLASS_CLEARANCE = 0.16;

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
    const [x0, y0, x1, y1] = wallRect(w, 0, 0.004);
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

function furnish(apt: Apartment, pieces: Piece[]): Interior {
  const kind = (i: number) => apt.rooms[i].kind;
  const doors: (Door & { span: Span })[] = [];
  const blocked: Rect[] = [];

  // A door on piece p, opening into room p.room (or the room beyond it), near
  // the end of a long wall closest to `towards`.
  const addDoor = (p: Piece, width: number, intoOwn: boolean, towards?: Point) => {
    const mid = (p.from + p.to) / 2;
    let c = mid;
    if (p.to - p.from > 2.2 && towards) {
      const t = along(p.side) ? towards[0] : towards[1];
      // A turned tower can shift the midpoint by a fraction of a millimetre
      // after export. Give tied distances the same jamb in every copy.
      c = t < mid - 0.001 ? p.from + 0.15 + width / 2 : p.to - 0.15 - width / 2;
    }
    const [a, b] = ends(p, c - width / 2, c + width / 2);
    const n = NORMAL[p.side];
    const swing: Point = intoOwn ? [-n[0], -n[1]] : n;
    // Hinge on the jamb nearest a return wall in the room of the swing.
    // A short shared span may be halfway along that room's wall.
    const into = intoOwn || typeof p.beyond !== "object" ? p.room : p.beyond.room;
    const bounds = apt.rooms[into].rects.find((r) => sides(r).some((s) =>
      along(s.side) === along(p.side) && near(s.at, p.at) && s.from < c && c < s.to));
    const centre = !bounds ? mid : along(p.side) ? (bounds[0] + bounds[2]) / 2 : (bounds[1] + bounds[3]) / 2;
    // In an L-shaped entrance, leave the turn into the rest of the hall free.
    const main = apt.rooms[into].rects.reduce((r, t) => area(t) > area(r) ? t : r);
    const turn = p.beyond === "core" && main !== bounds;
    const hingeLow = turn ? c < (along(p.side) ? (main[0] + main[2]) / 2 : (main[1] + main[3]) / 2) : c < centre;
    const door = { a, b, hinge: hingeLow ? a : b, swing, width, entrance: p.beyond === "core",
      span: { ...p, from: c - width / 2, to: c + width / 2 } };
    doors.push(door);
    // Keep the leaf's sweep clear, and a step in front on the other side.
    const sweep = (depth: number, dir: Point): Rect => {
      const [p0, p1] = [a, b].map(([x, y]): Point => [x + dir[0] * depth, y + dir[1] * depth]);
      const xs = [a[0], b[0], p0[0], p1[0]], ys = [a[1], b[1], p0[1], p1[1]];
      return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    };
    const step = kind(p.room) === "kitchen" ? 1.05 : 0.7;
    blocked.push(sweep(width + 0.05, swing), sweep(step, [-swing[0], -swing[1]]));
    return door;
  };
  // Where a door between rooms i and j can go: not onto a strip of j too
  // shallow to step into (the plans carry slivers a few centimetres deep).
  const shared = (i: number, j: number) =>
    pieces.filter((p) => p.room === i && typeof p.beyond === "object" && p.beyond.room === j && p.beyond.depth >= MIN_DEPTH);
  const longest = (list: Piece[], min: number) =>
    list.filter((p) => p.to - p.from >= min).sort((p, q) => q.to - q.from - (p.to - p.from))[0];

  // The front door: on the longest stretch of a hallway against the core,
  // narrowed to fit a short one.
  const fromCore = pieces.filter((p) => p.beyond === "core");
  const entrancePiece = longest(fromCore.filter((p) => kind(p.room) === "hall"), 0.95) ?? longest(fromCore, 1.1);
  const entrance = entrancePiece &&
    addDoor(entrancePiece, Math.min(DOOR_WIDTH.hall, entrancePiece.to - entrancePiece.from - 0.1), true);
  const towards: Point | undefined = entrance && [(entrance.a[0] + entrance.b[0]) / 2, (entrance.a[1] + entrance.b[1]) / 2];

  // With two bathrooms or more, one is the main bedroom's own (en suite) and
  // opens from it; the others open as usual (below).
  const ensuite = ensuiteOf(apt, shared, longest);

  // Every other room opens off a hallway, or off the room its kind falls back to.
  const hallDoor = (i: number) => longest(apt.rooms.flatMap((r, j) =>
    r.kind === "hall" ? shared(i, j) : []), DOOR_WIDTH[kind(i)] + 0.1);
  const doorOf = new Map<number, Door>();
  apt.rooms.forEach((room, i) => {
    if (room.kind === "hall" || room.kind === "balcony" || i === ensuite?.bath) return;
    const width = DOOR_WIDTH[room.kind];
    let piece = hallDoor(i);
    for (const k of FALLBACK[room.kind]) {
      if (piece) break;
      piece = longest(apt.rooms.flatMap((r, j) => (r.kind === k ? shared(i, j) : [])), width + 0.1);
    }
    if (piece) {
      // Where the bedroom is off the studio (1C), open back against the
      // hall wall, leaving the turn to the bedroom and kitchen clear.
      const intoHall = room.kitchenette && typeof piece.beyond === "object" &&
        kind(piece.beyond.room) === "hall" && piece.beyond.depth > 2 * width &&
        apt.rooms.some((r, j) => r.kind === "bedroom" && !hallDoor(j));
      doorOf.set(i, addDoor(piece, width, !intoHall, towards));
    }
  });
  if (ensuite) {
    // Near the bedroom's own door, leaving the rest of its walls for the bed and wardrobe.
    const own = doorOf.get(ensuite.bed);
    const by: Point | undefined = own ? [(own.a[0] + own.b[0]) / 2, (own.a[1] + own.b[1]) / 2] : towards;
    addDoor(longest(shared(ensuite.bath, ensuite.bed), DOOR_WIDTH.bathroom + 0.1)!, DOOR_WIDTH.bathroom, true, by);
  }
  apt.rooms.forEach((room, i) => {
    if (room.kind !== "balcony") return;
    for (const k of BALCONY_FROM) {
      const piece = longest(apt.rooms.flatMap((r, j) => (r.kind === k ? shared(i, j) : [])), DOOR_WIDTH.balcony + 0.1);
      if (piece) {
        addDoor(piece, DOOR_WIDTH.balcony, false);   // opens into the flat, not onto the balcony
        break;
      }
    }
  });

  // At a corner with two doorways, swing away from the other threshold.
  // Both hinge choices occupy the same reserved square.
  for (const d of doors) {
    const obstructs = ([x, y]: Point) => doors.some((other) => {
      if (other === d) return false;
      const dx = (other.a[0] + other.b[0]) / 2 - x;
      const dy = (other.a[1] + other.b[1]) / 2 - y;
      const [sx, sy] = d.swing;
      const forward = dx * sx + dy * sy;
      return forward > 0 && forward < d.width + other.width / 2 && Math.abs(dx * sy - dy * sx) < 0.65;
    });
    const alt = d.hinge === d.a ? d.b : d.a;
    if (obstructs(d.hinge) && !obstructs(alt)) d.hinge = alt;
  }

  // Walls, each shared one once; windows along the outside of habitable rooms.
  const walls: Wall[] = [];
  const windows: Span[] = [];
  const wall = (s: Span, kind: WallKind, from = s.from, to = s.to) => {
    const [a, b] = ends(s, from, to);
    walls.push({ a, b, kind });
  };
  const outside = new Map<string, Piece[]>();
  for (const p of pieces) {
    const k = kind(p.room);
    if (typeof p.beyond === "object") {
      if (p.beyond.room > p.room) wall(p, k === "balcony" || kind(p.beyond.room) === "balcony" ? "glazing" : "inner");
      if (k === "balcony" || kind(p.beyond.room) === "balcony") windows.push(p);
    } else if (p.beyond !== "outside") wall(p, "outer");
    else if (k === "balcony") wall(p, "railing");
    else if (!WINDOWED.has(k)) wall(p, "outer");
    else {
      const key = `${p.room}${p.side}${p.at.toFixed(2)}`;
      outside.set(key, [...(outside.get(key) ?? []), p]);
    }
  }
  for (const list of outside.values()) {
    for (const [from, to] of merge(list.map((p) => [p.from, p.to]))) {
      const s = { ...list[0], from, to };
      const length = to - from;
      if (length < 0.9) { wall(s, "outer"); continue; }
      const n = length > 4.2 ? 2 : 1;
      const width = Math.min(2.4, (length - 0.7 - (n - 1) * 0.6) / n);
      let x = from + (length - (n * width + (n - 1) * 0.6)) / 2;
      wall(s, "outer", from, x);
      for (let k = 0; k < n; k++) {
        wall(s, "window", x, x + width);
        windows.push({ ...s, from: x, to: x + width });
        const next = k < n - 1 ? x + width + 0.6 : to;
        wall(s, "outer", x + width, next);
        x = next;
      }
    }
  }

  // Door openings cut the walls they sit in.
  const cutWalls = walls.flatMap((w) => {
    const horizontal = near(w.a[1], w.b[1]);
    const at = horizontal ? w.a[1] : w.a[0];
    const [lo, hi] = horizontal ? [w.a[0], w.b[0]] : [w.a[1], w.b[1]];
    const holes = doors.filter((d) => along(d.span.side) === horizontal && near(d.span.at, at))
      .map((d): [number, number] => [d.span.from, d.span.to]);
    return subtract(Math.min(lo, hi), Math.max(lo, hi), holes).filter(([a, b]) => b - a > EPS)
      .map(([a, b]): Wall => ({ kind: w.kind, a: horizontal ? [a, at] : [at, a], b: horizontal ? [b, at] : [at, b] }));
  });

  const items = new Layout(apt, pieces, doors.map((d) => d.span), windows, blocked, cutWalls).all();
  return { walls: cutWalls, doors: doors.map(({ span, ...door }) => door), items };
}

/** In an apartment with two bathrooms or more, the bathroom that belongs to a
 *  bedroom and opens only from it: the largest bedroom first (the main one),
 *  then the others; of the bathrooms sharing a wall with it, one that has no
 *  way to the hallway first, then the smaller. Only while another bathroom
 *  still opens off the hallway, living room or kitchen, so nobody has to go
 *  through a bedroom to reach one. Null when no bathroom qualifies. */
function ensuiteOf(apt: Apartment, shared: (i: number, j: number) => Piece[],
  longest: (list: Piece[], min: number) => Piece | undefined): { bath: number; bed: number } | null {
  const of = (kind: RoomKind) => apt.rooms.flatMap((r, i) => (r.kind === kind ? [i] : []));
  const baths = of("bathroom");
  if (baths.length < 2) return null;
  const min = DOOR_WIDTH.bathroom + 0.1;
  const reachable = (b: number) => (["hall", "living", "kitchen"] as RoomKind[])
    .some((k) => of(k).some((j) => longest(shared(b, j), min)));
  const beds = of("bedroom").sort((p, q) => apt.rooms[q].area_m2 - apt.rooms[p].area_m2);
  for (const bed of beds) {
    const options = baths
      .filter((b) => longest(shared(b, bed), min) && baths.some((o) => o !== b && reachable(o)))
      .sort((p, q) => Number(reachable(p)) - Number(reachable(q)) || apt.rooms[p].area_m2 - apt.rooms[q].area_m2);
    if (options.length) return { bath: options[0], bed };
  }
  return null;
}

// ------------------------------------------------------------- furniture --

type Align = "centre" | "start" | "end";
interface Against { tall?: boolean; align?: Align[]; range?: [number, number]; clear?: number }

/** Places furniture room by room against real walls, clear of door sweeps,
 *  windows (for tall pieces) and what is already placed. */
class Layout {
  private items: Interior["items"] = [];
  private room = 0;
  private wallBoxes: Rect[];
  private glass: Rect[];

  constructor(private apt: Apartment, private pieces: Piece[], private doors: Span[],
    private windows: Span[], private blocked: Rect[], private walls: Wall[]) {
    this.wallBoxes = walls.map((w) => wallRect(w));
    this.glass = walls.filter((w) => w.kind === "window" || w.kind === "glazing").map((w) => wallRect(w, GLASS_CLEARANCE));
  }

  all(): Interior["items"] {
    const baths = this.apt.rooms.filter((r) => r.kind === "bathroom").sort((a, b) => b.area_m2 - a.area_m2);
    this.apt.rooms.forEach((room, i) => {
      this.room = i;
      const main = room.rects.reduce((a, b) => (area(b) > area(a) ? b : a));
      if (room.kind === "bedroom") this.bedroom(main);
      else if (room.kind === "living") this.living(main, !!room.kitchenette);
      else if (room.kind === "kitchen") this.kitchen(main);
      else if (room.kind === "bathroom") this.bathroom(main, room === baths[0]);
      else if (room.kind === "hall") this.hall(main);
      else this.balcony(main);
    });
    return this.items;
  }

  /** Wall runs along side `side` of R (within `range`), minus doors and, for tall pieces, windows. */
  private runs(R: Rect, side: Facade, tall: boolean, range?: [number, number]): [number, number][] {
    const line = { S: R[1], N: R[3], W: R[0], E: R[2] }[side];
    const [lo, hi] = range ?? (along(side) ? [R[0], R[2]] : [R[1], R[3]]);
    const onLine = (s: Span) => s.side === side && near(s.at, line);
    let runs = merge(this.pieces.filter((p) => p.room === this.room && onLine(p))
      .map((p): [number, number] => [Math.max(p.from, lo), Math.min(p.to, hi)]).filter(([a, b]) => b - a > EPS));
    // Doors on this line, from this room's side or the room beyond.
    const holes = this.doors.filter((d) => along(d.side) === along(side) && near(d.at, line))
      .map((d): [number, number] => [d.from - 0.1, d.to + 0.1]);
    if (tall) holes.push(...this.windows.filter(onLine).map((w): [number, number] => [w.from, w.to]));
    runs = runs.flatMap(([a, b]) => subtract(a, b, holes));
    return runs.filter(([a, b]) => b - a > EPS);
  }

  private longestRun(R: Rect, side: Facade, tall: boolean, range?: [number, number]) {
    return Math.max(0, ...this.runs(R, side, tall, range).map(([a, b]) => b - a));
  }

  /** The best spot for a w x d piece backed against side `side` of R, or null. */
  private against(R: Rect, side: Facade, kind: ItemKind, w: number, d: number, o: Against = {}): Item | null {
    const line = { S: R[1], N: R[3], W: R[0], E: R[2] }[side];
    const runs = this.runs(R, side, o.tall ?? false, o.range);
    if (o.align?.[0] === "end") runs.reverse();
    for (const [a, b] of runs) {
      if (b - a < w - 1e-6) continue;
      const prefs = (o.align ?? ["centre"]).map((k) => (k === "start" ? a : k === "end" ? b - w : (a + b - w) / 2));
      const sweep = Array.from({ length: Math.floor((b - a - w) / 0.1) + 1 }, (_, k) => a + k * 0.1)
        .sort((p, q) => Math.abs(p - prefs[0]) - Math.abs(q - prefs[0]));
      for (const p of [...prefs, ...sweep]) {
        const mid = p + w / 2;
        const item: Item = { kind, at: along(side) ? [mid, line] : [line, mid], w, d, facing: OPPOSITE[side] };
        // Test the final footprint, including the wall finish. In particular,
        // fit a kitchen as one run so the fridge cannot slide into a cabinet.
        const placed = fitted(item, this.walls);
        if (this.fits(placed, R, o.clear ?? 0)) return placed;
      }
    }
    return null;
  }

  /** A free-standing piece near `centre`, its width along `facing` turned clockwise. */
  private free(R: Rect, kind: ItemKind, w: number, d: number, facing: Facade, centre: Point, margin = 0.25): Item | null {
    const steps = [0, 0.15, -0.15, 0.3, -0.3, 0.5, -0.5, 0.75, -0.75, 1, -1];
    for (const dx of steps) {
      for (const dy of steps) {
        const probe: Item = { kind, at: [0, 0], w, d, facing };
        const [fx, fy] = NORMAL[facing];
        probe.at = [centre[0] + dx - fx * d / 2, centre[1] + dy - fy * d / 2];
        const r = itemRect(probe);
        const room: Rect = [R[0] + margin, R[1] + margin, R[2] - margin, R[3] - margin];
        if (within(r, room) && this.fits(probe, R, 0)) return probe;
      }
    }
    return null;
  }

  private fits(item: Item, R: Rect, clear: number) {
    const r = itemRect(item);
    if (item.w <= 0 || item.d <= 0 || !within(r, R) || this.blocked.some((b) => overlaps(b, r)) ||
        this.wallBoxes.some((b) => overlaps(b, r)) ||
        (needsSolidWall(item.kind) && this.glass.some((b) => overlaps(b, r)))) return false;
    if (!clear) return true;
    // A working aisle may share empty floor with another aisle. It must be
    // usable even when the neighbouring furniture was fitted first.
    const aisle = itemRect(item, -item.w / 2, item.d, item.w / 2, item.d + clear);
    return within(aisle, R) && !this.items.some((other) => other.kind !== "rug" && overlaps(aisle, itemRect(other)));
  }

  private add(item: Item, clear = 0) {
    this.items.push({ glassBack: false, ...item });
    if (item.kind !== "rug") this.blocked.push(itemRect(item));
    if (clear > 0) this.blocked.push(itemRect(item, -item.w / 2, item.d, item.w / 2, item.d + clear));
  }

  /** R's sides, the ones with the longest solid wall first. */
  private sidesBySolid(R: Rect, skip: Facade[] = []): Facade[] {
    return (["S", "N", "W", "E"] as Facade[]).filter((s) => !skip.includes(s))
      .sort((a, b) => {
        // A rotated copy can lose a millimetre at a neighbouring cell.
        // Keep the stable wall order for tied runs in the shared plan.
        const delta = this.longestRun(R, b, true) - this.longestRun(R, a, true);
        return Math.abs(delta) <= 0.001001 ? 0 : delta;
      });
  }

  private bedroom(R: Rect) {
    const [W, H] = [R[2] - R[0], R[3] - R[1]];
    const bw = Math.min(W, H) >= 2.7 ? 1.6 : 0.9;
    let bedSide: Facade | null = null;
    for (const side of this.sidesBySolid(R)) {
      if ((along(side) ? H : W) < 2.0 + 0.7) continue;
      const length = (along(side) ? H : W) < 2.8 ? 1.9 : 2;
      const group = this.against(R, side, "bed", bw + 1.0, length, { tall: true, clear: 0.6 });
      if (!group) continue;
      const bed = { ...group, w: bw };
      this.add(bed, 0.6);
      // Keep the turn around the foot clear even if a cupboard fits in
      // the corner. Allow both bedside tables in the headboard zone.
      this.blocked.push(itemRect(bed, -bw / 2 - 0.66, 0.42, bw / 2 + 0.66, length + 0.6));
      for (const u of [-1, 1]) {
        this.add({ ...group, kind: "nightstand", at: itemPoint(group, u * (bw / 2 + 0.27), 0), w: 0.45, d: 0.4 });
      }
      bedSide = side;
      break;
    }
    const sides = this.sidesBySolid(R, bedSide ? [bedSide] : []);
    if (bedSide) sides.push(bedSide);
    storage: for (const width of [2, 1.6, 1.2, 1]) {
      for (const side of sides) {
        const item = this.against(R, side, "wardrobe", width, 0.6, { tall: true, align: ["start", "end"], clear: 0.6 });
        if (item) { this.add(item, 0.6); break storage; }
      }
    }
    if (area(R) >= 12.5 && Math.max(W, H) > 5) {
      const bright = (["S", "N", "W", "E"] as Facade[]).filter((s) => s !== bedSide)
        .sort((a, b) => this.windowLength(R, b) - this.windowLength(R, a));
      for (const side of bright) {
        const desk = this.against(R, side, "desk", 1.2, 0.5, { clear: 0.6 });
        if (!desk) continue;
        const chair: Item = { kind: "chair", at: itemPoint(desk, 0, 1.08), w: 0.46, d: 0.58, facing: OPPOSITE[desk.facing] };
        if (!within(itemRect(chair), R) || this.blocked.some((b) => overlaps(b, itemRect(chair)))) continue;
        this.add(desk);
        this.add(chair);
        break;
      }
    }
  }

  private windowLength(R: Rect, side: Facade) {
    const line = { S: R[1], N: R[3], W: R[0], E: R[2] }[side];
    return this.windows.filter((w) => w.side === side && near(w.at, line)).reduce((s, w) => s + w.to - w.from, 0);
  }

  private living(R: Rect, studio: boolean) {
    const longX = R[2] - R[0] >= R[3] - R[1];
    const [lo, hi] = longX ? [R[0], R[2]] : [R[1], R[3]];
    const across = longX ? R[3] - R[1] : R[2] - R[0];
    // A long room gets a dining end, the one nearer the room's door.
    let lounge: [number, number] = [lo, hi];
    let dining: Rect | null = null;
    if (hi - lo >= 5.0 && across >= 2.8) {
      const cut = lo + (studio ? Math.min(4, hi - lo - 3.05) : (hi - lo) * 0.56);
      const door = this.doors.find((d) => this.onEdge(d, R));
      const doorAt = door ? (door.from + door.to) / 2 : lo;
      const doorAlong = door && along(door.side) === longX ? doorAt : door ? door.at : lo;
      const loungeFirst = doorAlong > (lo + hi) / 2;
      lounge = loungeFirst ? [lo, cut] : [hi - (cut - lo), hi];
      const d0 = loungeFirst ? lounge[1] : lo, d1 = loungeFirst ? hi : lounge[0];
      dining = longX ? [d0, R[1], d1, R[3]] : [R[0], d0, R[2], d1];
    }
    const longSides: Facade[] = longX ? ["S", "N"] : ["W", "E"];
    longSides.sort((a, b) => this.longestRun(R, b, true, lounge) - this.longestRun(R, a, true, lounge));
    if (studio && dining) {
      // Galley at the hall end, on the solid wall opposite the balcony.
      const side = longSides[0];
      const range: [number, number] = longX ? [dining[0], dining[2]] : [dining[1], dining[3]];
      const group = this.against(R, side, "kitchen", Math.min(3.35, range[1] - range[0] - 0.15),
        0.62, { tall: true, range, clear: 0.95 });
      if (group) {
        // The tall fridge belongs at the hall end so the worktop and
        // seating share a clear sightline in both mirrored layouts.
        const positiveEnd = itemPoint(group, 1, 0)[longX ? 0 : 1];
        const towardsHall = (positiveEnd > group.at[longX ? 0 : 1]) === (lounge[0] === lo);
        this.kitchenRun(group, towardsHall ? 1 : -1);
      }
    }
    for (const side of longSides) {
      const sofaW = Math.min(studio ? 2.1 : 2.4, Math.max(1.8, lounge[1] - lounge[0] - 0.8));
      const sofaRange: [number, number] = studio
        ? (lounge[0] === lo ? [lo, lounge[1] - 0.25] : [lounge[0] + 0.25, hi]) : lounge;
      const sofa = this.against(R, side, "sofa", sofaW, 0.92, { range: sofaRange,
        align: studio ? [lounge[0] === lo ? "end" : "start"] : ["centre"] });
      if (!sofa) continue;
      this.add({ ...sofa, kind: "rug", at: itemPoint(sofa, 0, 0.6), w: sofaW + 0.4, d: 1.75 });
      this.add(sofa, 0.35);
      if (across >= 3.0) {
        const table: Item = { ...sofa, kind: "coffee_table", at: itemPoint(sofa, 0, 1.3), w: 1.0, d: 0.55 };
        if (this.fits(table, R, 0)) this.add(table);
        const c = along(side) ? sofa.at[0] : sofa.at[1];
        const tv = this.against(R, OPPOSITE[side], "tv_unit", studio ? 1.35 : 1.8, studio ? 0.32 : 0.45,
          { tall: true, range: studio ? lounge : [c - 1.5, c + 1.5] });
        if (tv) this.add(tv);
      }
      if (studio || across < 4) break; // leave the balcony approach free
      // An armchair at the sofa's freer end, turned towards the table.
      for (const u of [1, -1]) {
        const centre = itemPoint(sofa, u * (sofaW / 2 + 0.6), 1.3);
        const facing = this.facingTowards(centre, itemPoint(sofa, 0, 1.3));
        const chair = this.free(R, "armchair", 0.85, 0.85, facing, centre, 0.05);
        if (chair && Math.hypot(chair.at[0] - centre[0], chair.at[1] - centre[1]) < 0.9) { this.add(chair); break; }
      }
      break;
    }
    if (dining && studio) {
      // Two seats along the wall, leaving the work aisle free.
      const side = longSides[1];
      const range: [number, number] = longX ? [dining[0], dining[2]] : [dining[1], dining[3]];
      const set = this.against(R, side, "dining", 1.8, 0.84, { range });
      if (set) {
        const facing = longX ? "E" : "N";
        const centre = itemPoint(set, 0, 0.48);
        const table = this.free(R, "dining", 0.72, 1.8, facing, centre, 0.12);
        if (table) this.add(table);
      }
    } else if (dining) this.diningTable(dining, longX);
    if (studio || across < 4) return;
    for (const side of this.sidesBySolid(R)) {          // a plant in a free corner
      const pot = this.against(R, side, "plant", 0.5, 0.5, { align: ["start", "end"] });
      if (pot) { this.add(pot); break; }
    }
  }

  private diningTable(R: Rect, longX: boolean) {
    const centre: Point = [(R[0] + R[2]) / 2, (R[1] + R[3]) / 2];
    for (const [tw, td] of [[1.2, 0.75], [0.9, 0.65]]) {
      const item = this.free(R, "dining", tw, td + 1.1, longX ? "N" : "E", centre, 0.15);
      if (item) { this.add(item); return; }
    }
  }

  private onEdge(d: Span, R: Rect) {
    return sides(R).some((s) => s.side === d.side && near(s.at, d.at) && d.from > s.from - EPS && d.to < s.to + EPS);
  }

  private facingTowards(from: Point, to: Point): Facade {
    const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
    return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "E" : "W") : dy > 0 ? "N" : "S";
  }

  private kitchenRun(group: Item, end = 1) {
    this.add({ ...group, kind: "fridge", at: itemPoint(group, end * (group.w / 2 - 0.36), 0), w: 0.7, d: 0.66 }, 0.85);
    this.add({ ...group, at: itemPoint(group, -end * 0.36, 0), w: group.w - 0.72 }, 0.9);
  }

  private kitchen(R: Rect) {
    for (const side of this.sidesBySolid(R)) {
      const run = this.longestRun(R, side, true);
      if (run < 1.9) continue;
      // Shorten the run at a glazed corner before trying another wall.
      let group: Item | null = null;
      for (let total = Math.min(run, 4.2); !group && total >= 2.5; total -= 0.1) {
        group = this.against(R, side, "kitchen", total, 0.66, { tall: true, align: ["start", "end"], clear: 0.86 });
      }
      if (!group) continue;
      this.kitchenRun({ ...group, d: 0.62 });
      break;
    }
    const longX = R[2] - R[0] >= R[3] - R[1];
    const centre: Point = [(R[0] + R[2]) / 2, (R[1] + R[3]) / 2];
    const table = this.free(R, "dining", 1.2, 1.9, longX ? "N" : "E", centre, 0.15)
      ?? this.free(R, "dining", 1.2, 1.9, longX ? "E" : "N", centre, 0.15)
      ?? this.free(R, "dining", 0.72, 1.8, longX ? "E" : "N", centre, 0.25);
    if (table) this.add(table);
  }

  private bathroom(R: Rect, main: boolean) {
    const [W, H] = [R[2] - R[0], R[3] - R[1]];
    const compact = Math.min(W, H) < 1.5;
    let wet: Item | null = null;
    if (compact) {
      // Across the far end of a narrow bathroom, so the shower opens
      // down the aisle instead of facing a wall a few centimetres away.
      const ends: Facade[] = W < H ? ["S", "N"] : ["W", "E"];
      for (const side of ends) {
        wet = this.against(R, side, "shower", Math.min(W, H), 0.82);
        if (wet) break;
      }
    }
    if (main && Math.min(W, H) > 1.9) {
      for (const side of this.sidesBySolid(R)) {
        if ((along(side) ? H : W) < 0.75 + 0.55) continue;
        wet = this.against(R, side, "bath", 1.7, 0.75, { align: ["end", "start"] });
        if (wet) break;
      }
    }
    if (!wet) {
      const entry = this.doors.find((d) => this.onEdge(d, R));
      for (const side of this.sidesBySolid(R)) {
        const nearStart = entry && along(side) === along(entry.side) &&
          entry.from + entry.to < (along(side) ? R[0] + R[2] : R[1] + R[3]);
        wet = this.against(R, side, "shower", 0.9, 0.9, { align: nearStart ? ["end", "start"] : ["start", "end"] });
        if (wet) break;
      }
    }
    if (wet) this.add(wet);
    for (const [kind, w, d, clear] of [["toilet", 0.48, compact ? 0.56 : 0.66, compact ? 0.56 : 0.4], ["basin", compact ? 0.45 : 0.6, compact ? 0.38 : 0.46, 0.5], ["washer", 0.6, 0.6, 0.5]] as const) {
      if (kind === "washer" && (!main || area(R) < 5)) continue;
      for (const side of this.sidesBySolid(R)) {
        // In a galley bathroom keep the basin beyond the open leaf and
        // group it with the WC along the plumbing wall.
        let range: [number, number] | undefined;
        if (compact && wet && along(side) !== along(wet.facing)) {
          const axis = along(side) ? 0 : 1;
          const low = wet.at[axis] < (R[axis] + R[axis + 2]) / 2;
          const offset = kind === "toilet" ? 1.36 : 1.94;
          const centre = low ? R[axis] + offset : R[axis + 2] - offset;
          range = [centre - w / 2, centre + w / 2];
        }
        const item = this.against(R, side, kind, w, d, { align: ["centre", "start", "end"], clear, range });
        if (item) { this.add(item, clear); break; }
      }
    }
  }

  private hall(R: Rect) {
    const [W, H] = [R[2] - R[0], R[3] - R[1]];
    for (const side of this.sidesBySolid(R)) {
      const across = along(side) ? H : W;
      // Keep the turn past the open front door clear. A low console also
      // preserves the sightline between the two room doors facing the entry.
      const entry = this.doors[0];
      const opposite = entry && this.onEdge(entry, R) && entry.side === OPPOSITE[side];
      const clearance = across - (opposite ? entry.to - entry.from + 0.1 : 0);
      const d = clearance >= 1.6 ? 0.6 : clearance >= 1.25 ? 0.35 : 0;
      const run = this.longestRun(R, side, true);
      if (!d || run < 0.9) continue;
      const item = this.against(R, side, "hall_storage", Math.min(d > 0.5 ? 2.0 : 1.2, run), d,
        { tall: true, align: opposite ? ["centre"] : ["start", "end"], clear: 0.7 });
      if (item) { this.add(item, 0.7); break; }
    }
  }

  private balcony(R: Rect) {
    const longX = R[2] - R[0] >= R[3] - R[1];
    const across = longX ? R[3] - R[1] : R[2] - R[0];
    const centre: Point = [(R[0] + R[2]) / 2, (R[1] + R[3]) / 2];
    if (across >= 1.2) {
      const set = this.free(R, "bistro", 1.38, 0.66, longX ? "N" : "E", centre, 0.08);
      if (set) this.add(set);
    }
    // Put greenery at the far corners, away from the glazed doorway.
    const edges: Facade[] = longX ? ["N", "S"] : ["E", "W"];
    edges.sort((a, b) => this.windowLength(R, a) - this.windowLength(R, b));
    for (const side of edges) {
      const pots = (["start", "end"] as Align[]).map((a) => this.against(R, side, "plant", 0.42, 0.42, { align: [a], tall: true }));
      for (const pot of pots) if (pot && !this.blocked.some((b) => overlaps(b, itemRect(pot)))) this.add(pot);
      if (pots.some(Boolean)) break;
    }
  }
}
