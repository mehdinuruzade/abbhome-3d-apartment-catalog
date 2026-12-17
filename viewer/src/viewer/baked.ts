import { asset } from "../assetBase";
import {
  DataTexture, LinearFilter, type Material, type Mesh, type MeshStandardMaterial, NoColorSpace, type Object3D, ShaderChunk, type Texture,
  TextureLoader, Vector2, Vector3, Vector4, type WebGLProgramParametersWithUniforms,
} from "three";
import { worldVaryings } from "./surfaces";
import { fetchRetry } from "../net";

// The day's light, baked in Blender (blender/bake_light.py, files in web/light/)
// instead of a live shadow map: the sun no longer moves, so its shadows and the
// sky's soft occlusion are worked out once, offline.
// - Towers, podium and the site's baked parts ("atlas"): sun and sky visibility
//   in the occlusion atlas of building.glb, one channel per tower.
// - The ground round the complex ("ground"): a top-down map of sun and sky
//   visibility (tower, neighbour and tree shadows, contact darkening).
// - Everything else ("height": trees, cars, the neighbours, roof plant): a
//   shadow map baked once, stored as the height at which the sun ray landing on
//   each ground point first meets something; a point below it is in shade.
// Each lit material reads its map in the shader and scales the sun by it
// (`directLight.color` of the one directional light) and the sky light by the
// occlusion. At night the sun maps are off (the moon is not baked); the sky
// occlusion stays.

export type BakedMode = "atlas" | "ground" | "height" | "none";

const url = (name: string) => asset(`light/${name}`);

/** Shared by every baked material. */
export const BAKED = {
  uBakedDay: { value: 1 },                      // 1: the sun maps apply (day); 0: night or a moving sun
  uTowerSun: { value: null as Texture | null },
  uTowerReady: { value: 0 },
  uGround: { value: null as Texture | null },
  uGroundBox: { value: new Vector4(-208, -221, 1 / 512, 0) },     // x0, y0 (building m), 1 / size, ready
  uSunHeight: { value: null as Texture | null },
  uHeightBox: { value: new Vector4(-272, -285, 1 / 640, 0) },     // x0, y0, 1 / size, ready
  uHeightRange: { value: 64 },
  uSunK: { value: new Vector2(-0.695, -0.867) },                  // sun.xy / sun.z (building)
  /** A tower cut open (floor view, dollhouse): its plan rectangle, where the
   *  sun height map (which still holds the whole tower) is not used; z > 0 when on. */
  uCut: { value: new Vector4() },
  uCutOn: { value: 0 },
};

let started = false;
const listeners = new Set<() => void>();
/** Call `f` whenever a baked map arrives (to draw a frame on demand). */
export function onBakedLoad(f: () => void) {
  listeners.add(f);
  return () => { listeners.delete(f); };
}

/** The sky visibility atlas, swapped in for the towers' aoMap once it has
 *  arrived (until then the model's own occlusion stays). */
let towerSky: Texture | null = null;
const waitingForSky = new Set<MeshStandardMaterial>();
function useSky(mat: MeshStandardMaterial) {
  const old = mat.aoMap!;
  const sky = old.channel === towerSky!.channel ? towerSky! : towerSky!.clone();   // shares the image
  sky.channel = old.channel;
  sky.needsUpdate = true;
  mat.aoMap = sky;
  mat.aoMapIntensity = 1;
}

function load(name: string, done: (t: Texture) => void) {
  return new TextureLoader().load(url(name), (t) => {
    done(t);
    listeners.forEach((f) => f());
  });
}

function mapTexture(t: Texture, mipmaps = true, atlas = false) {
  t.colorSpace = NoColorSpace;
  t.flipY = !atlas;                // the atlas follows glTF's top-down texture coordinates
  t.anisotropy = 4;
  if (!mipmaps) {
    t.generateMipmaps = false;
    t.minFilter = LinearFilter;
  }
  t.magFilter = LinearFilter;
  return t;
}

/** Starts loading the maps (once). */
export function loadBaked() {
  if (started) return;
  started = true;
  fetchRetry(url("light.json")).then((r) => r.json()).then((meta: {
    sun: [number, number, number];
    ground: { centre: [number, number]; half: number };
    height: { centre: [number, number]; half: number; range: number };
  }) => {
    const [sx, sy, sz] = meta.sun;
    BAKED.uSunK.value.set(sx / sz, sy / sz);
    const g = meta.ground, h = meta.height;
    BAKED.uGroundBox.value.set(g.centre[0] - g.half, g.centre[1] - g.half, 1 / (2 * g.half), 0);
    BAKED.uHeightBox.value.set(h.centre[0] - h.half, h.centre[1] - h.half, 1 / (2 * h.half), 0);
    BAKED.uHeightRange.value = h.range;
    BAKED.uGround.value = mapTexture(load("ground.webp", () => { BAKED.uGroundBox.value.w = 1; }));
    // Heights: no mipmaps (an averaged height would cast a softer, lower shadow far off).
    BAKED.uSunHeight.value = mapTexture(load("sun_height.png", () => { BAKED.uHeightBox.value.w = 1; }), false);
  }).catch(() => { /* no baked light: everything lit, as at night */ });
  BAKED.uTowerSun.value = mapTexture(load("tower_sun.webp", () => { BAKED.uTowerReady.value = 1; }), true, true);
  load("tower_sky.webp", (t) => {
    towerSky = mapTexture(t, true, true);
    waitingForSky.forEach(useSky);
    waitingForSky.clear();
  });
}

