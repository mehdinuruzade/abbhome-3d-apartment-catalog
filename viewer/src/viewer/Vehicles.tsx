import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { useGLTF } from "./gltf";
import { reflect } from "./reflections";
import {
  AdditiveBlending, BufferGeometry, Color, Float32BufferAttribute, Frustum, InstancedBufferAttribute, InstancedMesh,
  Matrix4, type Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, PlaneGeometry, Vector3,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Dressing } from "../catalog/types";
import { CARS_URL, DENSITY } from "./assets";
import { random } from "./Dressing";
import { NIGHT } from "./surfaces";
import { lightPool } from "./textures";

// Parked cars from site.json and traffic on the streets around the building.
// Four body types modelled in Blender (blender/export_cars.py, web/cars.glb):
// saloon, hatchback, SUV and van, with rounded bodies, glass, pillars, wheel
// arches, wheels with rims, lights, mirrors and plates. Each type is three
// instanced draws: clear-coated paint (its colour per car), glass that mirrors
// the sky, and the rest (tyres, rims, trim, lights, plates) coloured per vertex.
// Moving cars turn at junctions; on the narrow streets they run one way down
// the middle, clear of the parked cars, and on the wide ones in two lanes. A
// car that reaches a dead end waits there until it is out of view, then starts
// again elsewhere. At night only the moving cars' lights are on. Building
// coordinates (z up), inside the group rotated by BUILDING_ROTATION.

export const CAR_PAINT = ["#ebebe8", "#b2b6ba", "#1e2023", "#50545a", "#96201e", "#284682", "#c8baa0"];
const STILL = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const CENTRE = { x: 17.3, y: 13.5 };
const TYPE_NAMES = ["saloon", "hatch", "suv", "van"];
const LENGTH = [4.66, 4.11, 4.72, 5.32];

/** Colours of the parts that are not paint or glass, and which of them glow (1 head, 2 tail). */
const PART: Record<string, [string, number]> = {
  trim: ["#1d1e21", 0], chrome: ["#b4b8bd", 0], tyre: ["#161617", 0], head: ["#e9edf0", 1], tail: ["#8c1515", 2],
  plate: ["#ecece6", 0],
};

interface CarType { paint: BufferGeometry; glass: BufferGeometry; rest: BufferGeometry }

/** One type's three geometries from the model's primitives (glTF y up turned to z up). */
function carType(node: Mesh | undefined): CarType | null {
  if (!node) return null;
  const meshes: Mesh[] = [];
  node.traverse((o) => { if ((o as Mesh).isMesh) meshes.push(o as Mesh); });
  const byName = (n: string) => meshes.filter((m) => (m.material as { name: string }).name.startsWith(n))
    .map((m) => m.geometry.clone().rotateX(Math.PI / 2));
  const strip = (g: BufferGeometry) => {
    for (const k of Object.keys(g.attributes)) if (k !== "position" && k !== "normal") g.deleteAttribute(k);
    return g;
  };
  const merge = (list: BufferGeometry[]) => mergeGeometries(list.map((g) => strip(g.index ? g.toNonIndexed() : g)))!;
  const rest = Object.entries(PART).flatMap(([name, [colour, glow]]) => byName(name).map((g) => {
    g = strip(g.index ? g.toNonIndexed() : g);
    const c = new Color(colour), n = g.attributes.position.count;
    g.setAttribute("color", new Float32BufferAttribute(Array.from({ length: n }, () => [c.r, c.g, c.b]).flat(), 3));
    g.setAttribute("aGlow", new Float32BufferAttribute(new Array(n).fill(glow), 1));
    return g;
  }));
  return { paint: merge(byName("paint")), glass: merge(byName("glass")), rest: mergeGeometries(rest)! };
}

