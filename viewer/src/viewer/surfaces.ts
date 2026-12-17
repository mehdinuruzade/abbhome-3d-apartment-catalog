import type { MeshStandardMaterial, WebGLProgramParametersWithUniforms } from "three";

// Surface detail for the new building's materials, painted in their shaders
// from world position (the model's own surfaces carry no texture coordinates):
// stone cladding panels with joints, wood grain, worn metal, and rooms behind
// the glass with curtains and blinds that light up at night.

// 0 by day, 1 at night: drives the lit windows of the new building's glass.
export const NIGHT = { value: 0 };

/** Hashes, value noise and a surface's own coordinates, for fragment shaders. */
export const NOISE_FNS = /* glsl */ `
  float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float h31(vec3 c) { return fract(sin(dot(c, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y);
  }
  // A surface's own coordinates in metres: along and up on walls, plan on flat faces.
  vec2 surfaceUv(vec3 p, vec3 n) {
    vec3 a = abs(n);
    return a.y > max(a.x, a.z) ? p.xz : (a.x > a.z ? p.zy : p.xy);
  }`;
const NOISE = `varying vec3 vWorldPos;\nvarying vec3 vWorldNormal;\n${NOISE_FNS}`;

/** World position and normal for the fragment shader (through the instance
 *  matrix on instanced meshes), and the noise helpers. */
