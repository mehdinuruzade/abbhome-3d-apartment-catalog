import { useEffect, useMemo, useRef, type RefObject } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Environment, Sky, Stars } from "@react-three/drei";
import { BackSide, Color, DirectionalLight, type Fog, HemisphereLight, MathUtils, Mesh, Object3D, ShaderMaterial, Vector3 } from "three";
import type { Site } from "../catalog/types";
import { SUN_STUDY } from "../sun/study";
import { toWorld } from "./coords";

// Sky, sun or moon, clouds, the reflections they give, fog and exposure, for
// day and for night. Skies are generated, not downloaded.

export type TimeOfDay = "day" | "night";

const CENTRE = toWorld(17.3, 13.5, 0);
const MOON = { bearing: 135, elevation: 12 };    // true bearing: rising in the south-east, lighting the front, low enough to be in view
/** The physical sky that lights the scene by day (the dome on show is painted). */
const DAY_LIGHT = { turbidity: 2.6, rayleigh: 1.25, mieCoefficient: 0.0035, mieDirectionalG: 0.82 };

/** World direction towards a body at a true compass bearing and elevation. */
function towards(site: Site, bearing: number, elevation: number, out = new Vector3()) {
  const a = MathUtils.degToRad(bearing - site.north_bearing);
  const e = MathUtils.degToRad(elevation);
  return out.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)).normalize();   // toWorld, in place
}

// Sunlight by the sun's height: dim and warm near the horizon, full and pale
// from 30° up.
const LOW_SUN = new Color("#ffad66"), HIGH_SUN = new Color("#fff0da");
const DAY_FOG = new Color("#c4d2de"), DUSK_FOG = new Color("#e2b79c");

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
  const map = lowPower ? 2048 : 4096;
  const sunRef = useRef<DirectionalLight>(null!);
  const skyRef = useRef<HemisphereLight>(null!);
  useShadowFocus(sunRef, target, light);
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
      <fog key={`fog-${time}`} attach="fog" args={night ? ["#0b111c", 140, 520] : ["#c4d2de", 220, 620]} />
      <hemisphereLight ref={skyRef} args={night ? ["#33435f", "#14120f", 0.25] : ["#d4e2f0", "#7a7462", 0.2]} />
      <primitive object={target} />
      <directionalLight
        ref={sunRef} position={light.clone().multiplyScalar(240).add(CENTRE)} target={target} castShadow
        intensity={night ? 0.5 : 3.4} color={night ? "#a6b9e6" : "#fff0da"}
        shadow-mapSize={[map, map]} shadow-bias={-0.0003} shadow-normalBias={0.05}
      >
        {/* Its own camera: shadow-camera-* props would not refresh the projection. */}
        <orthographicCamera attach="shadow-camera" args={[-130, 130, 130, -130, 20, 520]} />
      </directionalLight>

      <SkyDome night={night} body={light} />
      {night && <Stars radius={1600} depth={700} count={lowPower ? 2500 : 6000} factor={70} saturation={0} fade speed={0} />}
      <Clouds light={light} night={night} />

      {/* The sky rendered once into the environment that glass and paint reflect. */}
      <Environment key={`env-${time}`} frames={1} resolution={256} environmentIntensity={night ? 0.55 : 0.32}>
        {night ? <SkyDome night body={moon} /> : <Sky distance={4500} sunPosition={sun.toArray()} {...DAY_LIGHT} />}
      </Environment>
    </>
  );
}

// Half-widths the shadow map may cover, metres: the closer the view, the
// smaller the area and the sharper the shadows.
const SHADOW_SPANS = [28, 40, 60, 90, 130];

/** Keeps the shadow map on what the camera looks at: centred on the orbit
 *  target (snapped to a 4 m grid so edges don't crawl as it moves) and sized
 *  to the viewing distance. */
function useShadowFocus(ref: RefObject<DirectionalLight>, target: Object3D, direction: Vector3) {
  const at = useMemo(() => new Vector3(), []);
  const last = useRef("");
  useFrame(({ camera, controls }) => {
    const light = ref.current;
    if (!light) return;
    const c = controls as { getTarget?: (out: Vector3) => Vector3; distance?: number } | null;
    if (c?.getTarget) c.getTarget(at);
    else at.copy(CENTRE);
    const distance = c?.distance ?? camera.position.distanceTo(at);
    const span = SHADOW_SPANS.find((s) => s >= distance * 0.8) ?? SHADOW_SPANS[SHADOW_SPANS.length - 1];
    at.set(Math.round(at.x / 4) * 4, Math.max(0, Math.round(at.y / 4) * 4), Math.round(at.z / 4) * 4);
    const key = `${span} ${at.x} ${at.y} ${at.z} ${direction.x.toFixed(4)} ${direction.y.toFixed(4)} ${direction.z.toFixed(4)}`;
    if (key === last.current) return;
    last.current = key;
    target.position.copy(at);
    target.updateMatrixWorld();
    light.position.copy(direction).multiplyScalar(240).add(at);
    const cam = light.shadow.camera;
    cam.left = cam.bottom = -span;
    cam.right = cam.top = span;
    cam.updateProjectionMatrix();
  });
}

// -------------------------------------------------------------------- sky --

const DOME_VERTEX = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

/** Blue overhead, hazy towards the horizon, brighter around the sun. */
const DAY_SKY = /* glsl */ `
  uniform vec3 uBody;
  varying vec3 vDir;
  void main() {
    vec3 d = normalize(vDir);
    float h = max(d.y, 0.0);
    float s = max(dot(d, normalize(uBody)), 0.0);
    vec3 horizon = vec3(0.6, 0.7, 0.82);
    vec3 col = mix(horizon, vec3(0.05, 0.19, 0.6), pow(smoothstep(0.0, 0.9, h), 0.6));
    col += vec3(0.4, 0.34, 0.22) * pow(s, 6.0) * 0.35;                        // brighter towards the sun
    col += vec3(1.0, 0.9, 0.72) * pow(s, 300.0) * 0.8;                        // its glow
    // A low sun (the sun study at sunrise and sunset): a warm band along the
    // horizon, orange towards the sun and rose away from it, under a deeper blue.
    vec3 b = normalize(uBody);
    float low = 1.0 - smoothstep(0.0, 0.32, b.y);
    float toward = max(dot(normalize(d.xz + 1e-4), normalize(b.xz + 1e-4)), 0.0);
    vec3 dusk = mix(vec3(0.86, 0.6, 0.62), vec3(1.0, 0.58, 0.3), toward * toward);
    col *= mix(1.0, 0.75, low * smoothstep(0.15, 0.8, h));
    col = mix(col, dusk, low * exp(-h * 3.2) * (0.55 + 0.45 * toward));
    col = mix(col, vec3(1.0, 0.98, 0.92), smoothstep(0.99965, 0.99982, s));   // its disc
    col = mix(col, horizon * 0.9, smoothstep(0.0, -0.08, d.y));               // haze below the horizon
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
function SkyDome({ night, body }: { night: boolean; body: Vector3 }) {
  const ref = useRef<Mesh>(null!);
  const material = useMemo(() => new ShaderMaterial({
    vertexShader: DOME_VERTEX, fragmentShader: night ? NIGHT_SKY : DAY_SKY,
    uniforms: { uBody: { value: body } }, side: BackSide, depthWrite: false, fog: false, toneMapped: false,
  }), [night, body]);
  useFrame(({ camera }) => ref.current.position.copy(camera.position));
  return (
    <mesh ref={ref} material={material} renderOrder={-1} frustumCulled={false}>
      <sphereGeometry args={[4800, 48, 24]} />
    </mesh>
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
