import { Suspense, useEffect, useMemo, useRef } from "react";
import { useFrame, useLoader, useThree } from "@react-three/fiber";
import { Environment, Stars } from "@react-three/drei";
import {
  BackSide, Color, DirectionalLight, type Fog, HemisphereLight, LinearFilter, MathUtils, Mesh, Object3D, RepeatWrapping,
  ShaderMaterial, SRGBColorSpace, type Texture, TextureLoader, Vector3,
} from "three";
import type { Site } from "../catalog/types";
import { SUN_STUDY } from "../sun/study";
import { SKY_URL } from "./assets";
import { toWorld } from "./coords";

// Sky, sun or moon, clouds, the reflections they give, fog and exposure, for
// day and for night. By day the sky is a photographed one (Poly Haven's
// kloofendal_48d_partly_cloudy_puresky HDRI, CC0, made into web/env/sky.jpg by
// blender/export_sky.py), turned so its sun stands where the scene's sun is; the
// glass and paint reflect the same sky. The night sky is generated.

export type TimeOfDay = "day" | "night";

const CENTRE = toWorld(17.3, 13.5, 0);
const MOON = { bearing: 135, elevation: 12 };    // true bearing: rising in the south-east, lighting the front, low enough to be in view

/** World direction towards a body at a true compass bearing and elevation. */
function towards(site: Site, bearing: number, elevation: number, out = new Vector3()) {
  const a = MathUtils.degToRad(bearing - site.north_bearing);
  const e = MathUtils.degToRad(elevation);
  return out.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)).normalize();   // toWorld, in place
}

// Sunlight by the sun's height: dim and warm near the horizon, full and pale
// from 30° up.
const LOW_SUN = new Color("#ffad66"), HIGH_SUN = new Color("#fff0da");
// Only a faint tint of air over the far city: nothing near is hazed.
const DAY_FOG = new Color("#cad7e2"), DUSK_FOG = new Color("#e2b79c");

/** `study`: the sun stands where the sun study puts it (SUN_STUDY) instead of
 *  at the site's usual afternoon position. */
export function Atmosphere({ site, time, lowPower, study = false }:
  { site: Site; time: TimeOfDay; lowPower: boolean; study?: boolean }) {
  const night = time === "night";
  const usual = useMemo(() => towards(site, site.sun.bearing, site.sun.elevation), [site]);
  const sun = useMemo(() => usual.clone(), [usual]);       // moved in place when the study runs
  const moon = useMemo(() => towards(site, MOON.bearing, MOON.elevation), [site]);
  const light = night ? moon : sun;
  const target = useMemo(() => {
    const o = new Object3D();
    o.position.copy(CENTRE);
    return o;
  }, []);
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    gl.toneMappingExposure = night ? 1.35 : 1.0;
  }, [gl, night]);
  const sunRef = useRef<DirectionalLight>(null!);
  const skyRef = useRef<HemisphereLight>(null!);
  const scene = useThree((s) => s.scene);
  useFrame(() => {
    if (night) return;
    const l = sunRef.current, h = skyRef.current;
    const fog = scene.fog as Fog | null;
    if (!study) {
      fog?.color.copy(DAY_FOG);
      if (!sun.equals(usual)) {
        sun.copy(usual);
        l.intensity = 3.4;
        l.color.copy(HIGH_SUN);
        h.intensity = 0.2;
      }
      return;
    }
    const e = SUN_STUDY.elevation;
    towards(site, SUN_STUDY.azimuth, Math.max(e, 0.5), sun);
    const up = MathUtils.smoothstep(e, -1, 10);
    // The haze on the horizon warms as the sun goes down (and the sky with it, in DAY_SKY).
    fog?.color.copy(DAY_FOG).lerp(DUSK_FOG, 0.75 * (1 - MathUtils.smoothstep(e, 0, 18)));
    l.intensity = 0.15 + 3.25 * up;
    l.color.copy(LOW_SUN).lerp(HIGH_SUN, MathUtils.smoothstep(e, 2, 30));
    h.intensity = 0.08 + 0.12 * up;
  });

  return (
    <>
      <fog key={`fog-${time}`} attach="fog" args={night ? ["#0b111c", 260, 1500] : ["#cad7e2", 900, 6000]} />
      <hemisphereLight ref={skyRef} args={night ? ["#33435f", "#14120f", 0.25] : ["#d4e2f0", "#7a7462", 0.2]} />
      <primitive object={target} />
      {/* No shadow map: the day's shadows are baked (baked.ts), the moon casts none. */}
      <directionalLight ref={sunRef} position={light.clone().multiplyScalar(240).add(CENTRE)} target={target}
        intensity={night ? 0.5 : 3.4} color={night ? "#a6b9e6" : "#fff0da"} />

      {night ? (
        <>
          <SkyDome night body={moon} />
          <Stars radius={1600} depth={700} count={lowPower ? 2500 : 6000} factor={70} saturation={0} fade speed={0} />
          <Clouds light={light} night />
          {/* The sky rendered once into the environment that glass and paint reflect. */}
          <Environment key="env-night" frames={1} resolution={256} near={1} far={12000} environmentIntensity={0.55}>
            <SkyDome night body={moon} />
          </Environment>
        </>
      ) : (
        <Suspense fallback={<SkyDome night={false} body={sun} />}>
          <DaySky sun={sun} />
        </Suspense>
      )}
    </>
  );
}