export function worldVaryings(shader: WebGLProgramParametersWithUniforms) {
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", "#include <common>\nvarying vec3 vWorldPos;\nvarying vec3 vWorldNormal;")
    .replace("#include <project_vertex>", `#include <project_vertex>
      #ifdef USE_INSTANCING
        vWorldPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
      #else
        vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
      #endif`);
  shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>\n${NOISE}`);
}

/** Per-material colour changes, run after the base colour is read; `st` is
 *  the surface position in metres. */
const DETAIL: Record<string, string> = {
  // Cladding in 1.2 x 0.6 m panels, each a shade off the next, with joints
  // that fade out once they get finer than a pixel.
  stone: /* glsl */ `
    vec2 cell = st / vec2(1.2, 0.6);
    vec2 g = fract(cell);
    float d = min(min(g.x, 1.0 - g.x) * 1.2, min(g.y, 1.0 - g.y) * 0.6);
    float w = fwidth(d);
    float joint = (1.0 - smoothstep(0.004, 0.012 + w, d)) * (1.0 - smoothstep(0.01, 0.04, w));
    diffuseColor.rgb *= (1.0 + (h21(floor(cell)) - 0.5) * 0.08 + (vnoise(st * 3.0) - 0.5) * 0.06) * (1.0 - 0.16 * joint);`,
  wood: /* glsl */ `
    float grain = vnoise(vec2(st.x * 14.0, st.y * 0.7)) * 0.6 + vnoise(vec2(st.x * 45.0, st.y * 2.0)) * 0.4;
    diffuseColor.rgb *= 0.86 + 0.26 * grain;`,
  metal: /* glsl */ `
    diffuseColor.rgb *= 0.93 + 0.12 * vnoise(st * vec2(2.0, 18.0));`,
};
DETAIL.wood_dark = DETAIL.wood;
DETAIL.fascia = DETAIL.wood;
DETAIL.frame = DETAIL.louver = DETAIL.railing = DETAIL.metal;

export const DETAILED = new Set(Object.keys(DETAIL));

/** Panels, grain or wear on one of the building's materials, and a little
 *  roughness variation so light doesn't sit evenly on it. */
export function addSurfaceDetail(mat: MeshStandardMaterial) {
  const detail = DETAIL[mat.name];
  // At night, uplighters on the slab under each tower's two-storey crown wash
  // its stone and wood with warm light: one fitting at the foot of each pier,
  // its beam a scallop that widens and fades as it climbs, so the crown glows
  // at its foot and darkens towards the roof instead of going flat white.
  const wash = mat.name === "stone" || mat.name === "wood" || mat.name === "wood_dark";
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = NIGHT;
    worldVaryings(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uNight;")
      .replace("#include <color_fragment>", `#include <color_fragment>
        vec2 st = surfaceUv(vWorldPos, normalize(vWorldNormal));
        ${detail}`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        ${wash ? `if (uNight > 0.0 && abs(vWorldNormal.y) < 0.3) {
          float dy = vWorldPos.y - 42.0;                                       // above the fittings
          float on = smoothstep(0.0, 0.3, dy) * (1.0 - smoothstep(8.6, 9.8, dy));
          float dx = abs(fract(st.x / 3.4) - 0.5) * 3.4;                       // from the nearest fitting
          float beam = 1.0 - smoothstep(0.0, 0.3 + 0.45 * dy, dx);
          float fall = exp(-dy / 3.0);
          totalEmissiveRadiance += uNight * vec3(1.0, 0.76, 0.5) * diffuseColor.rgb * on * fall * (0.18 + 0.82 * beam * beam) * 0.85;
        }` : ""}`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor * (0.88 + 0.24 * vnoise(st * 1.7 + 5.0)), 0.04, 1.0);`);
  };
  mat.customProgramCacheKey = () => `surface-${mat.name}-lit`;
}

/** Rooms behind the glass, worked out per window bay and floor from a hash of
 *  its position: dark by day with curtains drawn to the sides or blinds part
 *  way down, a lit room in some bays at night (dimmer through the curtains),
 *  and the ground-floor shops lit at all hours. */
export function addRoomsBehindGlass(mat: MeshStandardMaterial) {
  mat.metalness = 0;          // the reflectance is set below, as coated glass
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = NIGHT;
    worldVaryings(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uNight;")
      .replace("#include <color_fragment>", `#include <color_fragment>
        vec3 n = normalize(vWorldNormal);
        float along = abs(n.x) > abs(n.z) ? vWorldPos.z : vWorldPos.x;
        vec3 bay = vec3(floor(vWorldPos.x / 3.4), floor((vWorldPos.y - 5.775) / 3.3), floor(vWorldPos.z / 3.4));
        vec2 f = vec2(fract(along / 3.4), fract((vWorldPos.y - 5.775) / 3.3));
        float h1 = h31(bay), h2 = h31(bay + 3.1), h3 = h31(bay + 5.7);
        bool shop = vWorldPos.y < 5.6;
        // Interior mapping: the eye ray continues into a 3.4 x 3.3 x 4 m room box
        // behind each bay and picks up its back wall, side walls, floor or ceiling.
        vec3 into = -n * sign(dot(n, cameraPosition - vWorldPos));   // away from the viewer, into the building
        vec3 alongAxis = abs(n.x) > abs(n.z) ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
        vec3 ray = normalize(vWorldPos - cameraPosition);
        vec3 d = vec3(dot(ray, alongAxis), ray.y, max(dot(ray, into), 1e-3));
        vec3 q = vec3(f.x * 3.4, f.y * 3.3, 0.0);
        float tu = d.x > 0.0 ? (3.4 - q.x) / d.x : (d.x < 0.0 ? -q.x / d.x : 1e4);
        float tv = d.y > 0.0 ? (2.9 - q.y) / d.y : (d.y < 0.0 ? -q.y / d.y : 1e4);
        float tw = 4.0 / d.z;
        float t = min(min(tu, tv), tw);
        vec3 hitp = q + d * t;
        vec3 wallTone = mix(vec3(0.86, 0.82, 0.74), vec3(0.78, 0.8, 0.82), h2);
        vec3 roomCol = t == tw ? wallTone * (0.9 + 0.1 * step(0.5, fract(hitp.x / 1.7 + h1)))   // back wall
          : t == tu ? wallTone * 0.8                                                               // side walls
          : d.y < 0.0 ? mix(vec3(0.55, 0.4, 0.27), vec3(0.7, 0.66, 0.6), h3) * (0.9 + 0.1 * sin(hitp.x * 18.0))   // floor
          : vec3(0.92, 0.91, 0.88);                                                                // ceiling
        roomCol *= 1.0 - 0.45 * clamp(hitp.z / 4.0, 0.0, 1.0);        // deeper is darker
        vec3 room = roomCol * (0.09 + 0.06 * h3);                         // by day, dim behind the glass
        float left = h2 < 0.55 ? 0.1 + 0.25 * h3 : 0.0;
        float right = h2 > 0.3 ? 0.08 + 0.22 * h1 : 0.0;
        float curtain = shop ? 0.0 : max(step(f.x, left), step(1.0 - right, f.x));
        vec3 fabric = mix(vec3(0.8, 0.76, 0.68), vec3(0.6, 0.62, 0.65), h3) * (0.86 + 0.14 * sin(f.x * 95.0));
        float blind = shop ? 0.0 : step(0.62, h3) * step(1.0 - (0.15 + 0.5 * h1), f.y);
        vec3 slats = vec3(0.84, 0.82, 0.78) * (0.82 + 0.18 * step(0.5, fract(f.y * 40.0)));
        vec3 inside = shop ? vec3(0.32, 0.3, 0.27) : mix(mix(room, fabric, curtain), slats, blind);
        diffuseColor.rgb = inside;`)
      // Solar-control double glazing: about 16% reflected head-on (plain glass is 4%).
      .replace("#include <lights_physical_fragment>", `#include <lights_physical_fragment>
        material.specularColor = vec3(0.16);`)
      // What each pane reflects. Looking down at it, the sky map only holds an
      // even haze below the horizon, so every window came out the same grey;
      // a real one shows the ground and the buildings across from it, lit or
      // in shade, and no two panes sit quite flat. So: below the horizon, the
      // tones of the street and the facades opposite, drifting across groups of
      // windows as a reflected building or tree would, a little brighter towards
      // each pane's top; above it, the sky. Each pane a shade off the next.
      .replace("#include <lights_fragment_maps>", `#include <lights_fragment_maps>
        {
          vec3 rW = reflect(normalize(vWorldPos - cameraPosition), n);
          float across = mix(h31(bay + 11.3), vnoise(vec2(along * 0.11, vWorldPos.y * 0.07) + 3.0), 0.65);
          vec3 opposite = mix(vec3(0.09, 0.1, 0.09), vec3(0.66, 0.63, 0.58), smoothstep(0.2, 0.8, across)) * (0.8 + 0.4 * f.y);
          radiance = mix(radiance, opposite * (1.0 - 0.93 * uNight), smoothstep(0.02, -0.12, rW.y));
          // About as bright as the dim room behind, the facade's occlusion taken off.
          radiance = min(radiance * 2.6 * (0.7 + 0.6 * h31(bay + 2.3)), vec3(1.6));
        }`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        if (uNight > 0.0) {
          vec3 warm = mix(vec3(1.0, 0.58, 0.28), vec3(1.0, 0.8, 0.56), h31(bay + 7.0));
          vec3 light = shop ? vec3(0.95, 0.9, 0.8) * 2.4
            : warm * step(0.45, h1) * (1.1 + h1) * mix(1.25 * roomCol, vec3(0.55), max(curtain, blind));
          totalEmissiveRadiance += uNight * light;
        }`);
  };
  mat.customProgramCacheKey = () => "glass-rooms-mapped-coated";
}

