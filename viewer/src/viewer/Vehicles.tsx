import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import {
  AdditiveBlending, BoxGeometry, BufferGeometry, CylinderGeometry, ExtrudeGeometry, Frustum, InstancedMesh, Matrix4,
  MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, PlaneGeometry, Shape, Vector3, Color,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Dressing } from "../catalog/types";
import { random } from "./Dressing";
import { lightPool } from "./textures";

// Parked cars from site.json and traffic on the streets around the building.
// Four body types built from side profiles (wheel arches, glass, pillars,
// mirrors, plates, rims, lights). Moving cars turn at junctions; on the narrow
// streets they run one way down the middle, clear of the parked cars, and on
// the wide ones in two lanes. A car that reaches a dead end waits there until
// it is out of view, then starts again elsewhere. Building coordinates (z up),
// inside the group rotated by BUILDING_ROTATION.

export const CAR_PAINT = ["#ebebe8", "#b2b6ba", "#1e2023", "#50545a", "#96201e", "#284682", "#c8baa0"];
const STILL = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const CENTRE = { x: 17.3, y: 13.5 };

type Box = [number, number, number, number, number, number];

interface CarType {
  length: number;
  wheel: number;                // tyre radius
  axles: [number, number];      // front and rear axle x
  track: number;                // wheel centre y
  paint: BufferGeometry;
  glass: BufferGeometry;
  heads: Box[];
  tails: Box[];
  trim: Box[];                  // bumpers, grille, mirrors (dark)
  plates: Box[];
}

/** A side profile (x forward, z up) extruded across the car, centred on y = 0. */
function extrude(shape: Shape, width: number, bevel: number): BufferGeometry {
  const g = new ExtrudeGeometry(shape, {
    depth: width - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 10,
  });
  return g.rotateX(Math.PI / 2).translate(0, width / 2 - bevel, 0);
}

function profile(points: [number, number][]): Shape {
  const s = new Shape();
  points.forEach(([x, z], i) => (i ? s.lineTo(x, z) : s.moveTo(x, z)));
  return s;
}

/** The painted body: the bottom edge with an arch over each wheel, then the
 *  outline from the front bumper over the bonnet to the tail. */
function body(length: number, sill: number, axles: [number, number], wheel: number, outline: [number, number][]): Shape {
  const s = new Shape();
  const arch = wheel + 0.09;
  s.moveTo(-length / 2 + 0.06, sill);
  for (const x of [axles[1], axles[0]]) {
    s.lineTo(x - arch, sill);
    s.lineTo(x - arch, wheel);
    s.absarc(x, wheel, arch, Math.PI, 0, true);
    s.lineTo(x + arch, sill);
  }
  s.lineTo(length / 2 - 0.06, sill);
  for (const [x, z] of outline) s.lineTo(x, z);
  return s;
}

function carType(spec: {
  length: number; width: number; wheel: number; axles: [number, number]; sill: number;
  outline: [number, number][]; cabin: [number, number][]; roof: [number, number][]; pillars: number[];
  lamp: number;                 // height of the head and tail lights
}): CarType {
  const { length: L, width: W, wheel, axles, sill, lamp } = spec;
  const roofTop = Math.max(...spec.roof.map(([, z]) => z));
  const cabinBase = Math.min(...spec.cabin.map(([, z]) => z));
  const pillars = spec.pillars.map((x) => new BoxGeometry(0.1, W - 0.1, roofTop - cabinBase - 0.04).translate(x, 0, (roofTop + cabinBase) / 2));
  return {
    length: L, wheel, axles, track: W / 2 - 0.14,
    paint: mergeGeometries([
      extrude(body(L, sill, axles, wheel, spec.outline), W, 0.05),
      extrude(profile(spec.roof), W - 0.12, 0.03),
      ...pillars,
    ].map((g) => (g.index ? g.toNonIndexed() : g)))!,
    glass: extrude(profile(spec.cabin), W - 0.14, 0.03),
    heads: [-1, 1].map((s): Box => [L / 2 - 0.1, s * W * 0.34 - 0.17, lamp - 0.06, L / 2 + 0.01, s * W * 0.34 + 0.17, lamp + 0.06]),
    tails: [-1, 1].map((s): Box => [-L / 2 - 0.01, s * W * 0.36 - 0.16, lamp - 0.05, -L / 2 + 0.08, s * W * 0.36 + 0.16, lamp + 0.07]),
    trim: [
      [L / 2 - 0.08, -W * 0.38, sill + 0.02, L / 2 + 0.03, W * 0.38, sill + 0.17],        // front bumper and grille
      [-L / 2 - 0.03, -W * 0.4, sill + 0.02, -L / 2 + 0.08, W * 0.4, sill + 0.14],        // rear bumper
      ...[-1, 1].map((s): Box => {                                                       // mirrors
        const x = spec.cabin[0][0] - 0.12;
        return [x - 0.08, s > 0 ? W / 2 - 0.02 : -W / 2 - 0.12, cabinBase + 0.02, x + 0.08, s > 0 ? W / 2 + 0.12 : -W / 2 + 0.02, cabinBase + 0.13];
      }),
    ],
    plates: [
      [L / 2 + 0.02, -0.26, sill + 0.17, L / 2 + 0.04, 0.26, sill + 0.29],
      [-L / 2 - 0.04, -0.26, sill + 0.22, -L / 2 - 0.02, 0.26, sill + 0.34],
    ],
  };
}