// -------------------------------------------------------------------- sky --

const DOME_VERTEX = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

/** The photographed sky (or, while it loads, a painted blue one), turned so
 *  its sun faces the scene's sun, with the haze of the horizon below it. */
const DAY_SKY = /* glsl */ `
  uniform vec3 uBody;
  uniform sampler2D uSky;
  uniform float uHasSky;
  varying vec3 vDir;
  const float PI = 3.141592653589793;
  void main() {
    vec3 d = normalize(vDir);
    float h = max(d.y, 0.0);
    vec3 b = normalize(uBody);
    float s = max(dot(d, b), 0.0);
    vec3 horizon = vec3(0.70, 0.77, 0.85);
    vec3 col = mix(horizon, vec3(0.16, 0.34, 0.66), pow(smoothstep(0.0, 0.9, h), 0.6));
    if (uHasSky > 0.5) {
      // Image column 0.5 holds the photo's sun: put it at the scene sun's azimuth.
      float az = atan(d.x, -d.z) - atan(b.x, -b.z);
      vec2 uv = vec2(fract(0.5 + az / (2.0 * PI)), clamp(asin(h) / (0.5 * PI), 0.002, 0.998));
      col = texture2D(uSky, uv).rgb;
      // A touch brighter and calmer, as in the house render style.
      col = mix(col, vec3(dot(col, vec3(0.3, 0.55, 0.15))), 0.08) * 1.06;
    }
    col += vec3(1.0, 0.92, 0.78) * pow(s, 400.0) * 0.5;                        // the sun's glow
    // A low sun: a warm band along the horizon, orange towards the sun.
    float low = 1.0 - smoothstep(0.0, 0.32, b.y);
    float toward = max(dot(normalize(d.xz + 1e-4), normalize(b.xz + 1e-4)), 0.0);
    vec3 dusk = mix(vec3(0.86, 0.6, 0.62), vec3(1.0, 0.58, 0.3), toward * toward);
    col = mix(col, dusk, low * exp(-h * 3.2) * (0.55 + 0.45 * toward));
    // Below the horizon (seen only past the far city): the horizon's own colour.
    vec3 under = uHasSky > 0.5 ? texture2D(uSky, vec2(fract(0.5 + (atan(d.x, -d.z) - atan(b.x, -b.z)) / (2.0 * PI)), 0.004)).rgb : horizon;
    col = mix(col, under * 0.97, smoothstep(0.0, -0.03, d.y));
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

/** Dark overhead, with the moon and a warm glow of city light on the horizon. */
const NIGHT_SKY = /* glsl */ `
  uniform vec3 uBody;
  varying vec3 vDir;
  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    vec3 col = mix(vec3(0.045, 0.06, 0.10), vec3(0.008, 0.013, 0.035), smoothstep(-0.02, 0.6, h));
    col += vec3(0.22, 0.12, 0.05) * exp(-max(h, 0.0) * 13.0) * 0.6;          // city glow along the horizon
    vec3 moon = normalize(uBody);
    float m = max(dot(d, moon), 0.0);
    col += vec3(0.07, 0.09, 0.14) * pow(m, 90.0) + vec3(0.025, 0.03, 0.05) * pow(m, 6.0);  // its halo
    // The disc, about 1.2 degrees across, with darker seas on it.
    vec3 u = normalize(cross(moon, vec3(0.0, 1.0, 0.0)));
    vec2 q = vec2(dot(d, u), dot(d, cross(u, moon))) / 0.0105;
    float seas = smoothstep(0.15, 0.6, sin(q.x * 3.3 + 1.1) * sin(q.y * 2.6 - 0.5) + 0.35 * sin(q.x * 7.0 - q.y * 5.0));
    col = mix(col, vec3(0.93, 0.91, 0.84) * (1.0 - 0.2 * seas), smoothstep(0.99993, 0.99996, m));
    col = mix(col, vec3(0.018, 0.018, 0.022), smoothstep(0.0, -0.1, h));     // below the horizon
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

/** The sky on a dome around the camera, with the sun by day or the moon by night.
 *  Its colours are display colours: tone mapping would wash the blue out by day
 *  and lift the dark by night. */
function SkyDome({ night, body, sky = null }: { night: boolean; body: Vector3; sky?: Texture | null }) {
  const ref = useRef<Mesh>(null!);
  const material = useMemo(() => new ShaderMaterial({
    vertexShader: DOME_VERTEX, fragmentShader: night ? NIGHT_SKY : DAY_SKY,
    uniforms: { uBody: { value: body }, uSky: { value: sky }, uHasSky: { value: sky ? 1 : 0 } },
    side: BackSide, depthWrite: false, fog: false, toneMapped: false,
  }), [night, body, sky]);
  useFrame(({ camera }) => ref.current.position.copy(camera.position));
  return (
    <mesh ref={ref} material={material} renderOrder={-1} frustumCulled={false}>
      <sphereGeometry args={[4800, 64, 32]} />
    </mesh>
  );
}