/** Wear on the site's surfaces, run after their tiling texture (p: plan
 *  position in metres): patchy dry grass and dirt on bare ground, repair
 *  patches on asphalt, dry and lush spots on lawns, stains on paving. */
const GROUND: Record<string, string> = {
  ground: /* glsl */ `
    float patches = vnoise(p * 0.06) * 0.6 + vnoise(p * 0.21) * 0.4;
    diffuseColor.rgb *= mix(vec3(1.0), vec3(0.8, 0.96, 0.62), smoothstep(0.5, 0.68, patches)) * (0.9 + 0.2 * vnoise(p * 0.5));`,
  asphalt: /* glsl */ `
    vec2 cell = floor(p / 7.0), g = fract(p / 7.0);
    float repair = step(0.8, h21(cell)) * step(0.15, g.x) * step(g.x, 0.65) * step(0.3, g.y) * step(g.y, 0.62);
    diffuseColor.rgb *= (0.9 + 0.16 * vnoise(p * 0.08)) * (1.0 - 0.22 * repair) * (0.96 + 0.08 * vnoise(p * 1.7));`,
  // Lawns: dry and lush spots, and on the project's own lawns (its plot)
  // mown stripes 1.5 m wide, east-west.
  grass: /* glsl */ `
    diffuseColor.rgb *= mix(vec3(1.0), vec3(1.15, 1.06, 0.68), smoothstep(0.55, 0.78, vnoise(p * 0.15))) * (0.88 + 0.22 * vnoise(p * 0.7));
    float plot = step(-17.0, p.x) * step(p.x, 113.0) * step(-83.0, p.y) * step(p.y, 12.4);
    float mown = smoothstep(0.35, 0.65, abs(fract(-p.y / 3.0) * 2.0 - 1.0) + 0.06 * vnoise(p * 2.0));
    diffuseColor.rgb *= 1.0 + plot * (mown - 0.5) * 0.14;`,
  paving: /* glsl */ `diffuseColor.rgb *= 0.93 + 0.1 * vnoise(p * 0.4);`,
};
GROUND.footpath = GROUND.paving;
GROUND.curb = GROUND.paving;

