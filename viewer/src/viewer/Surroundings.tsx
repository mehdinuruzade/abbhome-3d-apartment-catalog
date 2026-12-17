import { asset } from "../assetBase";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  BackSide, BoxGeometry, BufferGeometry, ClampToEdgeWrapping, Color, CylinderGeometry, InstancedMesh, LinearFilter, Matrix4,
  MeshBasicMaterial, MeshStandardMaterial, Quaternion, SRGBColorSpace, type Texture, TextureLoader, Vector3,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { useThree } from "@react-three/fiber";
import type { Dressing } from "../catalog/types";
import { random } from "./Dressing";
import { Neighbours } from "./Neighbours";
import { DENSITY } from "./assets";
import { bakeLight } from "./baked";
import { People, type Person } from "./People";
import { Streetscape } from "./Streetscape";
import { NIGHT, worldVaryings } from "./surfaces";
import { fetchRetry } from "../net";

// The world past the site and the life on it: the far city (below), people on
// the pavements and the plaza (People.tsx), benches and bins by the street
// lamps, road markings and bushes (Streetscape.tsx), and the neighbours' roofs,
// balconies and air conditioners (Neighbours.tsx). Building coordinates (z up),
// inside the group rotated by BUILDING_ROTATION.
//
// The far city is rendered once in Blender (blender/render_backdrop.py, files in
// web/backdrop/): past the mapped neighbours, the blocks the camera looks down
// on stay real (plain boxes, one draw) on a ground painted from straight above
// (yards, parks and their trees, streets, the blocks' shadows); past
// `radius`, a 360° panorama of the city to the horizon on an open cylinder,
// seen from close to where it was rendered (the camera is held over the complex).

const BACKDROP = (name: string) => asset(`backdrop/${name}`);

interface BackdropMeta {
  centre: [number, number];
  radius: number;
  height: number;
  lat: [number, number];
  top: number;
  ground: { centre: [number, number]; half: number };
  radiance_scale: number;
}
interface CityFile { walls: string[]; blocks: [number, number, number, number, number, number][] }

/** Walls with a grid of windows (lit at random at night) and darker roofs.
 *  Windows too fine to draw blend into an even tone instead of shimmering.
 *  Far blocks go a little paler and bluer, never milky. */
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
        if (abs(n.y) > 0.5) diffuseColor.rgb *= 0.62;
        else {
          vec2 st = surfaceUv(vWorldPos, n) / vec2(3.2, 3.0);
          vec2 g = fract(st);
          float win = step(0.22, g.x) * step(g.x, 0.78) * step(0.3, g.y) * step(g.y, 0.82) * step(1.0, st.y);
          float far = smoothstep(0.3, 0.9, max(fwidth(st.x), fwidth(st.y)));
          glassCover = mix(win, 0.22, far);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.24, 0.27, 0.31), glassCover);
          litShare = mix(step(0.62, h31(vec3(floor(st), floor(dot(vWorldPos.xz, vec2(0.021, 0.017)))))), 0.38, far);
        }
        float airK = smoothstep(260.0, 1500.0, length(vWorldPos.xz - vec2(17.3, -13.5))) * 0.1;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.66, 0.72, 0.8), airK);`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        totalEmissiveRadiance += uNight * vec3(1.0, 0.72, 0.42) * glassCover * litShare * 1.3;`);
  };
  mat.customProgramCacheKey = () => "distant-city";
  return mat;
}

/** The ground under the far city: near the complex, yards and lawns drawn
 *  here and lit by the baked ground map; farther out, the painted ground
 *  (Blender's render, its own light baked in) shown as it is. */
