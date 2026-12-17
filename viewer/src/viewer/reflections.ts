import { useFrame, useThree } from "@react-three/fiber";
import { useRef } from "react";
import type { MeshStandardMaterial } from "three";

// How strongly a material reflects the sky, relative to the rest of the scene.
//
// Since three r163 a material that reflects the scene's environment (no envMap
// of its own) is given the scene's `environmentIntensity` and its own
// `envMapIntensity` is ignored (WebGLRenderer, setProgram). So tower glass set
// to reflect more than the walls reflected exactly as much as them. Here such a
// material is given the scene's environment as its own envMap, and its
// strength as a multiple of the scene's, kept in step when day and night swap
// the environment.

const wanted = new Map<MeshStandardMaterial, number>();
let version = 0;

/** `material` reflects `factor` times as strongly as the scene's other materials. */
export function reflect(material: MeshStandardMaterial, factor: number) {
  wanted.set(material, factor);
  version++;
}

/** Keeps the registered materials on the scene's current environment. Inside the Canvas. */
export function Reflections() {
  const scene = useThree((s) => s.scene);
  const seen = useRef({ env: null as unknown, intensity: -1, version: -1 }).current;
  useFrame(() => {
    const env = scene.environment;
    if (env === seen.env && scene.environmentIntensity === seen.intensity && version === seen.version) return;
    seen.env = env;
    seen.intensity = scene.environmentIntensity;
    seen.version = version;
    for (const [m, factor] of wanted) {
      m.envMap = env;
      m.envMapIntensity = factor * scene.environmentIntensity;
    }
  });
  return null;
}
