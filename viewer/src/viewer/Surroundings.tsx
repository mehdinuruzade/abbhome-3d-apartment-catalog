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
interface CityFile { walls: string[]; blocks: [number, number, number, number, number, number, number?][] }

/** The far city's blocks, each one drawn by its own kind, chosen from its
 *  height and a hash of where it stands, so no two rows of them repeat:
 *  - up to 20 m, five-storey blocks on a raised basement, balconies stacked
 *    every second or third bay (most of them glazed in, white or wood frames),
 *    blank gable ends, a door under each stair;
 *  - up to 31 m, nine-storey panel blocks with their panel joints;
 *  - taller, newer towers: ribbon windows, a curtain wall or big windows over
 *    shopfronts.
 *  Roofs: felt, light or red, patched, with a parapet and a stair and lift
 *  room over each entrance. Windows get curtains and a little sky; some are lit
 *  at night. All of it fades to an even tone once finer than a pixel, so it
 *  never shimmers, and far blocks go a little paler and bluer, never milky.
 *  One draw for all of them (an instanced unit box). */
function cityMaterial() {
  const mat = new MeshStandardMaterial({ roughness: 0.9 });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = NIGHT;
    worldVaryings(shader);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vBoxP;\nvarying vec3 vBoxN;\nvarying vec3 vBoxS;\nvarying float vSeed;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        vBoxP = position;
        vBoxN = normal;
        #ifdef USE_INSTANCING
          vBoxS = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
          vSeed = fract(sin(dot(instanceMatrix[3].xy, vec2(12.9898, 78.233))) * 43758.5453);
        #else
          vBoxS = vec3(1.0);
          vSeed = 0.5;
        #endif`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>
        uniform float uNight;
        varying vec3 vBoxP;
        varying vec3 vBoxN;
        varying vec3 vBoxS;
        varying float vSeed;`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        vec3 S = vBoxS;
        vec3 P = (vBoxP + 0.5) * S;           // metres from the block's corner
        float H = S.z - 0.6, z = P.z - 0.6;   // the box starts 0.6 m under the ground
        float s1 = vSeed, s2 = fract(vSeed * 13.7 + 0.31), s3 = fract(vSeed * 71.3 + 0.67), s4 = fract(vSeed * 5.3 + 0.13);
        vec3 wall = diffuseColor.rgb * (0.93 + 0.12 * s3);
        vec3 col = wall;
        float glassCover = 0.0, litShare = 0.0;
        bool alongX = S.x > S.y;
        float L = max(S.x, S.y), D = min(S.x, S.y);
        float entrances = max(1.0, floor(L / 24.0 + 0.5)), share = L / entrances;
        if (vBoxN.z > 0.5) {
          // Roof
          vec2 r = P.xy;
          float u = alongX ? r.x : r.y, v = alongX ? r.y : r.x;
          vec3 felt = s2 < 0.6 ? vec3(0.34, 0.34, 0.35) : (s2 < 0.86 ? vec3(0.52, 0.51, 0.49) : vec3(0.46, 0.34, 0.29));
          col = felt * (0.9 + 0.2 * vnoise(r * 0.3 + s1 * 50.0));
          col *= 1.0 - 0.13 * smoothstep(0.6, 0.66, vnoise(r * 0.16 + s4 * 30.0));          // repairs
          vec2 q = vec2(fract(u / share) * share - share * 0.5, v - D * 0.5);                // from the stair's centre
          vec2 box = abs(q) - vec2(1.7, 2.3);
          float room = step(max(box.x, box.y), 0.0);
          float around = (1.0 - room) * (1.0 - smoothstep(0.0, 0.9, length(max(box, 0.0))));
          col = mix(col * (1.0 - 0.3 * around), wall * 0.9, room);
          float edge = min(min(r.x, S.x - r.x), min(r.y, S.y - r.y));
          col = mix(col * (1.0 - 0.18 * (1.0 - smoothstep(0.4, 1.0, edge))), wall * 0.96, 1.0 - smoothstep(0.32, 0.4, edge));   // parapet and its shade
          float px = max(fwidth(r.x), fwidth(r.y));
          col = mix(col, felt * 0.98, smoothstep(2.0, 4.0, px) * 0.6);
        } else if (vBoxN.z > -0.5) {
          // Walls
          bool xFace = abs(vBoxN.x) > 0.5;
          float along = xFace ? P.y : P.x;
          float px = max(fwidth(along), fwidth(z));             // metres per pixel
          float frameK = 1.0 - smoothstep(0.03, 0.1, px);       // frames thinner than a pixel go
          float len = xFace ? S.y : S.x, other = xFace ? S.x : S.y;
          float kind = H < 20.0 ? 0.0 : (H < 31.5 ? 1.0 : 2.0);
          float floorH = kind == 2.0 ? 3.2 : (kind == 1.0 ? 2.85 : 3.0);
          float base = kind == 2.0 ? 4.6 : 0.9;
          float bays = max(1.0, floor(len / mix(2.9, 3.5, s2) + 0.5));
          float bayW = len / bays;
          vec2 cell = vec2(along / bayW, (z - base) / floorH);
          vec2 id = floor(cell), g = fract(cell);
          vec2 m = vec2((g.x - 0.5) * bayW, g.y * floorH);      // metres: from the bay's centre, up from its floor
          float rows = floor((H - 0.75 - base) / floorH);
          bool storey = z > base && id.y < rows;
          bool gable = kind < 2.0 && len < 0.5 * other;
          float hw = h31(vec3(id, s1 * 97.0)), hw2 = h31(vec3(id.yx, s2 * 61.0));
          vec3 glass = vec3(0.16, 0.18, 0.21) + vec3(0.2, 0.22, 0.25) * hw2 * hw2;             // dark, some catching the sky
          glass = mix(glass, mix(vec3(0.62, 0.58, 0.52), vec3(0.55, 0.56, 0.58), s4), step(hw, 0.3) * 0.75);   // curtains drawn
          vec3 frameC = s3 < 0.72 ? vec3(0.82, 0.82, 0.8) : vec3(0.36, 0.27, 0.2);
          float cover = 0.24;
          if (kind < 2.0) {
            if (kind == 1.0) {
              // Panel joints at every floor and bay
              vec2 jm = vec2(min(g.x, 1.0 - g.x) * bayW, min(g.y, 1.0 - g.y) * floorH);
              col *= 1.0 - 0.12 * (1.0 - smoothstep(0.02, 0.05, min(jm.x, jm.y))) * step(base, z);
            }
            float k = 2.0 + floor(s1 * 2.0);
            bool balcony = !gable && bays >= 3.0 && id.y >= 1.0 && abs(mod(id.x, k) - floor(s3 * k)) < 0.5;
            if (storey && gable) {
              // Gable end: blank, or one column of small windows down the middle
              if (s4 < 0.5 && abs(along - len * 0.5) < 0.45 && m.y > 1.0 && m.y < 2.1) { col = glass; glassCover = 1.0; }
            } else if (storey && balcony && abs(m.x) < bayW * 0.46 && m.y < floorH - 0.12) {
              bool glazed = h31(vec3(id.x, s1, s2)) < 0.72;
              if (m.y < 1.0) col = glazed ? mix(wall * 1.03, vec3(0.78, 0.77, 0.74), step(0.5, s2)) : wall * 0.86;   // balustrade
              else if (glazed) {
                float pane = bayW * 0.92 / 4.0;
                float fx = abs(fract((m.x + bayW * 0.46) / pane + 0.5) - 0.5) * pane;
                float fr = min(fx, min(m.y - 1.0, floorH - 0.12 - m.y));
                col = fr < 0.05 ? mix(glass, frameC, frameK) : glass;
                glassCover = 1.0 - step(fr, 0.05);
              } else {
                col = wall * 0.3;                                                       // the recess in shadow
                if (abs(m.x + bayW * 0.15) < 0.45 && m.y < floorH - 0.3) { col = glass * 0.7; glassCover = 1.0; }
              }
              if (m.y > floorH - 0.2) col = wall * 1.05;                                // the slab edge above
            } else if (storey) {
              float ww = bayW * mix(0.4, 0.55, s4), top = mix(2.15, 2.35, s3);
              vec2 e = vec2(ww * 0.5 - abs(m.x), min(m.y - 0.85, top - m.y));
              if (e.x > 0.0 && e.y > 0.0) {
                float fr = min(min(e.x, e.y), ww > 1.1 ? abs(m.x) : 1.0);
                col = fr < 0.055 ? mix(glass, frameC, frameK) : glass;
                glassCover = 1.0 - step(fr, 0.055);
              } else if (e.x > -0.06 && e.y > -0.06 && m.y < 0.85) col *= 0.82;           // sill shadow
            } else if (z < base) {
              col *= 0.78;                                                                 // raised basement
              // A door under each stair, on the long side facing -y (or -x)
              float dx = abs(fract(along / share) * share - share * 0.5);
              if (!xFace == alongX && (xFace ? vBoxN.x : vBoxN.y) < 0.0 && dx < 0.75 && z > -0.1 && z < 2.2) col = vec3(0.2, 0.17, 0.15);
            }
          } else {
            float style = s2 < 0.4 ? 0.0 : (s2 < 0.75 ? 1.0 : 2.0);       // ribbon, punched, curtain wall
            cover = style == 0.0 ? 0.5 : (style == 1.0 ? 0.4 : 0.72);
            vec3 tint = mix(vec3(0.2, 0.26, 0.31), vec3(0.24, 0.28, 0.27), s4) + vec3(0.12, 0.14, 0.16) * hw2;
            if (storey) {
              float corner = min(along, len - along);
              if (style == 0.0) {
                float band = step(0.9, m.y) * step(m.y, floorH - 0.35) * step(0.6, corner);
                float mull = abs(fract(along / (bayW * 0.5) + 0.5) - 0.5) * bayW * 0.5;
                if (band > 0.0) { col = mull < 0.04 ? vec3(0.3) : tint; glassCover = step(0.04, mull); }
              } else if (style == 1.0) {
                float ww = bayW * 0.66;
                if (abs(m.x) < ww * 0.5 && m.y > 0.6 && m.y < floorH - 0.4) { col = abs(m.x) < 0.04 ? vec3(0.32) : tint; glassCover = 1.0; }
              } else {
                float mull = abs(fract(along / 1.5 + 0.5) - 0.5) * 1.5;
                col = m.y > floorH - 0.5 ? vec3(0.3, 0.32, 0.34) : (mull < 0.035 ? vec3(0.42) : tint * (0.9 + 0.25 * g.y));
                glassCover = step(m.y, floorH - 0.5) * step(0.035, mull);
              }
            } else if (z > 0.3 && z < 3.9) {
              float mull = abs(fract(along / 2.4 + 0.5) - 0.5) * 2.4;
              col = mull < 0.06 ? vec3(0.26) : vec3(0.1, 0.11, 0.12);                        // shopfronts
              glassCover = step(0.06, mull);
            } else if (z <= 0.3) col *= 0.7;
          }
          if (z > H - 0.55) col = wall * 1.04;                                             // the parapet's coping
          col *= mix(0.8, 1.0, smoothstep(0.0, 2.4, z));                                   // grime from the pavement
          litShare = step(0.62, hw);
          // Windows under two pixels: the facade's average tone.
          float far = smoothstep(0.6, 1.4, px);
          col = mix(col, mix(wall * mix(0.8, 1.0, smoothstep(0.0, 6.0, z)), vec3(0.24, 0.26, 0.3), cover), far);
          glassCover = mix(glassCover, cover, far);
          litShare = mix(litShare, 0.38, far);
        }
        diffuseColor.rgb = col;
        float airK = smoothstep(260.0, 1500.0, length(vWorldPos.xz - vec2(17.3, -13.5))) * 0.1;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.66, 0.72, 0.8), airK);`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        totalEmissiveRadiance += uNight * vec3(1.0, 0.72, 0.42) * glassCover * litShare * 1.3;`);
  };
  mat.customProgramCacheKey = () => "distant-city-kinds";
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

/** What stands up off the far blocks' roofs, as boxes [x, y, z0, sx, sy, sz,
 *  wall colour, rotation in radians]: a stair and lift room over each entrance of the five- and
 *  nine-storey blocks (spaced as the doors cityMaterial draws), a plant room
 *  on each tower. Seen from the usual camera height a roof is a thin strip,
 *  so these are what give the far city its broken skyline. */
function roofRooms(city: CityFile) {
  const out: [number, number, number, number, number, number, number, number][] = [];
  city.blocks.forEach(([x0, y0, x1, y1, h, wall, degrees = 0], i) => {
    const alongX = x1 - x0 > y1 - y0;
    const L = Math.max(x1 - x0, y1 - y0), D = Math.min(x1 - x0, y1 - y0);
    if (D < 7 || h < 8) return;
    const k = (((i + 1) * 2654435761) >>> 0) / 2 ** 32;
    const put = (u: number, along: number, across: number, tall: number) => {
      const [x, y] = alongX ? [x0 + u, (y0 + y1) / 2] : [(x0 + x1) / 2, y0 + u];
      const angle = degrees * Math.PI / 180, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      const c = Math.cos(angle), s = Math.sin(angle);
      out.push([cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c,
        h, alongX ? along : across, alongX ? across : along, tall, wall, angle]);
    };
    if (h >= 31.5) put(L * (0.5 + (k - 0.5) * 0.2), L * (0.35 + 0.15 * k), D * (0.4 + 0.15 * k), 3.4);
    else {
      const entrances = Math.max(1, Math.floor(L / 24 + 0.5)), share = L / entrances;
      for (let e = 0; e < entrances; e++) put((e + 0.5) * share, 3.2, Math.min(4.6, D - 2.5), 2.6);
    }
  });
  return out;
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
    return {
      meta, ground: cityGround(meta, ground), sky: skylineMaterial(meta, day, night), cylinder, blocks: cityMaterial(),
      rooms: roofRooms(data.city), roomMaterial: new MeshStandardMaterial({ roughness: 0.9 }),
    };
  }, [data, invalidate]);
  const ref = useRef<InstancedMesh>(null!);
  const roofs = useRef<InstancedMesh>(null!);
  useLayoutEffect(() => {
    if (!data || !parts || !ref.current || !roofs.current) return;
    const m = new Matrix4(), c = new Color();
    const scale = new Vector3();
    data.city.blocks.forEach(([x0, y0, x1, y1, h, wall, degrees = 0], i) => {
      m.makeRotationZ(degrees * Math.PI / 180).scale(scale.set(x1 - x0, y1 - y0, h + 0.6)).setPosition((x0 + x1) / 2, (y0 + y1) / 2, (h - 0.6) / 2);
      ref.current.setMatrixAt(i, m);
      ref.current.setColorAt(i, c.set(data.city.walls[wall]));
    });
    parts.rooms.forEach(([x, y, z0, sx, sy, sz, wall, angle], i) => {
      m.makeRotationZ(angle).scale(scale.set(sx, sy, sz)).setPosition(x, y, z0 + sz / 2);
      roofs.current.setMatrixAt(i, m);
      roofs.current.setColorAt(i, c.set(data.city.walls[wall]).multiplyScalar(0.9));
    });
    for (const mesh of [ref.current, roofs.current]) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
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
      <instancedMesh ref={roofs} args={[undefined, parts.roomMaterial, parts.rooms.length]} frustumCulled={false}>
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