/** The photographed day sky, and the reflections of it on glass and paint. */
function DaySky({ sun }: { sun: Vector3 }) {
  const sky = useLoader(TextureLoader, SKY_URL());
  useMemo(() => {
    sky.colorSpace = SRGBColorSpace;
    sky.wrapS = RepeatWrapping;
    sky.generateMipmaps = false;           // magnified on screen; no seam where it wraps round
    sky.minFilter = LinearFilter;
    sky.needsUpdate = true;
  }, [sky]);
  return (
    <>
      <SkyDome night={false} body={sun} sky={sky} />
      <Environment key="env-day" frames={1} resolution={256} near={1} far={12000} environmentIntensity={0.75}>
        <SkyDome night={false} body={sun} sky={sky} />
      </Environment>
    </>
  );
}

// ------------------------------------------------------------------ clouds --

const CLOUDS = /* glsl */ `
  uniform float uTime;
  uniform float uCoverage;
  uniform float uOpacity;
  uniform float uHeight;
  uniform vec3 uLight;
  uniform vec3 uLit;
  uniform vec3 uShade;
  uniform vec3 uCamera;
  varying vec3 vDir;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 6; i++) { v += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; }
    return v;
  }
  void main() {
    vec3 d = normalize(vDir);
    if (d.y < 0.015) discard;
    // Where this view ray meets the cloud layer, uHeight above the camera's ground.
    vec2 at = uCamera.xz + d.xz * (uHeight / d.y);
    vec2 p = at / 1500.0 + vec2(uTime * 0.004, uTime * 0.0014);   // a slow drift
    float density = smoothstep(uCoverage, uCoverage + 0.18, fbm(p));
    float thick = smoothstep(0.35, 0.85, fbm(p * 2.3 + 4.7));
    // Brighter on the side facing the sun (or moon), darker where thick.
    float facing = dot(normalize(d.xz + 1e-4), normalize(uLight.xz + 1e-4)) * 0.5 + 0.5;
    vec3 col = mix(uShade, uLit, clamp(mix(0.5, 1.0, facing) - 0.35 * thick, 0.0, 1.0));
    float fade = smoothstep(0.012, 0.09, d.y);    // thin out towards the horizon
    gl_FragColor = vec4(col, density * uOpacity * fade);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

/** A drifting layer of clouds 900 m up, drawn on a dome around the camera so it
 *  reaches the horizon whatever the view. */
function Clouds({ light, night }: { light: Vector3; night: boolean }) {
  const ref = useRef<Mesh>(null!);
  const material = useMemo(() => new ShaderMaterial({
    vertexShader: DOME_VERTEX, fragmentShader: CLOUDS,
    uniforms: {
      uTime: { value: 0 }, uCoverage: { value: 0.47 }, uOpacity: { value: 0.92 }, uHeight: { value: 900 },
      uLight: { value: new Vector3() }, uCamera: { value: new Vector3() },
      uLit: { value: new Vector3() }, uShade: { value: new Vector3() },
    },
    transparent: true, depthWrite: false, side: BackSide, fog: false,
  }), []);
  useEffect(() => {
    const u = material.uniforms;
    u.uLight.value.copy(light);
    u.uLit.value.set(...((night ? [0.06, 0.055, 0.06] : [1.35, 1.33, 1.27]) as [number, number, number]));
    u.uShade.value.set(...((night ? [0.022, 0.025, 0.035] : [0.78, 0.82, 0.9]) as [number, number, number]));
    u.uOpacity.value = night ? 0.7 : 0.92;
    u.uCoverage.value = night ? 0.56 : 0.47;    // a clearer night, for the stars
  }, [material, light, night]);
  useFrame(({ camera }, delta) => {
    material.uniforms.uTime.value += delta;
    material.uniforms.uCamera.value.copy(camera.position);
    material.uniforms.uLight.value.copy(light);           // the sun moves during a sun study
    if (!night) {
      // Warm sunlit sides and rosier shade on the clouds as the sun gets low.
      const low = 1 - MathUtils.smoothstep(light.y, 0, 0.3);
      material.uniforms.uLit.value.set(1.35, 1.33 - 0.4 * low, 1.27 - 0.62 * low);
      material.uniforms.uShade.value.set(0.78 + 0.04 * low, 0.82 - 0.12 * low, 0.9 - 0.12 * low);
    }
    ref.current.position.copy(camera.position);
  });
  return (
    <mesh ref={ref} material={material} renderOrder={-0.5} frustumCulled={false}>
      <sphereGeometry args={[4200, 48, 24]} />
    </mesh>
  );
}