function cityGround(meta: BackdropMeta, far: Texture) {
  const mat = new MeshStandardMaterial({ color: "#ffffff", roughness: 1 });
  const [gx, gy] = meta.ground.centre, half = meta.ground.half;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uFar = { value: far };
    shader.uniforms.uNight = NIGHT;
    worldVaryings(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform sampler2D uFar;\nuniform float uNight;\nfloat farK;")
      .replace("#include <color_fragment>", `#include <color_fragment>
        vec2 p = vWorldPos.xz;
        float green = smoothstep(0.48, 0.62, vnoise(p * 0.012) * 0.7 + vnoise(p * 0.05) * 0.3);
        vec3 yard = mix(vec3(0.6, 0.55, 0.45), vec3(0.34, 0.43, 0.22), green) * (0.92 + 0.16 * vnoise(p * 0.3));
        diffuseColor.rgb = yard;
        // Past the baked ground map round the complex, the painted ground.
        farK = smoothstep(200.0, 245.0, length(vec2(p.x, -p.y) - vec2(48.0, 35.0)));
        diffuseColor.rgb *= 1.0 - farK;`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        vec2 farUv = (vec2(vWorldPos.x, -vWorldPos.z) - vec2(${(gx - half).toFixed(2)}, ${(gy - half).toFixed(2)})) / ${(2 * half).toFixed(1)};
        totalEmissiveRadiance += farK * texture2D(uFar, farUv).rgb * ${(1 / meta.radiance_scale).toFixed(3)} * mix(1.0, 0.035, uNight);`);
  };
  mat.customProgramCacheKey = () => "city-ground-painted";
  bakeLight(mat, "ground");
  return mat;
}

/** The panorama on the inside of an open cylinder: each point shows what the
 *  render camera saw in its direction. At night the day picture darkens to a
 *  night blue and its lit windows come on. */
function skylineMaterial(meta: BackdropMeta, day: Texture, night: Texture) {
  // Its air is in the render: no fog on top.
  const mat = new MeshBasicMaterial({ transparent: true, depthWrite: false, side: BackSide, fog: false });
  const [cx, cy] = meta.centre;
  const lat0 = (meta.lat[0] * Math.PI) / 180, lat1 = (meta.lat[1] * Math.PI) / 180;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uDay = { value: day };
    shader.uniforms.uLights = { value: night };
    shader.uniforms.uNight = NIGHT;
    // World position only (a basic material has no normal to pass on).
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWorldPos;")
      .replace("#include <project_vertex>", "#include <project_vertex>\nvWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWorldPos;\nuniform sampler2D uDay;\nuniform sampler2D uLights;\nuniform float uNight;")
      .replace("#include <map_fragment>", `
        vec3 d = vec3(vWorldPos.x - ${cx.toFixed(2)}, -vWorldPos.z - ${cy.toFixed(2)}, vWorldPos.y - ${meta.height.toFixed(1)});
        float u = fract(0.5 - atan(d.y, d.x) / 6.2831853);
        float v = clamp((atan(d.z, length(d.xy)) - ${lat0.toFixed(5)}) / ${(lat1 - lat0).toFixed(5)}, 0.004, 0.996);
        // Packed in two rows: azimuths 0..180 degrees on top.
        vec2 puv = u < 0.5 ? vec2(u * 2.0, 0.5 + v * 0.5) : vec2(u * 2.0 - 1.0, v * 0.5);
        vec4 sky = texture2D(uDay, puv);
        vec3 lit = sky.rgb * ${(1 / meta.radiance_scale).toFixed(3)};
        vec3 lights = texture2D(uLights, puv).rgb * ${(1 / meta.radiance_scale).toFixed(3)};
        // At night a few of the far windows, dimmer than near ones: they are kilometres off.
        diffuseColor = vec4(mix(lit, lit * vec3(0.035, 0.045, 0.07) + lights * vec3(0.32, 0.27, 0.22), uNight), sky.a);`);
  };
  mat.customProgramCacheKey = () => "skyline-panorama";
  return mat;
}

function texture(name: string, done: () => void) {
  const t = new TextureLoader().load(BACKDROP(name), done);
  t.colorSpace = SRGBColorSpace;
  t.wrapS = t.wrapT = ClampToEdgeWrapping;
  t.anisotropy = 4;
  return t;
}

function DistantCity() {
  const invalidate = useThree((s) => s.invalidate);
  const [data, setData] = useState<{ meta: BackdropMeta; city: CityFile } | null>(null);
  useEffect(() => {
    let live = true;
    Promise.all([fetchRetry(BACKDROP("backdrop.json")).then((r) => r.json()), fetchRetry(BACKDROP("city.json")).then((r) => r.json())])
      .then(([meta, city]) => { if (live) setData({ meta, city }); })
      .catch(() => {});
    return () => { live = false; };
  }, []);
  const parts = useMemo(() => {
    if (!data) return null;
    const ground = texture("ground.webp", invalidate);
    const day = texture("skyline.webp", invalidate);
    const night = texture("skyline_night.webp", invalidate);
    // The panorama is seen about one texel per pixel: no mipmaps, no seam between its rows.
    for (const t of [day, night]) {
      t.generateMipmaps = false;
      t.minFilter = LinearFilter;
    }
    const { meta } = data;
    const cylinder = new CylinderGeometry(meta.radius, meta.radius, meta.top, 256, 1, true)
      .rotateX(Math.PI / 2).translate(meta.centre[0], meta.centre[1], meta.top / 2);
    return { meta, ground: cityGround(meta, ground), sky: skylineMaterial(meta, day, night), cylinder, blocks: cityMaterial() };
  }, [data, invalidate]);
  const ref = useRef<InstancedMesh>(null!);
  useLayoutEffect(() => {
    if (!data || !ref.current) return;
    const m = new Matrix4(), c = new Color();
    data.city.blocks.forEach(([x0, y0, x1, y1, h, wall], i) => {
      m.makeScale(x1 - x0, y1 - y0, h + 0.6).setPosition((x0 + x1) / 2, (y0 + y1) / 2, (h - 0.6) / 2);
      ref.current.setMatrixAt(i, m);
      ref.current.setColorAt(i, c.set(data.city.walls[wall]));
    });
    ref.current.instanceMatrix.needsUpdate = true;
    if (ref.current.instanceColor) ref.current.instanceColor.needsUpdate = true;
    ref.current.computeBoundingSphere();
    invalidate();
  }, [data, parts, invalidate]);
  if (!data || !parts) return null;
  const { meta } = parts;
  return (
    <>
      {/* Ground out to the panorama, under the site's own (which stops at 450 m). */}
      <mesh position={[meta.centre[0], meta.centre[1], -0.09]} material={parts.ground}>
        <circleGeometry args={[meta.radius + 2, 128]} />
      </mesh>
      <instancedMesh ref={ref} args={[undefined, parts.blocks, data.city.blocks.length]} frustumCulled={false}>
        <boxGeometry />
      </instancedMesh>
      <mesh geometry={parts.cylinder} material={parts.sky} frustumCulled={false} renderOrder={-0.2} />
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

/** `clearings` ([x, y, radius] round the landmarks) are kept free of the far
 *  city's blocks in the Blender layout (render_backdrop.py reads landmarks.json). */
export function Surroundings({ dressing, castShadows, night }:
  { dressing: Dressing; castShadows: boolean; night: boolean; clearings?: [number, number, number][] }) {
  const { people: everyone, benches, bins } = useMemo(() => streetLife(dressing), [dressing]);
  const people = useMemo(() => {
    const keep = Math.max(1, Math.round(1 / DENSITY.people));
    return everyone.filter((_, i) => i % keep === 0);
  }, [everyone]);
  const seat = useMemo(bench, []);
  const bin = useMemo(() => new CylinderGeometry(0.24, 0.21, 0.8, 12).rotateX(Math.PI / 2).translate(0, 0, 0.4), []);
  return (
    <>
      <DistantCity />
      <Streetscape dressing={dressing} castShadows={castShadows} />
      <Neighbours dressing={dressing} night={night} castShadows={castShadows} />
      <People people={people} castShadows={castShadows} />
      <Part list={benches} geometry={seat.wood} color="#8a6744" castShadow={castShadows} />
      <Part list={benches} geometry={seat.metal} color="#30343a" roughness={0.5} metalness={0.5} castShadow={castShadows} />
      <Part list={bins} geometry={bin} color="#3e4a42" roughness={0.6} castShadow={castShadows} />
    </>
  );
}