const TYPES: CarType[] = [
  carType({   // saloon
    length: 4.5, width: 1.8, wheel: 0.32, axles: [1.38, -1.36], sill: 0.27, lamp: 0.72, pillars: [-0.38],
    outline: [[2.28, 0.55], [2.16, 0.78], [0.98, 0.92], [-1.55, 0.95], [-2.2, 0.88], [-2.28, 0.56]],
    cabin: [[0.98, 0.9], [0.28, 1.36], [-0.98, 1.39], [-1.6, 0.93]],
    roof: [[0.3, 1.33], [-1.0, 1.36], [-0.98, 1.43], [0.22, 1.41]],
  }),
  carType({   // hatchback
    length: 4.05, width: 1.76, wheel: 0.31, axles: [1.26, -1.24], sill: 0.27, lamp: 0.74, pillars: [-0.55],
    outline: [[2.05, 0.55], [1.95, 0.76], [0.85, 0.9], [-1.88, 0.96], [-2.03, 0.62]],
    cabin: [[0.85, 0.88], [0.15, 1.4], [-1.7, 1.43], [-1.92, 0.94]],
    roof: [[0.18, 1.37], [-1.72, 1.4], [-1.7, 1.47], [0.1, 1.45]],
  }),
  carType({   // SUV
    length: 4.65, width: 1.9, wheel: 0.37, axles: [1.45, -1.42], sill: 0.36, lamp: 0.92, pillars: [-0.55],
    outline: [[2.35, 0.7], [2.22, 0.98], [1.05, 1.1], [-2.24, 1.13], [-2.34, 0.74]],
    cabin: [[1.03, 1.07], [0.38, 1.66], [-2.05, 1.69], [-2.22, 1.11]],
    roof: [[0.4, 1.63], [-2.06, 1.66], [-2.04, 1.74], [0.32, 1.72]],
  }),
  carType({   // minibus
    length: 5.3, width: 1.98, wheel: 0.36, axles: [1.75, -1.72], sill: 0.36, lamp: 0.86, pillars: [0.85, -0.8],
    outline: [[2.68, 0.72], [2.45, 1.06], [-2.65, 1.09]],
    cabin: [[2.42, 1.04], [1.95, 1.62], [-2.6, 1.64], [-2.62, 1.07]],
    roof: [[1.95, 1.6], [1.7, 2.12], [-2.63, 2.15], [-2.63, 1.62]],
  }),
];

/** One vehicle: body type and paint; moving ones also carry their route state. */
interface Vehicle { type: number; paint: string; x: number; y: number; heading: number }
interface Driver { car: number; way: number; dir: 1 | -1; s: number; speed: number; waiting: boolean }
interface Way { width: number; pts: [number, number][]; cum: number[]; length: number; oneWay: 0 | 1 | -1; lane: number }

function streets(roads: NonNullable<Dressing["roads"]>, r: () => number): { ways: Way[]; links: { way: number; end: 0 | 1 }[][][] } {
  const ways: Way[] = roads.filter(([width]) => width >= 6).map(([width, pts]) => {
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const wide = width >= 9;
    // Wide streets: two lanes clear of the parked cars. Narrow: one way down the middle.
    return { width, pts, cum, length: cum[cum.length - 1], oneWay: wide ? 0 : r() < 0.5 ? 1 : -1,
      lane: wide ? width / 2 - 3.0 : Math.min(0.5, Math.max(0, width / 2 - 3.0)) };
  });
  const links = ways.map((w, i) => ([0, 1] as const).map((end) => {
    const [px, py] = end ? w.pts[w.pts.length - 1] : w.pts[0];
    const out: { way: number; end: 0 | 1 }[] = [];
    ways.forEach((o, j) => {
      if (j === i) return;
      for (const e of [0, 1] as const) {
        const [qx, qy] = e ? o.pts[o.pts.length - 1] : o.pts[0];
        if (Math.hypot(px - qx, py - qy) < 2.5) out.push({ way: j, end: e });
      }
    });
    return out;
  }));
  return { ways, links };
}

