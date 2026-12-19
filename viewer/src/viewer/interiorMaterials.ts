import { invalidate } from "@react-three/fiber";
import { LOW_POWER } from "./assets";
import { shared } from "../assetBase";
import {
  Color, DoubleSide, MeshPhysicalMaterial, MeshStandardMaterial, RepeatWrapping, SRGBColorSpace, Texture, TextureLoader,
} from "three";
import type { Finish } from "./Interiors";
import { roomLit } from "./roomLight";

// The materials of the apartment's interior at full height: Poly Haven
// surfaces (CC0, scanned; albedo, normal and roughness at 1k or 512 px, WebP, in
// web/interior/, credited in assets/polyhaven/CREDITS.md) tinted to the
// house palette of oak, white, cream, olive and charcoal, and plain satin,
// metal, glass and ceramic. Every one is lit by the room it faces
// (roomLight.ts). Geometry carries UVs in metres, so `size` is the metres
// one texture tile covers.

export type IMat =
  | "floorOak" | "floorHall" | "floorBath" | "deck"
  | "paint" | "ceiling" | "skirting" | "doorLeaf" | "entrance" | "frame" | "sill" | "glass" | "mirror"
  | "oak" | "cabinet" | "worktop" | "wallTile" | "splash" | "steel" | "chrome" | "blackGlass" | "black"
  | "ceramic" | "ceramicIn" | "sofa" | "accent" | "accent2" | "linen" | "duvet" | "throw" | "rug" | "curtain"
  | "shade" | "glow" | "art" | "paper" | "plinth" | "screen" | "water" | "leaf";

const loader = new TextureLoader();
const files = new Map<string, Texture>();
const cache = new Map<string, Texture>();

/** A surface's map at a tile size. Each file (WebP) is fetched and held on the
 *  graphics card once: the tile sizes are clones sharing its picture. */
function tex(name: string, map: "diff" | "nor_gl" | "rough", size: number): Texture {
  const key = `${name}_${map}_${size}`;
  let t = cache.get(key);
  if (!t) {
    const file = `${name}_${map}`;
    let base = files.get(file);
    if (!base) {
      base = loader.load(shared(`interior/${file}.webp`), () => {
        // The picture has arrived: every tile size of it can upload now.
        for (const [k, c] of cache) if (k.startsWith(`${file}_`)) c.needsUpdate = true;
        invalidate();
      });
      files.set(file, base);
    }
    t = new Texture();
    t.source = base.source;
    if (base.image) t.needsUpdate = true;
    t.wrapS = t.wrapT = RepeatWrapping;
    t.repeat.set(1 / size, 1 / size);
    t.anisotropy = LOW_POWER ? 4 : 8;
    if (map === "diff") t.colorSpace = SRGBColorSpace;
    cache.set(key, t);
  }
  return t;
}

interface Spec {
  color: string;
  roughness?: number;
  metalness?: number;
  /** A Poly Haven surface and the metres one tile of it covers. */
  surface?: [string, number];
  /** Strength of its normal map (1: as scanned). */
  bump?: number;
  /** Leave the albedo out and keep only the relief (plain painted or tinted fabric). */
  reliefOnly?: boolean;
  opacity?: number;
  clearcoat?: number;
  sheen?: string;
  double?: boolean;
  emissive?: string;
  /** Surface detail drawn in the shader (st in metres). */
  detail?: string;
  /** Saturation kept from the scanned albedo, and its brightness, before the tint. */
  sat?: number;
  lift?: number;
}

