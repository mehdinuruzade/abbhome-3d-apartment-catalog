import { useLayoutEffect, useMemo, useRef } from "react";
import {
  BoxGeometry, BufferGeometry, Color, CylinderGeometry, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, Vector3,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Dressing } from "../catalog/types";
import { random } from "./Dressing";
import { Neighbours } from "./Neighbours";
import { People, type Person } from "./People";
import { Streetscape } from "./Streetscape";
import { NIGHT, worldVaryings } from "./surfaces";

// The world past the site and the life on it: a hazy city out to the horizon on
// ground that reaches it, people on the pavements and the plaza (People.tsx),
// benches and bins by the street lamps, road markings and bushes
// (Streetscape.tsx), and the neighbours' roofs, balconies and air conditioners
// (Neighbours.tsx). Building coordinates (z up), inside the group
// rotated by BUILDING_ROTATION.

const CENTRE = { x: 17.3, y: 13.5 };
const CITY = { inner: 240, outer: 950, cell: 46 };      // beyond the mapped neighbours
const WALLS = ["#e6dfd2", "#d9cdb8", "#d5d4cf", "#e4d6bc", "#dccbbd", "#cdc8bf", "#e0dccb"];

type Box = [number, number, number, number, number, number];

/** City blocks on a jittered grid in a ring round the site: mostly five- and
 *  nine-storey slabs with the odd tower, kept off `clearings` ([x, y, radius],
 *  where a mapped landmark stands). */
const NO_CLEARINGS: [number, number, number][] = [];

function cityBlocks(clearings: [number, number, number][]): { box: Box; wall: string }[] {
  const r = random(77);
  const out: { box: Box; wall: string }[] = [];
  const { inner, outer, cell } = CITY;
  for (let gx = -outer; gx <= outer; gx += cell) {
    for (let gy = -outer; gy <= outer; gy += cell) {
      const x = CENTRE.x + gx + (r() - 0.5) * cell * 0.45;
      const y = CENTRE.y + gy + (r() - 0.5) * cell * 0.45;
      const d = Math.hypot(x - CENTRE.x, y - CENTRE.y);
      const keep = r(), long = 18 + r() * 34, short = 11 + r() * 6, turn = r() < 0.5, tall = r() < 0.1;
      const h = tall ? 40 + r() * 45 : (r() < 0.55 ? 15.5 : 27.5) + r() * 2;
      if (d < inner || d > outer || keep > 0.6) continue;
      const [w, dd] = tall ? [short + 6, short + 6] : turn ? [short, long] : [long, short];
      if (clearings.some(([cx, cy, cr]) => Math.hypot(x - cx, y - cy) < cr + Math.hypot(w, dd) / 2)) continue;
      out.push({ box: [x - w / 2, y - dd / 2, -0.1, x + w / 2, y + dd / 2, h], wall: WALLS[Math.floor(r() * WALLS.length)] });
    }
  }
  return out;
}

/** Walls with a grid of windows (lit at random at night) and darker roofs.
 *  Windows too fine to draw blend into an even tone instead of shimmering. */
