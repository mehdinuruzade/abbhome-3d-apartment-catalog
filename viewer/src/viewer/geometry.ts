import { BufferGeometry, Float32BufferAttribute, InstancedMesh, Matrix4 } from "three";

export type Box = readonly number[];   // x0, y0, z0, x1, y1, z1

const TOUCH = 0.08;            // boxes this close count as touching (cells are 2 cm apart)

/** A translucent-highlight mesh for groups of cells, one group per apartment:
 *  every box face except those a cell shares with another cell of its own group,
 *  so the highlight reads as one volume with no seams inside. Building coordinates. */
export function shellGeometry(groups: { box: Box }[][]): BufferGeometry {
  const positions: number[] = [];
  for (const group of groups) {
    for (const cell of group) {
      for (let axis = 0; axis < 3; axis++) {
        for (const side of [0, 1] as const) {
          if (!sharedFace(cell.box, group, axis, side)) pushFace(positions, cell.box, axis, side);
        }
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  return geometry;
}

function sharedFace(box: Box, group: { box: Box }[], axis: number, side: 0 | 1): boolean {
  const plane = box[axis + 3 * side];
  return group.some(({ box: other }) => {
    if (other === box || Math.abs(other[axis + 3 * (1 - side)] - plane) > TOUCH) return false;
    return [0, 1, 2].every((a) => a === axis || overlap(box, other, a) > 0.9 * (box[a + 3] - box[a]));
  });
}

const overlap = (a: Box, b: Box, axis: number) =>
  Math.min(a[axis + 3], b[axis + 3]) - Math.max(a[axis], b[axis]);

function pushFace(out: number[], box: Box, axis: number, side: 0 | 1) {
  // (u, v) span the face; (axis, u, v) is right-handed, so this corner order
  // winds counter-clockwise seen from outside the +axis face.
  const u = (axis + 1) % 3;
  const v = (axis + 2) % 3;
  const corners: [number, number][] = [
    [box[u], box[v]], [box[u + 3], box[v]], [box[u + 3], box[v + 3]], [box[u], box[v + 3]],
  ];
  if (side === 0) corners.reverse();
  const points = corners.map(([cu, cv]) => {
    const p = [0, 0, 0];
    p[axis] = box[axis + 3 * side];
    p[u] = cu;
    p[v] = cv;
    return p;
  });
  for (const i of [0, 1, 2, 0, 2, 3]) out.push(...points[i]);
}

export type Rect = readonly number[];   // x0, y0, x1, y1

/** Line segments around the outside of each group of rectangles on a floor
 *  plan (an apartment's cells, a room's pieces): every edge except the parts
 *  another rectangle of the same group covers from the other side, as point
 *  pairs at height `z`. Edges closer than `gap` count as shared. */
export function outlineRects(groups: Rect[][], z: number, gap = 0.01): [number, number, number][] {
  const near = (a: number, b: number) => Math.abs(a - b) < gap;
  const out: [number, number, number][] = [];
  for (const group of groups) {
    for (const r of group) {
      const [x0, y0, x1, y1] = r;
      // [fixed coordinate, span start, span end, horizontal, the span a neighbour covers]
      const sides: [number, number, number, boolean, (o: Rect) => [number, number] | null][] = [
        [y0, x0, x1, true, (o) => (near(o[3], y0) ? [o[0], o[2]] : null)],    // south
        [y1, x0, x1, true, (o) => (near(o[1], y1) ? [o[0], o[2]] : null)],    // north
        [x0, y0, y1, false, (o) => (near(o[2], x0) ? [o[1], o[3]] : null)],   // west
        [x1, y0, y1, false, (o) => (near(o[0], x1) ? [o[1], o[3]] : null)],   // east
      ];
      for (const [at, from, to, horizontal, covers] of sides) {
        const covered = group.flatMap((o) => (o === r ? [] : [covers(o)])).filter((s) => s !== null);
        for (const [a, b] of subtract(from, to, covered)) {
          out.push(horizontal ? [a, at, z] : [at, a, z], horizontal ? [b, at, z] : [at, b, z]);
        }
      }
    }
  }
  return out;
}

/** The parts of [from, to] not covered by any of `spans`. */
export function subtract(from: number, to: number, spans: [number, number][]): [number, number][] {
  let pieces: [number, number][] = [[from, to]];
  for (const [a, b] of spans) {
    pieces = pieces.flatMap(([p, q]): [number, number][] => {
      if (b <= p + 1e-3 || a >= q - 1e-3) return [[p, q]];
      return [...(a > p + 1e-3 ? [[p, a] as [number, number]] : []), ...(b < q - 1e-3 ? [[b, q] as [number, number]] : [])];
    });
  }
  return pieces;
}

/** The edges of a group of boxes standing on one floor (an apartment's cells,
 *  a tower's floor) as one outlined volume: the footprint's outline at the
 *  bottom and the top, and an upright at each corner, as point pairs. The 2 cm
 *  gaps between cells are bridged. */
export function prismEdges(boxes: Box[]): [number, number, number][] {
  if (boxes.length === 0) return [];
  const z0 = Math.min(...boxes.map((b) => b[2])), z1 = Math.max(...boxes.map((b) => b[5]));
  const rects = boxes.map((b) => [b[0], b[1], b[3], b[4]]);
  const bottom = outlineRects([rects], z0, TOUCH);
  const top = bottom.map(([x, y]) => [x, y, z1] as [number, number, number]);
  // Corners: points where a segment along x meets one along y.
  const ends: { x: number; y: number; alongX: boolean }[] = [];
  for (let i = 0; i < bottom.length; i += 2) {
    const [a, b] = [bottom[i], bottom[i + 1]];
    const alongX = Math.abs(a[1] - b[1]) < 1e-6;
    ends.push({ x: a[0], y: a[1], alongX }, { x: b[0], y: b[1], alongX });
  }
  const uprights: [number, number, number][] = [];
  const done: { x: number; y: number }[] = [];
  const close = (p: { x: number; y: number }, q: { x: number; y: number }) => Math.hypot(p.x - q.x, p.y - q.y) < TOUCH;
  for (const e of ends) {
    if (!e.alongX || done.some((d) => close(d, e))) continue;
    if (!ends.some((o) => !o.alongX && close(o, e))) continue;
    done.push(e);
    uprights.push([e.x, e.y, z0], [e.x, e.y, z1]);
  }
  return [...bottom, ...top, ...uprights];
}

/** Positions one unit-box instance per entry of `boxes`. */
export function placeBoxes(mesh: InstancedMesh, boxes: Box[]) {
  const m = new Matrix4();
  boxes.forEach(([x0, y0, z0, x1, y1, z1], i) => {
    m.makeScale(x1 - x0, y1 - y0, z1 - z0).setPosition((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    mesh.setMatrixAt(i, m);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
}

export type Pt = [number, number];

/** Whether (x, y) lies inside a polygon (even-odd rule). */
export function insidePolygon(x: number, y: number, pts: Pt[]) {
  let hit = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/** Distance from (x, y) to the segment a-b. */
export function distanceToSegment(x: number, y: number, [ax, ay]: Pt, [bx, by]: Pt) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
  return Math.hypot(x - ax - dx * t, y - ay - dy * t);
}