const LIGHT: Record<IMat, Spec> = {
  floorOak: { color: "#e9cfae", surface: ["herringbone_parquet", 3.4], roughness: 1, bump: 0.8, clearcoat: 0.25, sat: 0.55, lift: 1.2 },
  floorHall: { color: "#f6f1e8", surface: ["marble_01", 1.8], roughness: 0.8, bump: 0.6, clearcoat: 0.35 },
  floorBath: { color: "#efebe4", surface: ["marble_01", 1.2], roughness: 0.8, bump: 0.6, clearcoat: 0.35 },
  deck: { color: "#cdbca4", surface: ["wood_floor_deck", 1.8], roughness: 1, bump: 0.8, sat: 0.3, lift: 1.3 },
  paint: { color: "#f3f0ea", surface: ["plastered_wall", 2.0], reliefOnly: true, roughness: 0.92, bump: 0.25 },
  ceiling: { color: "#f7f5f1", roughness: 0.95 },
  skirting: { color: "#f7f6f2", roughness: 0.45 },
  doorLeaf: { color: "#f4f2ed", roughness: 0.4 },
  entrance: { color: "#c9a27a", surface: ["oak_veneer_01", 1.8], roughness: 0.6, bump: 0.5, sat: 0.4, lift: 1.1 },
  frame: { color: "#33363a", roughness: 0.4, metalness: 0.4 },
  sill: { color: "#ebe7e0", surface: ["marble_01", 1.2], roughness: 0.5, bump: 0.3 },
  glass: { color: "#e4f0f2", roughness: 0.04, opacity: 0.12 },
  mirror: { color: "#b4b9bb", roughness: 0.12, metalness: 0.15, clearcoat: 1,
    detail: `diffuseColor.rgb *= 0.8 + 0.25 * smoothstep(0.0, 1.0, fract(st.y * 0.6 + st.x * 0.3));` },
  oak: { color: "#dabb95", surface: ["oak_veneer_01", 1.8], roughness: 0.75, bump: 0.6, clearcoat: 0.15, sat: 0.35, lift: 1.2 },
  cabinet: { color: "#d6d1c5", roughness: 0.5 },
  worktop: { color: "#ebe7e0", roughness: 0.4, clearcoat: 0.2,
    detail: `{ float s = step(0.82, h21(floor(st * 300.0))) * 0.18 + step(0.96, h21(floor(st * 110.0) + 3.0)) * 0.35
        + step(0.985, h21(floor(st * 160.0) + 9.0)) * -0.4;
      diffuseColor.rgb *= (1.0 - s) * (0.97 + 0.05 * vnoise(st * 6.0)); }` },
  wallTile: { color: "#f7f6f3", surface: ["marble_01", 1.8], roughness: 0.58, bump: 0.35, clearcoat: 0.3, sat: 0.35, lift: 1.15 },
  splash: { color: "#f3efe8", surface: ["marble_01", 1.8], roughness: 0.46, bump: 0.35, clearcoat: 0.3, sat: 0.35, lift: 1.15 },
  steel: { color: "#c8cbcd", roughness: 0.3, metalness: 1 },
  chrome: { color: "#e2e4e6", roughness: 0.08, metalness: 1 },
  blackGlass: { color: "#0c0d0e", roughness: 0.08, clearcoat: 1 },
  black: { color: "#26272a", roughness: 0.5 },
  ceramic: { color: "#fbfbf9", roughness: 0.12, clearcoat: 0.8 },
  ceramicIn: { color: "#f4f4f2", roughness: 0.12, clearcoat: 0.6, double: true },
  sofa: { color: "#ded2bb", surface: ["cotton_jersey", 0.5], reliefOnly: true, roughness: 1, bump: 1.2, sheen: "#ffffff" },
  accent: { color: "#526a5e", surface: ["rough_linen", 0.4], reliefOnly: true, roughness: 1, bump: 1, sheen: "#d9d6b0" },
  accent2: { color: "#b86e49", surface: ["rough_linen", 0.4], reliefOnly: true, roughness: 1, bump: 1, sheen: "#f0d8b8" },
  linen: { color: "#f7f5f0", surface: ["rough_linen", 0.45], reliefOnly: true, roughness: 1, bump: 1, sheen: "#ffffff" },
  duvet: { color: "#f1ede6", surface: ["rough_linen", 0.6], reliefOnly: true, roughness: 1, bump: 1.2, sheen: "#ffffff" },
  throw: { color: "#788373", surface: ["knitted_fleece", 0.35], reliefOnly: true, roughness: 1, bump: 1.5, sheen: "#f1dfc2" },
  rug: { color: "#e4dccd", surface: ["curly_teddy_natural", 0.5], roughness: 1, bump: 1.2 },
  curtain: { color: "#efe9df", surface: ["rough_linen", 0.5], reliefOnly: true, roughness: 1, bump: 0.6, double: true, sheen: "#ffffff" },
  shade: { color: "#f3ece0", roughness: 0.9, double: true, emissive: "#ffcf96" },
  glow: { color: "#fff3e0", roughness: 0.4, emissive: "#ffe2bd" },
  // The kit's print uses the central two thirds of its UV sheet. Draw
  // the landscape in that frame so it stays upright on every facing.
  art: { color: "#eee4d0", roughness: 0.9,
    detail: `{ vec2 uv = vec2((vUv.x - 0.5) * 1.49 + 0.5, vUv.y);
      bool companion = uv.x > 1.0;
      if (companion) uv.x = 3.0 - uv.x;
      vec2 sun = (uv - vec2(0.64, 0.32)) * vec2(0.67, 1.0);
      vec3 ink = mix(diffuseColor.rgb, companion ? vec3(0.24,0.31,0.24) : vec3(0.74,0.22,0.08), 1.0-smoothstep(0.122,0.128,length(sun)));
      ink = mix(ink, vec3(0.48,0.32,0.19), smoothstep(0.43,0.44,uv.y + 0.09*sin(uv.x*5.0)));
      ink = mix(ink, vec3(0.11,0.21,0.17), smoothstep(0.61,0.62,uv.y - 0.11*sin(uv.x*4.4)));
      ink = mix(ink, vec3(0.035,0.066,0.065), smoothstep(0.78,0.79,uv.y + 0.09*sin(uv.x*4.0)));
      if (abs(uv.x-0.5)<0.44 && abs(uv.y-0.5)<0.46) diffuseColor.rgb = ink * (0.94+0.12*vnoise(st*120.0)); }` },
  paper: { color: "#e9e4da", roughness: 0.8 },
  plinth: { color: "#3a3936", roughness: 0.8 },
  screen: { color: "#050607", roughness: 0.15, clearcoat: 1 },
  water: { color: "#dcecef", roughness: 0.05, opacity: 0.35 },
  leaf: { color: "#56703f", roughness: 0.7, double: true },
};