export const WORN = new Set(Object.keys(GROUND));

export function addGroundWear(mat: MeshStandardMaterial) {
  const wear = GROUND[mat.name];
  mat.onBeforeCompile = (shader) => {
    worldVaryings(shader);
    shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", `#include <map_fragment>
      vec2 p = vWorldPos.xz;
      ${wear}`);
  };
  mat.customProgramCacheKey = () => `ground-${mat.name}`;
}

/** Weathering on the neighbours' walls, over their window texture: grime
 *  rising from the pavement, faint rain streaks, and uneven paint. */
export function addWeathering(mat: MeshStandardMaterial, tiles: [number, number]) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTiles = { value: tiles };
    worldVaryings(shader);
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nuniform vec2 uTiles;")
      .replace("#include <map_fragment>", `#include <map_fragment>
      vec3 wn = normalize(vWorldNormal);
      if (abs(wn.y) < 0.5) {
        float along = abs(wn.x) > abs(wn.z) ? vWorldPos.z : vWorldPos.x;
        float grime = mix(0.74, 1.0, smoothstep(0.0, 2.6, vWorldPos.y));
        float streaks = 1.0 - 0.08 * smoothstep(0.55, 0.9, vnoise(vec2(along * 1.4, vWorldPos.y * 0.04)));
        diffuseColor.rgb *= grime * streaks * (0.95 + 0.1 * vnoise(vec2(along, vWorldPos.y) * 0.07));
        // Precast panels: a joint between every window bay and every floor
        // (the edges of the window texture's tiles), fading out with distance.
        vec2 cell = vMapUv * uTiles;
        vec2 g = abs(fract(cell + 0.5) - 0.5), px = fwidth(cell);
        float joint = max(1.0 - smoothstep(px.x, px.x * 2.0 + 0.012, g.x), 1.0 - smoothstep(px.y, px.y * 2.0 + 0.012, g.y));
        diffuseColor.rgb *= 1.0 - 0.2 * joint * (1.0 - smoothstep(0.04, 0.14, max(px.x, px.y)));
      }`);
  };
  mat.customProgramCacheKey = () => "context-weathered-panels";
}

export const FOLIAGE = new Set(["hedge", "foliage", "foliage_dark"]);

/** The model's hedges and planted foliage: leaves in clumps, as on the trees. */
export function addFoliage(mat: MeshStandardMaterial) {
  mat.onBeforeCompile = (shader) => {
    worldVaryings(shader);
    shader.fragmentShader = shader.fragmentShader.replace("#include <color_fragment>", `#include <color_fragment>
      float clump = vnoise(vWorldPos.xz * 2.2 + vWorldPos.y * 1.7) * 0.6 + vnoise(vWorldPos.xz * 6.0 - vWorldPos.y * 3.0) * 0.4;
      diffuseColor.rgb *= mix(vec3(0.72, 0.78, 0.74), vec3(1.15, 1.12, 0.9), clump);`);
  };
  mat.customProgramCacheKey = () => "foliage-clumped";
}
