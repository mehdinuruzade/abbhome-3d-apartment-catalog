import { Vector3, Vector4, type Material, type MeshStandardMaterial, type WebGLProgramParametersWithUniforms } from "three";
import { worldVaryings } from "./surfaces";

// Light inside the apartment, worked out in the materials' shaders rather than
// with scene lights: daylight from each window as a soft area light (the exact
// form factor of the window's rectangle, so it falls off across the room as
// real window light does), a bounce term per room, darkened corners where
// walls meet the floor and ceiling, and the lamps at night. A fragment is lit
// only by the windows and lamps of the room it faces, so light never leaks
// through a wall. The sun's own patches on the floor come from the scene's
// directional light, kept only where its ray leaves through one of the room's
// windows (there is no shadow map).
//
// Shared uniforms: one apartment is shown at a time, so one set serves every
// interior material.

export const MAX_RECTS = 24;
export const MAX_WINDOWS = 16;
export const MAX_LAMPS = 24;
export const MAX_ROOMS = 12;

const v4 = (n: number) => Array.from({ length: n }, () => new Vector4());
const v3 = (n: number) => Array.from({ length: n }, () => new Vector3());

export const ROOM_UNIFORMS = {
  uRects: { value: v4(MAX_RECTS) },          // plan x0, y0, x1, y1
  uRectEdge: { value: v4(MAX_RECTS) },       // 1 where the S, N, W, E edge is a wall
  uRectRoom: { value: new Float32Array(MAX_RECTS).fill(-1) },
  uNumRects: { value: 0 },
  uWin: { value: v3(MAX_WINDOWS * 4) },      // world corners, wound to face into the room
  uWinRoom: { value: new Float32Array(MAX_WINDOWS).fill(-1) },
  uNumWin: { value: 0 },
  uLamp: { value: v4(MAX_LAMPS) },           // world position, power
  uLampRoom: { value: new Float32Array(MAX_LAMPS).fill(-1) },
  uNumLamp: { value: 0 },
  uRoomAmb: { value: v3(MAX_ROOMS) },        // bounce light per room (linear RGB)
  uFloorY: { value: 0 },
  uCeilH: { value: 2.75 },
  uSky: { value: new Vector3(1, 1, 1) },     // radiance of a window (linear RGB)
  uLampColor: { value: new Vector3(1, 0.8, 0.6) },
  uAO: { value: 0.5 },
  uOut: { value: new Vector3() },             // fill on faces outside every room (the dollhouse's outer walls)
};

const CHUNK = /* glsl */ `
  uniform vec4 uRects[${MAX_RECTS}];
  uniform vec4 uRectEdge[${MAX_RECTS}];
  uniform float uRectRoom[${MAX_RECTS}];
  uniform int uNumRects;
  uniform vec3 uWin[${MAX_WINDOWS * 4}];
  uniform float uWinRoom[${MAX_WINDOWS}];
  uniform int uNumWin;
  uniform vec4 uLamp[${MAX_LAMPS}];
  uniform float uLampRoom[${MAX_LAMPS}];
  uniform int uNumLamp;
  uniform vec3 uRoomAmb[${MAX_ROOMS}];
  uniform float uFloorY;
  uniform float uCeilH;
  uniform vec3 uSky;
  uniform vec3 uLampColor;
  uniform float uAO;
  uniform vec3 uOut;
  float edgeFF(vec3 a, vec3 b, vec3 n) {
    float c = clamp(dot(a, b), -0.9999, 0.9999);
    vec3 x = cross(a, b);
    return acos(c) * dot(n, x / max(length(x), 1e-6));
  }
  // Lambert's form factor of a quad seen from p with normal n (corners wound away from p).
  float quadFF(vec3 p, vec3 n, vec3 a, vec3 b, vec3 c, vec3 d) {
    vec3 A = normalize(a - p), B = normalize(b - p), C = normalize(c - p), D = normalize(d - p);
    return max(0.0, (edgeFF(A, B, n) + edgeFF(B, C, n) + edgeFF(C, D, n) + edgeFF(D, A, n)) / 6.2831853);
  }`;

