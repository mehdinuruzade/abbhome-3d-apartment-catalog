import { useLayoutEffect, useMemo, useRef } from "react";
import { Color, IcosahedronGeometry, InstancedMesh, Matrix4, Quaternion, Vector3 } from "three";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Dressing } from "../catalog/types";
import { random } from "./Dressing";
import { distanceToSegment, insidePolygon, type Pt } from "./geometry";

// Road markings and roadside planting: dashed centre lines, zebra crossings
// where streets meet near the building, and bushes along the neighbouring
// blocks. Building coordinates (z up), inside the group rotated by
// BUILDING_ROTATION. Streets are at z 0.03.

const CENTRE = { x: 17.3, y: 13.5 };
const SITE = [-12, -15, 50, 41];                  // the project's own landscaping: no bushes here
const BUSHES = ["#4c6a3a", "#57773f", "#41603a", "#61803f", "#4a5f33"];

interface Mark { x: number; y: number; angle: number; length: number; width: number }

const near = (pts: Pt[], r: number) => pts.some(([x, y]) => Math.hypot(x - CENTRE.x, y - CENTRE.y) < r);

/** Position and direction a distance `s` along a polyline, from its start or its end. */
function pointAlong(pts: Pt[], s: number, fromEnd: boolean): [number, number, number, number] | null {
  const path = fromEnd ? [...pts].reverse() : pts;
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1], [bx, by] = path[i];
    const seg = Math.hypot(bx - ax, by - ay);
    if (s <= seg) return [ax + ((bx - ax) * s) / seg, ay + ((by - ay) * s) / seg, (bx - ax) / seg, (by - ay) / seg];
    s -= seg;
  }
  return null;
}

/** Centre-line dashes along every street near the building, kept off the
 *  junctions (where a street ends against another), and zebra crossings a
 *  little way into each street at the junctions close to the building. */
function markings(roads: NonNullable<Dressing["roads"]>) {
  const junction = ([x, y]: Pt, self: number) => roads.some(([, q], j) =>
    j !== self && q.slice(1).some((b, k) => distanceToSegment(x, y, q[k], b) < 2.5));
  const dashes: Mark[] = [], zebras: Mark[] = [];
  roads.forEach(([width, pts], index) => {
    if (width < 6 || !near(pts, 260)) return;
    const startJ = junction(pts[0], index), endJ = junction(pts[pts.length - 1], index);
    let total = 0;
    const lengths = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]));
    const length = lengths.reduce((a, b) => a + b, 0);
    const keep = (s: number) => (!startJ || s > width / 2 + 7) && (!endJ || s < length - width / 2 - 7);
    lengths.forEach((seg, i) => {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
      const angle = Math.atan2(by - ay, bx - ax);
      for (let s = 1.5; s + 3 < seg; s += 9) {
        if (!keep(total + s + 1.5)) continue;
        const t = (s + 1.5) / seg;
        dashes.push({ x: ax + (bx - ax) * t, y: ay + (by - ay) * t, angle, length: 3, width: 0.13 });
      }
      total += seg;
    });
    // Zebras: 0.5 m stripes along the street, every metre across it.
    for (const [fromEnd, isJ] of [[false, startJ], [true, endJ]] as const) {
      const [ex, ey] = fromEnd ? pts[pts.length - 1] : pts[0];
      if (!isJ || Math.hypot(ex - CENTRE.x, ey - CENTRE.y) > 180 || length < width + 12) continue;
      const at = pointAlong(pts, width / 2 + 4, fromEnd);
      if (!at) continue;
      const [cx, cy, ux, uy] = at, angle = Math.atan2(uy, ux);
      for (let o = -width / 2 + 0.9; o <= width / 2 - 0.9; o += 1) {
        zebras.push({ x: cx - uy * o, y: cy + ux * o, angle, length: 3, width: 0.5 });
      }
    }
  });
  return { dashes, zebras };
}

/** Manhole covers every 30 m or so along the streets near the building, a
 *  little off the centre line, and drain grates at the kerb every 20 m,
 *  alternating sides. */
function ironwork(roads: NonNullable<Dressing["roads"]>) {
  const covers: Mark[] = [], drains: Mark[] = [];
  const r = random(91);
  roads.forEach(([width, pts]) => {
    if (width < 5 || !near(pts, 220)) return;
    let side = 1;
    pts.slice(1).forEach(([bx, by], i) => {
      const [ax, ay] = pts[i];
      const seg = Math.hypot(bx - ax, by - ay);
      const ux = (bx - ax) / seg, uy = (by - ay) / seg, angle = Math.atan2(uy, ux);
      for (let s = 8 + r() * 10; s < seg - 4; s += 26 + r() * 12) {
        const o = (r() - 0.5) * 2.4;
        covers.push({ x: ax + ux * s - uy * o, y: ay + uy * s + ux * o, angle, length: 0.72, width: 0.72 });
      }
      for (let s = 5; s < seg - 3; s += 20) {
        const o = side * (width / 2 - 0.35);
        drains.push({ x: ax + ux * s - uy * o, y: ay + uy * s + ux * o, angle, length: 0.55, width: 0.32 });
        side = -side;
      }
    });
  });
  return { covers, drains };
}