/** Trim, tyres, rims, plates and lights in one material; the lights of moving cars glow at night. */
function restMaterial() {
  const m = new MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.2 });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = NIGHT;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float aGlow;\nattribute float aMoving;\nvarying float vGlow;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvGlow = aGlow * aMoving;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uNight;\nvarying float vGlow;")
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        totalEmissiveRadiance += vGlow > 1.5 ? vec3(1.0, 0.08, 0.04) * (0.4 + 2.2 * uNight)
          : vGlow > 0.5 ? vec3(1.0, 0.94, 0.8) * (0.25 + 4.0 * uNight) : vec3(0.0);`);
  };
  m.customProgramCacheKey = () => "car-rest";
  return m;
}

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

export function Vehicles({ dressing, night }: { dressing: Dressing; night: boolean }) {
  const { vehicles, drivers, ways, links, spawns, moving } = useMemo(() => {
    const r = random(57);
    const pickType = () => { const v = r(); return v < 0.45 ? 0 : v < 0.7 ? 1 : v < 0.9 ? 2 : 3; };
    // Every n-th mapped car is kept: enough to make the streets and the car park look used.
    const keep = Math.max(1, Math.round(1 / DENSITY.parkedCars));
    const vehicles: Vehicle[] = dressing.cars.filter((_, i) => i % keep === 0).map(([x, y, heading, paint]) => {
      const type = pickType();
      return { type, paint: type === 3 && r() < 0.7 ? CAR_PAINT[0] : CAR_PAINT[paint % CAR_PAINT.length], x, y, heading: (heading * Math.PI) / 180 };
    });
    const { ways, links } = streets(dressing.roads ?? [], r);
    const near = (w: Way) => w.length > 25 && w.pts.some(([x, y]) => Math.hypot(x - CENTRE.x, y - CENTRE.y) < 220);
    const spawns = ways.map((w, i) => (near(w) ? i : -1)).filter((i) => i >= 0);
    const total = spawns.reduce((a, i) => a + ways[i].length, 0);
    const drivers: Driver[] = [];
    for (let k = 0; k < Math.min(DENSITY.movingCars, Math.round(total / 90)); k++) {
      const way = spawns[Math.floor(r() * spawns.length)];
      const w = ways[way];
      const dir: 1 | -1 = w.oneWay || (r() < 0.5 ? 1 : -1);
      const type = pickType();
      drivers.push({ car: vehicles.length, way, dir, s: r() * w.length, speed: 6.5 + r() * 4, waiting: false });
      vehicles.push({ type, paint: type === 3 && r() < 0.7 ? CAR_PAINT[0] : CAR_PAINT[Math.floor(r() * CAR_PAINT.length)], x: 0, y: 0, heading: 0 });
    }
    return { vehicles, drivers, ways, links, spawns, moving: new Set(drivers.map((d) => d.car)) };
  }, [dressing]);

  const { nodes } = useGLTF(CARS_URL());
  const types = useMemo(() => TYPE_NAMES.map((n) => carType(nodes[n] as Mesh | undefined)), [nodes]);
  const parts = useMemo(() => ({
    pool: new PlaneGeometry(1, 1),
    paint: new MeshPhysicalMaterial({ roughness: 0.3, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.06 }),
    glass: new MeshStandardMaterial({ color: "#10161d", roughness: 0.04, metalness: 0.92 }),
    rest: restMaterial(),
    light: new MeshBasicMaterial({
      map: lightPool(), color: "#fff0cf", transparent: true, opacity: 0.38, blending: AdditiveBlending,
      depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -3,
    }),
  }), []);
  useEffect(() => reflect(parts.glass, 2), [parts]);      // windscreens mirror the sky more than paint does

  // Instance slots: per type, and per moving car for the pool of headlight.
  const slots = useMemo(() => {
    const byType = TYPE_NAMES.map(() => [] as number[]);
    vehicles.forEach((v, i) => byType[v.type].push(i));
    const index = vehicles.map((v, i) => byType[v.type].indexOf(i));
    const movingIndex = new Map([...moving].map((c, k) => [c, k]));
    return { byType, index, movingIndex };
  }, [vehicles, moving]);
  // Which instances are moving cars (their lights come on at night), per type.
  const movingAttr = useMemo(() => slots.byType.map((list) =>
    new InstancedBufferAttribute(new Float32Array(list.map((i) => (moving.has(i) ? 1 : 0))), 1)), [slots, moving]);
  useEffect(() => {
    types.forEach((t, i) => t?.rest.setAttribute("aMoving", movingAttr[i]));
  }, [types, movingAttr]);

  const meshes = useRef<{ paint: InstancedMesh[]; glass: InstancedMesh[]; rest: InstancedMesh[]; pool: InstancedMesh | null }>(
    { paint: [], glass: [], rest: [], pool: null });
  const tmp = useMemo(() => ({ car: new Matrix4(), part: new Matrix4(), v: new Vector3() }), []);

  const place = (i: number) => {
    const v = vehicles[i];
    const { car, part } = tmp;
    car.makeRotationZ(v.heading).setPosition(v.x, v.y, 0);
    const k = slots.index[i];
    for (const list of [meshes.current.paint, meshes.current.glass, meshes.current.rest]) list[v.type]?.setMatrixAt(k, car);
    const m = slots.movingIndex.get(i);
    if (m !== undefined && meshes.current.pool) {
      // A pool of headlight on the road ahead.
      part.makeScale(5.5, 3.2, 1).setPosition(LENGTH[v.type] / 2 + 3.2, 0, 0.05).premultiply(car);
      meshes.current.pool.setMatrixAt(m, part);
    }
  };
  const all = () => [...meshes.current.paint, ...meshes.current.glass, ...meshes.current.rest, meshes.current.pool];
  const flush = () => {
    for (const mesh of all()) if (mesh) mesh.instanceMatrix.needsUpdate = true;
  };

  useLayoutEffect(() => {
    const c = new Color();
    for (const d of drivers) {
      const [x, y, h] = locate(ways[d.way], d.s, d.dir);
      Object.assign(vehicles[d.car], { x, y, heading: h });
    }
    vehicles.forEach((v, i) => {
      place(i);
      meshes.current.paint[v.type]?.setColorAt(slots.index[i], c.set(v.paint));
    });
    for (const mesh of meshes.current.paint) if (mesh?.instanceColor) mesh.instanceColor.needsUpdate = true;
    flush();
    for (const mesh of all()) mesh?.computeBoundingSphere();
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

  return (
    <>
      {types.map((t, i) => t && slots.byType[i].length > 0 && (
        <group key={i}>
          <instancedMesh ref={(o) => { if (o) meshes.current.paint[i] = o; }} args={[t.paint, parts.paint, slots.byType[i].length]}
            castShadow receiveShadow frustumCulled={false} />
          <instancedMesh ref={(o) => { if (o) meshes.current.glass[i] = o; }} args={[t.glass, parts.glass, slots.byType[i].length]}
            frustumCulled={false} />
          <instancedMesh ref={(o) => { if (o) meshes.current.rest[i] = o; }} args={[t.rest, parts.rest, slots.byType[i].length]}
            castShadow receiveShadow frustumCulled={false} />
        </group>
      ))}
      {moving.size > 0 && (
        <instancedMesh ref={(o) => { meshes.current.pool = o; }} args={[parts.pool, parts.light, moving.size]}
          frustumCulled={false} visible={night} renderOrder={1} />
      )}
    </>
  );
}

useGLTF.preload(CARS_URL());