// ------------------------------------------------------------------ GLSL --

const PARS = /* glsl */ `
  uniform float uBakedDay;
  uniform sampler2D uTowerSun;
  uniform float uTowerReady;
  uniform vec3 uTowerMask;
  uniform sampler2D uGround;
  uniform vec4 uGroundBox;
  uniform sampler2D uSunHeight;
  uniform vec4 uHeightBox;
  uniform float uHeightRange;
  uniform vec2 uSunK;
  uniform vec4 uCut;
  uniform float uCutOn;
  // Sun visibility from the baked height map at world point wp (normal wn):
  // five taps round the point, spread wider the farther the shade's caster is
  // (soft far shadows, crisper contact ones).
  float sunFromHeight(vec3 wp, vec3 wn) {
    if (uHeightBox.w < 0.5) return 1.0;
    vec3 p = vec3(wp.x, -wp.z, wp.y) + vec3(wn.x, -wn.z, wn.y) * 0.22;
    if (uCutOn > 0.5 && p.x > uCut.x && p.x < uCut.z && p.y > uCut.y && p.y < uCut.w) return 1.0;
    vec2 uv = (p.xy - p.z * uSunK - uHeightBox.xy) * uHeightBox.z;
    if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 1.0;
    float h0 = texture2D(uSunHeight, uv).r * uHeightRange;
    float r = clamp((h0 - p.z) * 0.05, 0.25, 2.5) * uHeightBox.z;
    float v = smoothstep(-0.3, 0.3, p.z + 0.35 - h0);
    v += smoothstep(-0.3, 0.3, p.z + 0.35 - texture2D(uSunHeight, uv + vec2(r, r * 0.4)).r * uHeightRange);
    v += smoothstep(-0.3, 0.3, p.z + 0.35 - texture2D(uSunHeight, uv + vec2(-r * 0.4, r)).r * uHeightRange);
    v += smoothstep(-0.3, 0.3, p.z + 0.35 - texture2D(uSunHeight, uv + vec2(-r, -r * 0.4)).r * uHeightRange);
    v += smoothstep(-0.3, 0.3, p.z + 0.35 - texture2D(uSunHeight, uv + vec2(r * 0.4, -r)).r * uHeightRange);
    return v * 0.2;
  }
  // The ground map read through a cubic B-spline (four bilinear taps), so its
  // quarter-metre texels give smooth curves close up instead of steps.
  vec2 groundCubic(vec2 uv) {
    vec2 ts = vec2(textureSize(uGround, 0));
    vec2 st = uv * ts - 0.5;
    vec2 i = floor(st), f = st - i, f2 = f * f, f3 = f2 * f;
    vec2 w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0, w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
    vec2 w2 = (1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3) / 6.0, w3 = f3 / 6.0;
    vec2 g0 = w0 + w1, g1 = w2 + w3;
    vec2 p0 = (i - 0.5 + w1 / g0) / ts, p1 = (i + 1.5 + w3 / g1) / ts;
    return g0.y * (g0.x * texture2D(uGround, p0).rg + g1.x * texture2D(uGround, vec2(p1.x, p0.y)).rg)
         + g1.y * (g0.x * texture2D(uGround, vec2(p0.x, p1.y)).rg + g1.x * texture2D(uGround, p1).rg);
  }
  // The ground map at a world point: sun, sky, and how far inside it (it fades out at its edges).
  vec3 groundLight(vec3 wp) {
    vec2 uv = (vec2(wp.x, -wp.z) - uGroundBox.xy) * uGroundBox.z;
    vec2 e = min(uv, 1.0 - uv);
    float inside = uGroundBox.w * smoothstep(0.0, 0.06, min(e.x, e.y));
    vec2 baked = groundCubic(clamp(uv, 0.0, 1.0));
    // The bake's sun is 3.5 degrees wide (soft, in the house style), which close
    // up smears a shadow's edge over metres; where a texel spans more than a
    // pixel or so, pull the edge in towards a real sun's.
    float texels = max(fwidth(uv.x), fwidth(uv.y)) * float(textureSize(uGround, 0).x);
    baked.r = mix(baked.r, smoothstep(0.28, 0.72, baked.r), 1.0 - smoothstep(0.8, 3.0, texels));
    return vec3(mix(vec2(1.0), baked, inside), inside);
  }`;

const SUN: Record<Exclude<BakedMode, "none">, string> = {
  atlas: /* glsl */ `mix(1.0, dot(texture2D(uTowerSun, vAoMapUv).rgb, uTowerMask), uTowerReady)`,
  ground: /* glsl */ `(bakedGround.z > 0.99 ? bakedGround.r : mix(sunFromHeight(vWorldPos, normalize(vWorldNormal)), bakedGround.r, bakedGround.z))`,
  height: /* glsl */ `sunFromHeight(vWorldPos, normalize(vWorldNormal))`,
};