function cityMaterial() {
  const mat = new MeshStandardMaterial({ roughness: 0.9 });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = NIGHT;
    worldVaryings(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uNight;")
      .replace("#include <color_fragment>", `#include <color_fragment>
        vec3 n = normalize(vWorldNormal);
        float glassCover = 0.0, litShare = 0.0;
        if (abs(n.y) > 0.5) diffuseColor.rgb *= 0.5;
        else {
          vec2 st = surfaceUv(vWorldPos, n) / vec2(3.2, 3.0);
          vec2 g = fract(st);
          float win = step(0.22, g.x) * step(g.x, 0.78) * step(0.3, g.y) * step(g.y, 0.82) * step(1.0, st.y);
          float far = smoothstep(0.3, 0.9, max(fwidth(st.x), fwidth(st.y)));
          glassCover = mix(win, 0.28, far);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.19, 0.22, 0.26), glassCover);
          litShare = mix(step(0.62, h31(vec3(floor(st), floor(dot(vWorldPos.xz, vec2(0.021, 0.017)))))), 0.38, far);
        }`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        totalEmissiveRadiance += uNight * vec3(1.0, 0.72, 0.42) * glassCover * litShare * 1.3;`);
  };
  mat.customProgramCacheKey = () => "distant-city";
  return mat;
}

function DistantCity({ clearings }: { clearings: [number, number, number][] }) {
  const blocks = useMemo(() => cityBlocks(clearings), [clearings]);
  const material = useMemo(cityMaterial, []);
  const ref = useRef<InstancedMesh>(null!);
  useLayoutEffect(() => {
    const m = new Matrix4(), c = new Color();
    blocks.forEach(({ box: [x0, y0, z0, x1, y1, z1], wall }, i) => {
      m.makeScale(x1 - x0, y1 - y0, z1 - z0).setPosition((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
      ref.current.setMatrixAt(i, m);
      ref.current.setColorAt(i, c.set(wall));
    });
    ref.current.instanceMatrix.needsUpdate = true;
    if (ref.current.instanceColor) ref.current.instanceColor.needsUpdate = true;
    ref.current.computeBoundingSphere();
  }, [blocks]);
  return (
    <>
      {/* Ground out to the horizon, under the site's own (which stops at 450 m). */}
      <mesh position={[CENTRE.x, CENTRE.y, -0.09]}>
        <circleGeometry args={[3000, 64]} />
        <meshStandardMaterial color="#958b78" roughness={1} />
      </mesh>
      <instancedMesh ref={ref} args={[undefined, material, blocks.length]} frustumCulled={false}>
        <boxGeometry />
      </instancedMesh>
    </>
  );
}

// ---------------------------------------------------------- street life --

interface Placed { x: number; y: number; heading: number; size: number }

// Open ground of the complex where people walk (x0, x1, y0, y1, along x?): the
// street front of A, the podium and B; the courtyard's central path, the walk
// along its parking and the one past the playground; and A's west side.
const WALKS: [number, number, number, number, boolean][] = [
  [2, 33, -6.5, -1.6, true], [36, 64, -2.8, 0.8, true], [68, 99, -6.5, -1.6, true],
  [75.1, 78.9, 46, 72, false], [52, 101, 43.8, 45.6, true], [52.5, 101, 70.2, 72.8, true],
  [-4.2, -1.4, 2, 24, false],
];

/** Benches and bins by every third lamp, along the street front and the
 *  courtyard paths, then people walking up and down the pavements and the
 *  complex's walks, and a few groups standing together; every walker's whole
 *  stretch clear of trees, lamp posts and benches. */
function streetLife(dressing: Dressing) {
  const r = random(31);
  const taken: [number, number, number][] = [
    ...dressing.trees.map(([x, y]): [number, number, number] => [x, y, 0.9]),
    ...(dressing.lamps ?? []).map(([x, y]): [number, number, number] => [x, y, 0.6]),
  ];
  const free = (x: number, y: number, clear: number) => taken.every(([tx, ty, c]) => Math.hypot(x - tx, y - ty) > c + clear);
  const people: Person[] = [], benches: Placed[] = [], bins: Placed[] = [];
  const put = (list: Placed[], x: number, y: number, heading: number, clear: number) => {
    if (!free(x, y, clear)) return;
    list.push({ x, y, heading, size: 1 });
    taken.push([x, y, clear]);
  };
  const size = () => 0.9 + r() * 0.18;
  const walker = (x: number, y: number, dir: [number, number], span: number) => {
    for (let s = -span; s <= span + 1e-6; s += 0.75) if (!free(x + dir[0] * s, y + dir[1] * s, 0.3)) return;
    people.push({ at: [x, y], dir, span, speed: 1.1 + r() * 0.5, phase: r() * 4 * span, heading: 0, size: size() });
  };

  const lamps = dressing.lamps ?? [];
  lamps.forEach(([lx, ly, deg], i) => {
    if (i % 3) return;
    const a = (deg * Math.PI) / 180;
    const along = [-Math.sin(a), Math.cos(a)];
    put(benches, lx + along[0] * 3.2, ly + along[1] * 3.2, a - Math.PI / 2, 1.0);   // seat looking at the road
    put(bins, lx + along[0] * 4.7, ly + along[1] * 4.7, 0, 0.35);
  });
  for (const x of [4, 16, 28, 70, 82, 94]) {
    put(benches, x, -7.6, 0, 1.0);                 // facing the towers
    put(bins, x + 1.6, -7.7, 0, 0.35);
  }
  for (const y of [50, 57, 64]) {                  // either side of the courtyard's central path
    put(benches, 74.0, y, -Math.PI / 2, 0.9);
    put(benches, 80.0, y + 3, Math.PI / 2, 0.9);
  }
  for (const x of [56, 64, 72]) put(benches, x, 77.5, Math.PI, 1.0);   // the seating area by the playground

  for (const [lx, ly, deg] of lamps) {
    const a = (deg * Math.PI) / 180;
    const arm = [Math.cos(a), Math.sin(a)], along: [number, number] = [-arm[1], arm[0]];
    for (let k = 0, n = r() < 0.55 ? 1 : 2; k < n; k++) {
      const s = (r() < 0.5 ? -1 : 1) * (1 + r() * 4), o = 0.5 + r() * 1.1;
      walker(lx + along[0] * s + arm[0] * o, ly + along[1] * s + arm[1] * o, along, 2 + r() * 3);
    }
  }
  for (const [x0, x1, y0, y1, alongX] of WALKS) {
    const length = alongX ? x1 - x0 : y1 - y0;
    for (let k = 0, n = Math.round(length / 8); k < n; k++) {
      const x = x0 + r() * (x1 - x0), y = y0 + r() * (y1 - y0), tilt = (r() - 0.5) * 0.2;
      const s = alongX ? x : y, [lo, hi] = alongX ? [x0, x1] : [y0, y1];
      const span = Math.min(8, s - lo, hi - s);
      if (span > 1.5) walker(x, y, alongX ? [Math.cos(tilt), Math.sin(tilt)] : [Math.sin(tilt), Math.cos(tilt)], span);
    }
  }
  for (let g = 0; g < 6; g++) {                     // groups talking at the front and in the courtyard
    const [x0, x1, y0, y1] = WALKS[[0, 2, 3, 0, 2, 3][g]];
    const cx = x0 + 1 + r() * (x1 - x0 - 2), cy = y0 + 0.6 + r() * Math.max(0, y1 - y0 - 1.2);
    const n = r() < 0.5 ? 2 : 3, turn = r() * Math.PI;
    for (let j = 0; j < n; j++) {
      const t = turn + (j * 2 * Math.PI) / n;
      const x = cx + Math.cos(t) * 0.5, y = cy + Math.sin(t) * 0.5;
      if (!free(x, y, 0.3)) continue;
      people.push({ at: [x, y], dir: [1, 0], span: 0, speed: 0, phase: 0, heading: t + Math.PI / 2, size: size() });
    }
  }
  return { people, benches, bins };
}

function useInstances(list: Placed[], colours?: string[], seed = 0) {
  const ref = useRef<InstancedMesh>(null!);
  useLayoutEffect(() => {
    const m = new Matrix4(), q = new Quaternion(), c = new Color(), r = random(seed + 5);
    const z = new Vector3(0, 0, 1);
    list.forEach(({ x, y, heading, size }, i) => {
      m.compose(new Vector3(x, y, 0), q.setFromAxisAngle(z, heading), new Vector3(size, size, size));
      ref.current.setMatrixAt(i, m);
      if (colours) ref.current.setColorAt(i, c.set(colours[Math.floor(r() * colours.length)]));
    });
    ref.current.instanceMatrix.needsUpdate = true;
    if (ref.current.instanceColor) ref.current.instanceColor.needsUpdate = true;
    ref.current.computeBoundingSphere();
  }, [list, colours, seed]);
  return ref;
}

function Part({ list, geometry, colours, seed, color, roughness = 0.85, metalness = 0, castShadow }:
  { list: Placed[]; geometry: BufferGeometry; colours?: string[]; seed?: number; color?: string;
    roughness?: number; metalness?: number; castShadow: boolean }) {
  const ref = useInstances(list, colours, seed);
  return (
    <instancedMesh ref={ref} args={[geometry, undefined, list.length]} castShadow={castShadow} receiveShadow frustumCulled={false}>
      <meshStandardMaterial color={color ?? "#ffffff"} roughness={roughness} metalness={metalness} />
    </instancedMesh>
  );
}

/** Bench parts facing +y: slatted wooden seat and back on two metal frames. */
function bench(): Record<"wood" | "metal", BufferGeometry> {
  const box = (w: number, d: number, h: number, x: number, y: number, z: number) => new BoxGeometry(w, d, h).translate(x, y, z);
  return {
    wood: mergeGeometries([
      ...[-0.15, 0, 0.15].map((y) => box(1.8, 0.12, 0.04, 0, y, 0.45)),
      ...[0.55, 0.7].map((z) => box(1.8, 0.04, 0.12, 0, -0.24, z)),
    ])!,
    metal: mergeGeometries([-0.75, 0.75].flatMap((x) => [box(0.06, 0.5, 0.05, x, -0.02, 0.42), box(0.06, 0.06, 0.44, x, 0.18, 0.21),
      box(0.06, 0.06, 0.8, x, -0.22, 0.4)]))!,
  };
}

export function Surroundings({ dressing, castShadows, night, clearings = NO_CLEARINGS }:
  { dressing: Dressing; castShadows: boolean; night: boolean; clearings?: [number, number, number][] }) {
  const { people, benches, bins } = useMemo(() => streetLife(dressing), [dressing]);
  const seat = useMemo(bench, []);
  const bin = useMemo(() => new CylinderGeometry(0.24, 0.21, 0.8, 12).rotateX(Math.PI / 2).translate(0, 0, 0.4), []);
  return (
    <>
      <DistantCity clearings={clearings} />
      <Streetscape dressing={dressing} castShadows={castShadows} />
      <Neighbours dressing={dressing} night={night} castShadows={castShadows} />
      <People people={people} castShadows={castShadows} />
      <Part list={benches} geometry={seat.wood} color="#8a6744" castShadow={castShadows} />
      <Part list={benches} geometry={seat.metal} color="#30343a" roughness={0.5} metalness={0.5} castShadow={castShadows} />
      <Part list={bins} geometry={bin} color="#3e4a42" roughness={0.6} castShadow={castShadows} />
    </>
  );
}