/** Low bushes along the walls of the neighbouring blocks, clear of streets,
 *  trees and the project's own plot. */
function bushes(dressing: Dressing) {
  const r = random(64);
  const roads = dressing.roads ?? [], blocks = dressing.blocks ?? [];
  const out: { x: number; y: number; size: number; colour: string }[] = [];
  const clear = (x: number, y: number) =>
    !(x > SITE[0] && x < SITE[2] && y > SITE[1] && y < SITE[3]) &&
    roads.every(([w, pts]) => pts.slice(1).every((p, i) => distanceToSegment(x, y, pts[i], p) > w / 2 + 3.2)) &&
    blocks.every(([, , outline]) => !insidePolygon(x, y, outline)) &&
    dressing.trees.every(([tx, ty]) => Math.hypot(tx - x, ty - y) > 1.4);
  for (const [, , outline] of blocks) {
    if (!near(outline, 230)) continue;
    outline.forEach(([ax, ay], i) => {
      const [bx, by] = outline[(i + 1) % outline.length];
      const len = Math.hypot(bx - ax, by - ay);
      const nx = (by - ay) / len, ny = -(bx - ax) / len;      // outward, for a counter-clockwise outline
      for (let s = 1.2; s < len - 1.2; s += 2.4) {
        if (r() > 0.32) continue;
        const off = 0.9 + r() * 0.5;
        const x = ax + ((bx - ax) * s) / len + nx * off, y = ay + ((by - ay) * s) / len + ny * off;
        if (clear(x, y)) out.push({ x, y, size: 0.7 + r() * 0.6, colour: BUSHES[Math.floor(r() * BUSHES.length)] });
      }
    });
  }
  return out;
}

function Marks({ marks, color, round = false }: { marks: Mark[]; color: string; round?: boolean }) {
  const ref = useRef<InstancedMesh>(null!);
  useLayoutEffect(() => {
    const m = new Matrix4(), q = new Quaternion(), z = new Vector3(0, 0, 1);
    marks.forEach(({ x, y, angle, length, width }, i) => {
      m.compose(new Vector3(x, y, 0.036), q.setFromAxisAngle(z, angle), new Vector3(length, width, 1));
      ref.current.setMatrixAt(i, m);
    });
    ref.current.instanceMatrix.needsUpdate = true;
    ref.current.computeBoundingSphere();
  }, [marks]);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, marks.length]} receiveShadow frustumCulled={false}>
      {round ? <circleGeometry args={[0.5, 20]} /> : <planeGeometry />}
      <meshStandardMaterial color={color} roughness={round ? 0.5 : 0.75} metalness={round ? 0.4 : 0}
        polygonOffset polygonOffsetFactor={-2} />
    </instancedMesh>
  );
}

export function Streetscape({ dressing, castShadows }: { dressing: Dressing; castShadows: boolean }) {
  const { dashes, zebras } = useMemo(() => markings(dressing.roads ?? []), [dressing]);
  const shrubs = useMemo(() => bushes(dressing), [dressing]);
  const { covers, drains } = useMemo(() => ironwork(dressing.roads ?? []), [dressing]);
  const geometry = useMemo(() => {
    const g = mergeVertices(new IcosahedronGeometry(0.5, 1));
    const p = g.attributes.position, r = random(8);
    for (let i = 0; i < p.count; i++) {
      const k = 0.82 + r() * 0.36;
      p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, Math.max(-0.1, p.getZ(i) * k * 0.75));
    }
    return g.translate(0, 0, 0.32).toNonIndexed();
  }, []);
  const ref = useRef<InstancedMesh>(null!);
  useLayoutEffect(() => {
    const m = new Matrix4(), c = new Color();
    shrubs.forEach(({ x, y, size, colour }, i) => {
      m.makeScale(size, size, size).setPosition(x, y, 0);
      ref.current.setMatrixAt(i, m);
      ref.current.setColorAt(i, c.set(colour));
    });
    ref.current.instanceMatrix.needsUpdate = true;
    if (ref.current.instanceColor) ref.current.instanceColor.needsUpdate = true;
    ref.current.computeBoundingSphere();
  }, [shrubs]);
  return (
    <>
      {dashes.length > 0 && <Marks marks={dashes} color="#e8e6de" />}
      {zebras.length > 0 && <Marks marks={zebras} color="#eeece4" />}
      {covers.length > 0 && <Marks marks={covers} color="#3d3e40" round />}
      {drains.length > 0 && <Marks marks={drains} color="#2a2b2d" />}
      {shrubs.length > 0 && (
        <instancedMesh ref={ref} args={[geometry, undefined, shrubs.length]} castShadow={castShadows} receiveShadow frustumCulled={false}>
          <meshStandardMaterial roughness={0.95} flatShading />
        </instancedMesh>
      )}
    </>
  );
}