const APPLY = /* glsl */ `
  {
    vec3 gN = normalize(vWorldNormal);
    vec3 wN = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
    vec2 q = vec2(vWorldPos.x, -vWorldPos.z) + vec2(gN.x, -gN.z) * 0.07;
    int room = -1;
    vec4 R = vec4(0.0), E = vec4(0.0);
    for (int i = 0; i < ${MAX_RECTS}; i++) {
      if (i >= uNumRects) break;
      vec4 r = uRects[i];
      if (q.x > r.x && q.x < r.z && q.y > r.y && q.y < r.w) { room = int(uRectRoom[i]); R = r; E = uRectEdge[i]; break; }
    }
    if (room >= 0) {
      float h = vWorldPos.y - uFloorY;
      // Distance to the walls (only real ones), less the wall's half thickness.
      float dx = min(mix(9.0, q.x - R.x, E.z), mix(9.0, R.z - q.x, E.w)) - 0.12;
      float dy = min(mix(9.0, q.y - R.y, E.x), mix(9.0, R.w - q.y, E.y)) - 0.12;
      float dw = max(min(dx, dy), 0.0);
      float nearWall = 1.0 - smoothstep(0.0, 0.45, dw);
      float nearFloor = 1.0 - smoothstep(0.0, 0.45, h);
      float nearCeil = 1.0 - smoothstep(0.0, 0.35, uCeilH - h);
      float corner = (1.0 - smoothstep(0.0, 0.4, max(dx, 0.0))) * (1.0 - smoothstep(0.0, 0.4, max(dy, 0.0)));
      float occ = 1.0 - uAO * clamp(max(max(nearWall * nearFloor, nearWall * nearCeil * 0.8), corner * 0.7), 0.0, 1.0);
      float ff = 0.0;
      for (int k = 0; k < ${MAX_WINDOWS}; k++) {
        if (k >= uNumWin) break;
        if (int(uWinRoom[k]) != room) continue;
        ff += quadFF(vWorldPos, wN, uWin[k * 4], uWin[k * 4 + 1], uWin[k * 4 + 2], uWin[k * 4 + 3]);
      }
      vec3 lamp = vec3(0.0);
      for (int k = 0; k < ${MAX_LAMPS}; k++) {
        if (k >= uNumLamp) break;
        if (int(uLampRoom[k]) != room) continue;
        vec3 L = uLamp[k].xyz - vWorldPos;
        float d2 = dot(L, L);
        lamp += uLamp[k].w * (0.25 + 0.75 * max(dot(wN, L * inversesqrt(d2)), 0.0)) / (d2 + 0.35);
      }
      // The sun (or moon) only where its ray from here leaves through one of
      // the room's windows: there is no shadow map to stop it at the walls.
      #if NUM_DIR_LIGHTS > 0
        vec3 sunW = normalize((vec4(directionalLights[0].direction, 0.0) * viewMatrix).xyz);
        float sunPatch = 0.0;
        for (int k = 0; k < ${MAX_WINDOWS}; k++) {
          if (k >= uNumWin) break;
          if (int(uWinRoom[k]) != room) continue;
          vec3 wa = uWin[k * 4], ab = uWin[k * 4 + 1] - wa, ad = uWin[k * 4 + 3] - wa;
          vec3 wn = cross(ab, ad);
          float facing = dot(sunW, wn);
          if (abs(facing) < 1e-5) continue;
          float wt = dot(wa - vWorldPos, wn) / facing;
          if (wt <= 0.0) continue;
          vec3 wq = vWorldPos + sunW * wt - wa;
          float wu = dot(wq, ab) / dot(ab, ab), wv = dot(wq, ad) / dot(ad, ad);
          float lu = length(ab), lv = length(ad);
          sunPatch = max(sunPatch, smoothstep(0.0, 0.06, min(wu, 1.0 - wu) * lu) * smoothstep(0.0, 0.06, min(wv, 1.0 - wv) * lv));
        }
        reflectedLight.directDiffuse *= sunPatch;
        reflectedLight.directSpecular *= sunPatch;
      #endif
      vec3 add = (uSky * ff + uLampColor * lamp + uRoomAmb[room]) * occ;
      reflectedLight.indirectDiffuse += material.diffuseColor * add;
      reflectedLight.indirectSpecular *= mix(0.55, 1.0, occ);
    } else reflectedLight.indirectDiffuse += material.diffuseColor * uOut;
  }`;

/** Lights a material by the room it faces (see above); `extra` runs after
 *  the colour is read (surface detail), with st, the surface's metres. */
export function roomLit<T extends MeshStandardMaterial>(m: T, extra?: string): T {
  const prior = m.onBeforeCompile;
  m.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms, renderer) => {
    prior?.call(m, shader, renderer);
    Object.assign(shader.uniforms, ROOM_UNIFORMS);
    if (!shader.vertexShader.includes("vWorldNormal")) worldVaryings(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${CHUNK}`)
      .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>\n${APPLY}`);
    if (extra) {
      shader.fragmentShader = shader.fragmentShader.replace("#include <color_fragment>", `#include <color_fragment>
        vec2 st = surfaceUv(vWorldPos, normalize(vWorldNormal));
        ${extra}`);
    }
  };
  // Three already keys the program by lights, instancing, map types and
  // material features. Only the injected code distinguishes these variants.
  m.customProgramCacheKey = () => `room-${extra ?? ""}`;
  return m;
}

export const isRoomLit = (m: Material) => m.customProgramCacheKey?.().startsWith("room-") ?? false;