/** Where a driver is: position, and the direction of travel. */
function locate(w: Way, s: number, dir: 1 | -1): [number, number, number] {
  let i = 1;
  while (i < w.cum.length - 1 && w.cum[i] < s) i++;
  const [ax, ay] = w.pts[i - 1], [bx, by] = w.pts[i];
  const seg = w.cum[i] - w.cum[i - 1] || 1;
  const t = Math.min(1, Math.max(0, (s - w.cum[i - 1]) / seg));
  const dx = ((bx - ax) / seg) * dir, dy = ((by - ay) / seg) * dir;
  return [ax + (bx - ax) * t + dy * w.lane, ay + (by - ay) * t - dx * w.lane, Math.atan2(dy, dx)];
}

const PARTS = ["tyre", "rim", "trim", "plate", "headOff", "tailOff", "headOn", "tailOn", "pool"] as const;
type PartName = (typeof PARTS)[number];

export function Vehicles({ dressing, night }: { dressing: Dressing; night: boolean }) {
  const { vehicles, drivers, ways, links, spawns, moving } = useMemo(() => {
    const r = random(57);
    const pickType = () => { const v = r(); return v < 0.45 ? 0 : v < 0.7 ? 1 : v < 0.9 ? 2 : 3; };
    const vehicles: Vehicle[] = dressing.cars.map(([x, y, heading, paint]) => {
      const type = pickType();
      return { type, paint: type === 3 && r() < 0.7 ? CAR_PAINT[0] : CAR_PAINT[paint % CAR_PAINT.length], x, y, heading: (heading * Math.PI) / 180 };
    });
    const { ways, links } = streets(dressing.roads ?? [], r);
    const near = (w: Way) => w.length > 25 && w.pts.some(([x, y]) => Math.hypot(x - CENTRE.x, y - CENTRE.y) < 220);
    const spawns = ways.map((w, i) => (near(w) ? i : -1)).filter((i) => i >= 0);
    const total = spawns.reduce((a, i) => a + ways[i].length, 0);
    const drivers: Driver[] = [];
    for (let k = 0; k < Math.min(24, Math.round(total / 90)); k++) {
      const way = spawns[Math.floor(r() * spawns.length)];
      const w = ways[way];
      const dir: 1 | -1 = w.oneWay || (r() < 0.5 ? 1 : -1);
      const type = pickType();
      drivers.push({ car: vehicles.length, way, dir, s: r() * w.length, speed: 6.5 + r() * 4, waiting: false });
      vehicles.push({ type, paint: type === 3 && r() < 0.7 ? CAR_PAINT[0] : CAR_PAINT[Math.floor(r() * CAR_PAINT.length)], x: 0, y: 0, heading: 0 });
    }
    return { vehicles, drivers, ways, links, spawns, moving: new Set(drivers.map((d) => d.car)) };
  }, [dressing]);

  const parts = useMemo(() => ({
    tyre: new CylinderGeometry(0.33, 0.33, 0.22, 16),
    rim: new CylinderGeometry(0.2, 0.2, 0.235, 12),
    box: new BoxGeometry(1, 1, 1),
    pool: new PlaneGeometry(1, 1),
    paint: new MeshPhysicalMaterial({ roughness: 0.32, metalness: 0.45, clearcoat: 1, clearcoatRoughness: 0.08 }),
    glass: new MeshStandardMaterial({ color: "#151b22", roughness: 0.05, metalness: 0.9, envMapIntensity: 1.3 }),
    materials: {
      tyre: new MeshStandardMaterial({ color: "#1b1b1d", roughness: 0.92 }),
      rim: new MeshStandardMaterial({ color: "#b9bdc2", roughness: 0.3, metalness: 0.8 }),
      trim: new MeshStandardMaterial({ color: "#1f2125", roughness: 0.6 }),
      plate: new MeshStandardMaterial({ color: "#eeeeea", roughness: 0.5 }),
      headOff: new MeshStandardMaterial({ color: "#dfe3e6", roughness: 0.15, metalness: 0.3 }),
      tailOff: new MeshStandardMaterial({ color: "#6d1414", roughness: 0.3 }),
      headOn: new MeshStandardMaterial({ color: "#f2f0e8", emissive: "#fff1d0", emissiveIntensity: 0.3 }),
      tailOn: new MeshStandardMaterial({ color: "#7a1010", emissive: "#ff2a1a", emissiveIntensity: 0.4 }),
      pool: new MeshBasicMaterial({
        map: lightPool(), color: "#fff0cf", transparent: true, opacity: 0.38, blending: AdditiveBlending,
        depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -3,
      }),
    } as Record<PartName, MeshStandardMaterial | MeshBasicMaterial>,
  }), []);
  useEffect(() => {
    (parts.materials.headOn as MeshStandardMaterial).emissiveIntensity = night ? 4 : 0.3;
    (parts.materials.tailOn as MeshStandardMaterial).emissiveIntensity = night ? 2.5 : 0.4;
  }, [parts, night]);

  // Instance slots: per type for body and glass, per car (or per light) for the rest.
  const slots = useMemo(() => {
    const byType = TYPES.map(() => [] as number[]);
    vehicles.forEach((v, i) => byType[v.type].push(i));
    const index = vehicles.map((v, i) => byType[v.type].indexOf(i));
    const movingList = [...moving];
    const parkedList = vehicles.map((_, i) => i).filter((i) => !moving.has(i));
    return { byType, index, movingIndex: new Map(movingList.map((c, k) => [c, k])), parkedIndex: new Map(parkedList.map((c, k) => [c, k])),
      moving: movingList.length, parked: parkedList.length };
  }, [vehicles, moving]);

  const bodies = useRef<InstancedMesh[]>([]), glasses = useRef<InstancedMesh[]>([]);
  const meshes = useRef<Partial<Record<PartName, InstancedMesh>>>({});
  const tmp = useMemo(() => ({ car: new Matrix4(), part: new Matrix4(), v: new Vector3(), zero: new Matrix4().makeScale(0, 0, 0) }), []);

  const place = (i: number) => {
    const v = vehicles[i], t = TYPES[v.type];
    const { car, part } = tmp;
    car.makeRotationZ(v.heading).setPosition(v.x, v.y, 0);
    const k = slots.index[i];
    bodies.current[v.type]?.setMatrixAt(k, car);
    glasses.current[v.type]?.setMatrixAt(k, car);
    const scale = t.wheel / 0.33;
    t.axles.forEach((ax, a) => [-1, 1].forEach((side, b) => {
      part.makeScale(scale, 1, scale).setPosition(ax, side * t.track, t.wheel).premultiply(car);
      meshes.current.tyre?.setMatrixAt(i * 4 + a * 2 + b, part);
      meshes.current.rim?.setMatrixAt(i * 4 + a * 2 + b, part);
    }));
    const boxAt = (name: PartName, slot: number, [x0, y0, z0, x1, y1, z1]: Box) => {
      part.makeScale(x1 - x0, y1 - y0, z1 - z0).setPosition((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2).premultiply(car);
      meshes.current[name]?.setMatrixAt(slot, part);
    };
    t.trim.forEach((b, j) => boxAt("trim", i * 4 + j, b));
    t.plates.forEach((b, j) => boxAt("plate", i * 2 + j, b));
    const m = slots.movingIndex.get(i);
    const p = slots.parkedIndex.get(i);
    if (m !== undefined) {
      t.heads.forEach((b, j) => boxAt("headOn", m * 2 + j, b));
      t.tails.forEach((b, j) => boxAt("tailOn", m * 2 + j, b));
      // A pool of headlight on the road ahead.
      part.makeScale(5.5, 3.2, 1).setPosition(t.length / 2 + 3.2, 0, 0.05).premultiply(car);
      meshes.current.pool?.setMatrixAt(m, part);
    } else if (p !== undefined) {
      t.heads.forEach((b, j) => boxAt("headOff", p * 2 + j, b));
      t.tails.forEach((b, j) => boxAt("tailOff", p * 2 + j, b));
    }
  };
  const flush = () => {
    for (const mesh of [...bodies.current, ...glasses.current, ...Object.values(meshes.current)]) {
      if (mesh) mesh.instanceMatrix.needsUpdate = true;
    }
  };

  useLayoutEffect(() => {
    const c = new Color();
    for (const d of drivers) {
      const [x, y, h] = locate(ways[d.way], d.s, d.dir);
      Object.assign(vehicles[d.car], { x, y, heading: h });
    }
    vehicles.forEach((v, i) => {
      place(i);
      bodies.current[v.type]?.setColorAt(slots.index[i], c.set(v.paint));
    });
    for (const mesh of bodies.current) if (mesh?.instanceColor) mesh.instanceColor.needsUpdate = true;
    flush();
    for (const mesh of [...bodies.current, ...glasses.current, ...Object.values(meshes.current)]) mesh?.computeBoundingSphere();
  });

  const frustum = useMemo(() => new Frustum(), []);
  const view = useMemo(() => new Matrix4(), []);
  useFrame(({ camera }, delta) => {
    if (STILL || drivers.length === 0) return;
    const dt = Math.min(delta, 0.1);
    view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(view);
    const seen = (x: number, y: number) =>
      frustum.containsPoint(tmp.v.set(x, 0.8, -y)) && camera.position.distanceTo(tmp.v) < 260;
    const r = Math.random;
    for (const d of drivers) {
      const car = vehicles[d.car];
      if (d.waiting) {
        if (seen(car.x, car.y)) continue;
        // Out of sight: start again on a street near the building, also out of sight.
        for (let tries = 0; tries < 8; tries++) {
          const way = spawns[Math.floor(r() * spawns.length)], w = ways[way];
          const dir: 1 | -1 = w.oneWay || (r() < 0.5 ? 1 : -1), s = r() * w.length;
          const [x, y] = locate(w, s, dir);
          if (seen(x, y)) continue;
          Object.assign(d, { way, dir, s, waiting: false });
          break;
        }
        continue;
      }
      d.s += d.dir * d.speed * dt;
      const w = ways[d.way];
      const over = d.dir > 0 ? d.s - w.length : -d.s;
      if (over > 0) {
        const options = links[d.way][d.dir > 0 ? 1 : 0].filter(({ way, end }) => {
          const o = ways[way].oneWay;
          return o === 0 || o === (end === 0 ? 1 : -1);
        });
        if (options.length) {
          const next = options[Math.floor(r() * options.length)];
          d.way = next.way;
          d.dir = next.end === 0 ? 1 : -1;
          d.s = d.dir > 0 ? Math.min(over, ways[d.way].length) : Math.max(0, ways[d.way].length - over);
        } else if (w.oneWay === 0) {
          d.dir = d.dir > 0 ? -1 : 1;                 // turn round at the end of a two-way street
          d.s = d.dir > 0 ? over : w.length - over;
        } else {
          d.s = d.dir > 0 ? w.length : 0;              // wait at the dead end
          d.waiting = true;
        }
      }
      const [x, y, h] = locate(ways[d.way], d.s, d.dir);
      Object.assign(car, { x, y, heading: h });
      place(d.car);
    }
    flush();
  });

  const n = vehicles.length;
  const counts: Record<PartName, number> = {
    tyre: n * 4, rim: n * 4, trim: n * 4, plate: n * 2,
    headOff: slots.parked * 2, tailOff: slots.parked * 2, headOn: slots.moving * 2, tailOn: slots.moving * 2, pool: slots.moving,
  };
  const geometryOf = (name: PartName) => (name === "tyre" ? parts.tyre : name === "rim" ? parts.rim : name === "pool" ? parts.pool : parts.box);
  return (
    <>
      {TYPES.map((t, i) => slots.byType[i].length > 0 && (
        <group key={i}>
          <instancedMesh ref={(o) => { if (o) bodies.current[i] = o; }} args={[t.paint, parts.paint, slots.byType[i].length]}
            castShadow receiveShadow frustumCulled={false} />
          <instancedMesh ref={(o) => { if (o) glasses.current[i] = o; }} args={[t.glass, parts.glass, slots.byType[i].length]}
            castShadow frustumCulled={false} />
        </group>
      ))}
      {PARTS.map((name) => counts[name] > 0 && (
        <instancedMesh key={name} ref={(o) => { if (o) meshes.current[name] = o; }}
          args={[geometryOf(name), parts.materials[name], counts[name]]}
          castShadow={name === "tyre"} frustumCulled={false} visible={name !== "pool" || night}
          renderOrder={name === "pool" ? 1 : 0} />
      ))}
    </>
  );
}