/** The dark package: walnut and charcoal joinery, a darker floor and stone,
 *  warmer fabrics. */
const DARK: Partial<Record<IMat, Partial<Spec>>> = {
  floorOak: { color: "#9c7a5c" },
  floorHall: { color: "#8e8a84", surface: ["granite_tile", 1.6] },
  floorBath: { color: "#8a8781", surface: ["granite_tile", 1.2] },
  oak: { color: "#8a6a50", sat: 0.7, lift: 0.75 },
  entrance: { color: "#8a6a50", sat: 0.7, lift: 0.75 },
  cabinet: { color: "#4b4d48" },
  doorLeaf: { color: "#4f4a45" },
  skirting: { color: "#4f4a45" },
  worktop: { color: "#55524e" },
  splash: { color: "#c9c4ba" },
  wallTile: { color: "#b1aba6", surface: ["granite_tile", 1.6] },
  sofa: { color: "#8a8174" },
  accent: { color: "#b48f62" },
  duvet: { color: "#e7dfd2" },
  throw: { color: "#9b644a" },
  rug: { color: "#9a9083" },
  curtain: { color: "#b9ab96" },
  frame: { color: "#222326" },
};

/** Shader code that keeps `sat` of a texture's saturation and scales its
 *  brightness by `lift`, before the material's tint. */
export const gradeChunk = (sat: number, lift: number) => `{
  vec3 a = diffuseColor.rgb / max(diffuse, vec3(1e-3));
  a = mix(vec3(dot(a, vec3(0.3, 0.59, 0.11))), a, ${sat.toFixed(2)}) * ${lift.toFixed(2)};
  diffuseColor.rgb = a * diffuse; }`;

export function makeInteriorMaterials(finish: Finish): Record<IMat, MeshStandardMaterial> {
  const out = {} as Record<IMat, MeshStandardMaterial>;
  for (const key of Object.keys(LIGHT) as IMat[]) {
    const s: Spec = { ...LIGHT[key], ...(finish === "dark" ? DARK[key] : {}) };
    const physical = !LOW_POWER && (s.clearcoat !== undefined || s.sheen !== undefined);
    const params = {
      color: new Color(s.color), roughness: s.roughness ?? 0.8, metalness: s.metalness ?? 0,
      transparent: s.opacity !== undefined, opacity: s.opacity ?? 1, depthWrite: s.opacity === undefined,
      ...(s.double ? { side: DoubleSide } : {}),
    };
    const m = physical
      ? new MeshPhysicalMaterial({ ...params, clearcoat: s.clearcoat ?? 0, clearcoatRoughness: 0.25,
        sheen: s.sheen ? 0.6 : 0, sheenColor: new Color(s.sheen ?? "#ffffff"), sheenRoughness: 0.6 })
      : new MeshStandardMaterial(params);
    if (key === "art") {
      // Give the second print of a pair a mirrored landscape and a green sun.
      m.defines = { ...m.defines, USE_UV: "" };
      m.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader.replace("#include <uv_vertex>",
          "#include <uv_vertex>\n vUv.x += float(gl_InstanceID % 2) * 1.342;");
      };
    }
    if (s.surface) {
      const [name, size] = s.surface;
      if (!s.reliefOnly) m.map = tex(name, "diff", size);
      m.normalMap = tex(name, "nor_gl", size);
      m.normalScale.setScalar(s.bump ?? 1);
      if (!LOW_POWER) m.roughnessMap = tex(name, "rough", size);
    }
    if (s.emissive) {
      m.emissive = new Color(s.emissive);
      m.emissiveIntensity = 0;
    }
    m.name = key;
    const grade = s.sat !== undefined || s.lift !== undefined ? gradeChunk(s.sat ?? 1, s.lift ?? 1) : "";
    out[key] = roomLit(m, grade + (s.detail ?? "") || undefined);
  }
  return out;
}

/** Materials that let light through: they cast no shadow. */
export const SEE_THROUGH = new Set<IMat>(["glass", "water", "shade", "glow"]);