const LIGHTS = ShaderChunk.lights_fragment_begin.replace(
  "getDirectionalLightInfo( directionalLight, directLight );",
  "getDirectionalLightInfo( directionalLight, directLight );\n\t\tdirectLight.color *= bakedSun;",
);
const AO_ATLAS = ShaderChunk.aomap_fragment.replace("texture2D( aoMap, vAoMapUv ).r", "dot( texture2D( aoMap, vAoMapUv ).rgb, uTowerMask )");

/** Lights `mat` by the baked maps (see above). For "atlas" the material must
 *  carry the model's occlusion map (its UV channel is kept, the map is swapped
 *  for the sky atlas); `tower` picks the channel (null: podium and site, as A). */
export function bakeLight(mat: Material, mode: BakedMode, tower: string | null = null, atlasChannel?: number) {
  if (mat.userData.baked) return;
  mat.userData.baked = mode;
  if (mode === "none") return;
  const std = mat as MeshStandardMaterial;
  const mask = new Vector3(tower === "B" ? 0 : tower === "C" ? 0 : 1, tower === "B" ? 1 : 0, tower === "C" ? 1 : 0);
  if (mode === "atlas") {
    loadBaked();
    if (!std.aoMap && atlasChannel !== undefined) {
      // The model came without its occlusion map: a white stand-in until the sky atlas arrives.
      std.aoMap = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
      std.aoMap.channel = atlasChannel;
      std.aoMap.needsUpdate = true;
    }
    if (!std.aoMap) mode = "height";
    else if (towerSky) useSky(std);
    else waitingForSky.add(std);
  }
  if (mode === "ground") std.aoMap = null;   // the ground map's own sky term takes its place
  const prior = mat.onBeforeCompile;
  const priorKey = mat.customProgramCacheKey;
  const m = mode;
  mat.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms, renderer) => {
    prior.call(mat, shader, renderer);
    Object.assign(shader.uniforms, BAKED, { uTowerMask: { value: mask } });
    withWorldPosition(shader);
    let fs = shader.fragmentShader.replace("#include <common>", `#include <common>\n${PARS}`);
    const sky = m === "ground" ? "vec3 bakedGround = groundLight(vWorldPos);\n" : "";
    fs = fs.replace("#include <lights_fragment_begin>",
      `${sky}float bakedSun = mix(1.0, clamp(${SUN[m]}, 0.0, 1.0), uBakedDay);\n${LIGHTS}`);
    if (m === "atlas") fs = fs.replace("#include <aomap_fragment>", AO_ATLAS);
    if (m === "ground") {
      fs = fs.replace("#include <aomap_fragment>", `#include <aomap_fragment>
        reflectedLight.indirectDiffuse *= bakedGround.g;
        reflectedLight.indirectSpecular *= mix(1.0, bakedGround.g, 0.6);`);
    }
    shader.fragmentShader = fs;
  };
  mat.customProgramCacheKey = () => `${priorKey.call(mat)}|baked-${m}`;
  mat.needsUpdate = true;
}

/** vWorldPos and vWorldNormal in the fragment shader, unless an earlier patch
 *  (surfaces.ts, roomLight.ts, the interiors' own) already passes them. */
function withWorldPosition(shader: WebGLProgramParametersWithUniforms) {
  if (shader.vertexShader.includes("vWorldNormal") && shader.fragmentShader.includes("vWorldNormal")) return;
  if (!shader.fragmentShader.includes("float h21(")) {
    worldVaryings(shader);
    return;
  }
  // The noise helpers are there already (without the varyings): add only these.
  const decl = "varying vec3 vWorldPos;\nvarying vec3 vWorldNormal;";
  shader.vertexShader = shader.vertexShader.replace("#include <common>", `#include <common>\n${decl}`)
    .replace("#include <project_vertex>", `#include <project_vertex>
      #ifdef USE_INSTANCING
        vWorldPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
      #else
        vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
      #endif`);
  shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>\n${decl}`);
}

const LIT = (m: Material) => (m as MeshStandardMaterial).isMeshStandardMaterial ||
  (m as unknown as { isMeshLambertMaterial?: boolean }).isMeshLambertMaterial ||
  (m as unknown as { isMeshPhongMaterial?: boolean }).isMeshPhongMaterial;

/** Gives every lit material under `root` not yet set up the height-map shadows
 *  (materials lit by their room are left: roomLight.ts handles the sun there).
 *  Returns true if any material changed. */
export function bakeLightAll(root: Object3D, skip: (m: Material) => boolean): boolean {
  let changed = false;
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (!m || m.userData.baked || !LIT(m)) continue;
      if (skip(m)) {
        m.userData.baked = "none";
        continue;
      }
      bakeLight(m, "height");
      changed = true;
    }
  });
  return changed;
}
