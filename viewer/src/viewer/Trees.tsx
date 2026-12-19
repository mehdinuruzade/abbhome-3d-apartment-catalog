import { useLayoutEffect, useMemo, useRef } from "react";
import { useFrame, useLoader } from "@react-three/fiber";
import { useGLTF } from "./gltf";
import {
  BufferGeometry, Color, DoubleSide, Float32BufferAttribute, InstancedMesh, Matrix4, type Mesh, MeshStandardMaterial,
  Frustum, Quaternion, Sphere, SRGBColorSpace, TextureLoader, Vector3,
} from "three";
import { Woodland } from "./Woodland";
import type { Dressing, LandmarksFile, TreeKind } from "../catalog/types";
import { LEAVES_URL, LOW_POWER, TREES_URL } from "./assets";

// Trees from scanned Poly Haven trees (blender/export_trees.py): per species a
// crown of leaf cards showing real leaf clusters (alpha cut-out), a dark core
// that keeps the crown full, and the trunk and limbs. Every tree of a species
// and level of detail is one instanced draw per part. Trees near the complex
// get the full version, the rest (and every tree on phones) the light one.
// Building coordinates (z up), inside the group rotated by BUILDING_ROTATION.

type Species = "broad_a" | "broad_b" | "pine";
type Lod = "" | "_lod1";

const CENTRE = { x: 17.3, y: 13.5 };
const NEAR = 105;                     // metres from the complex within which trees get the full crown

/** Height (m) at size factor 1, and the crown's width relative to the model's. */
const SHAPE: Record<TreeKind, { species: (h: number) => Species; height: number; width: number }> = {
  round: { species: (h) => (h < 0.55 ? "broad_a" : "broad_b"), height: 8.6, width: 1.0 },
  poplar: { species: () => "broad_b", height: 11.5, width: 0.5 },
  pine: { species: () => "pine", height: 9.5, width: 1.0 },
};

// Leaf tints, multiplied on the atlas: summer greens with a few yellower and bluer trees.
const TINTS = ["#ffffff", "#f2f7e8", "#e6efd9", "#fff8e2", "#e3ecdf", "#f4f2dc"];

const hash = (x: number, y: number) => {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return s - Math.floor(s);
};

interface Placed { x: number; y: number; w: number; h: number; turn: number; tint: string }

/** Darker low in the crown and towards its middle, as a dense crown is. */
function shadeCrown(geometry: BufferGeometry) {
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox!;
  const p = geometry.attributes.position, out: number[] = [];
  const cx = (min.x + max.x) / 2, cy = (min.y + max.y) / 2, rx = (max.x - min.x) / 2 || 1;
  for (let i = 0; i < p.count; i++) {
    const up = (p.getZ(i) - min.z) / (max.z - min.z || 1);
    const rim = Math.min(1, Math.hypot(p.getX(i) - cx, p.getY(i) - cy) / rx);
    const v = 0.74 + 0.22 * up + 0.12 * rim;
    out.push(v, v, v * 0.96);
  }
  geometry.setAttribute("color", new Float32BufferAttribute(out, 3));
}

/** Trees the camera comes very close to dissolve (dithered) instead of filling
 *  the view with leaves or being cut open by the near plane. */
const NEAR_FADE = /* glsl */ `
  float camDist = length(vViewPosition);
  if (camDist < 6.0 && fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453) > (camDist - 2.5) / 3.5) discard;`;

function fadeNear(m: MeshStandardMaterial, key: string) {
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <clipping_planes_fragment>",
      `#include <clipping_planes_fragment>\n${NEAR_FADE}`);
  };
  m.customProgramCacheKey = () => key;
  return m;
}

function leafMaterial(map: MeshStandardMaterial["map"]) {
  const m = new MeshStandardMaterial({
    map, alphaTest: 0.5, side: DoubleSide, roughness: 0.82, metalness: 0, vertexColors: true,
  });
  m.color.setRGB(1.22, 1.25, 1.08);       // the scanned leaves are dark: lift them to a summer green
  m.onBeforeCompile = (shader) => {
    // Alpha-tested cards thin out as their texture shrinks into smaller mipmaps;
    // keep the coverage up at a distance so far crowns stay full.
    shader.fragmentShader = shader.fragmentShader.replace("#include <clipping_planes_fragment>",
      `#include <clipping_planes_fragment>\n${NEAR_FADE}`).replace("#include <alphatest_fragment>", `
      #ifdef USE_MAP
        vec2 texel = vMapUv * 1024.0;
        float lod = max(0.0, 0.5 * log2(max(dot(dFdx(texel), dFdx(texel)), dot(dFdy(texel), dFdy(texel)))));
        diffuseColor.a *= 1.0 + lod * 0.3;
      #endif
      if (diffuseColor.a < alphaTest) discard;`)
      // Light through the leaves: the shaded side of a crown is never black.
      .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
        reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.16, 0.2, 0.09);`);
  };
  m.customProgramCacheKey = () => "tree-leaves";
  return m;
}

export function Trees({ trees, castShadows, landmarks, closeUp }: { closeUp: boolean; landmarks: LandmarksFile | null; trees: Dressing["trees"]; castShadows: boolean }) {
  const { nodes } = useGLTF(TREES_URL());
  const atlas = useLoader(TextureLoader, LEAVES_URL());
  const parts = useMemo(() => {
    atlas.colorSpace = SRGBColorSpace;
    atlas.anisotropy = 4;
    atlas.flipY = false;               // glTF texture coordinates run top-down
    atlas.needsUpdate = true;
    const geos = new Map<string, BufferGeometry>();
    for (const [name, node] of Object.entries(nodes)) {
      const mesh = node as Mesh;
      if (!mesh.isMesh) continue;
      const g = (mesh.geometry as BufferGeometry).clone().rotateX(Math.PI / 2);     // glTF y up -> z up
      if (name.includes("leaves")) shadeCrown(g);
      geos.set(name, g);
    }
    return {
      geo: (name: string) => geos.get(name) ?? null,
      leaves: leafMaterial(atlas),
      core: fadeNear(new MeshStandardMaterial({ color: "#2c3a22", roughness: 1 }), "tree-core"),
      wood: fadeNear(new MeshStandardMaterial({ color: "#4f4438", roughness: 0.95 }), "tree-wood"),
    };
  }, [nodes, atlas]);

  // Which species and level of detail each tree gets.
  const groups = useMemo(() => {
    const out = new Map<string, Placed[]>();
    for (const [x, y, kind, s] of trees) {
      const shape = SHAPE[kind] ?? SHAPE.round;
      const h0 = hash(x, y), h1 = hash(y + 3.1, x - 7.7);
      const species = shape.species(h0);
      const lod: Lod = LOW_POWER || Math.hypot(x - CENTRE.x, y - CENTRE.y) > NEAR ? "_lod1" : "";
      const h = shape.height * s * (0.9 + 0.2 * h1);
      const key = species + lod;
      if (!out.has(key)) out.set(key, []);
      out.get(key)!.push({ x, y, h, w: h * shape.width * (0.92 + 0.16 * h0), turn: h1 * Math.PI * 2,
        tint: TINTS[Math.floor(h0 * 997) % TINTS.length] });
    }
    return [...out.entries()].map(([key, list]) => {
      const lod = key.endsWith("_lod1") ? "_lod1" : "";
      const species = key.replace("_lod1", "");
      return { key, list, lod: lod !== "", leaves: `${species}_leaves${lod}`, wood: `${species}_wood${lod}`, core: `${species}_core` };
    });
  }, [trees]);

  return (
    <>
      {landmarks?.landmarks.map((park) => park.kind === "park" && park.grounds?.length
        ? <Woodland key={park.label} park={park} existing={trees} atlas={atlas} /> : null)}
      {groups.map((g) => (
        <group key={g.key}>
          <Part closeUp={closeUp} list={g.list} geometry={parts.geo(g.leaves)} material={parts.leaves} tinted castShadow={castShadows} />
          {/* The light crowns are sparser: a dark core inside keeps them from looking see-through. */}
          {g.lod && <Part closeUp={closeUp} list={g.list} geometry={parts.geo(g.core)} material={parts.core} castShadow={false} />}
          <Part closeUp={closeUp} list={g.list} geometry={parts.geo(g.wood)} material={parts.wood} castShadow={castShadows} />
        </group>
      ))}
    </>
  );
}

function Part({ list, geometry, material, tinted = false, castShadow, closeUp }: {
  closeUp: boolean;
  list: Placed[]; geometry: BufferGeometry | null; material: MeshStandardMaterial; tinted?: boolean; castShadow: boolean;
}) {
  const ref = useRef<InstancedMesh>(null!);
  // A species spans the entire site, so Three's batch bounding sphere
  // cannot reject the trees outside a close-up. Compact only the visible
  // transforms into the existing draw, retaining each tree's original tint.
  const instances = useMemo(() => {
    const turn = new Quaternion(), up = new Vector3(0, 0, 1);
    if (geometry && !geometry.boundingSphere) geometry.computeBoundingSphere();
    return list.map(({ x, y, w, h, turn: angle, tint }) => {
      const matrix = new Matrix4().compose(new Vector3(x, y, 0), turn.setFromAxisAngle(up, angle), new Vector3(w, w, h));
      const bounds = geometry?.boundingSphere?.clone().applyMatrix4(matrix) ?? new Sphere();
      return { matrix, bounds, color: new Color(tint) };
    });
  }, [list, geometry]);
  const state = useMemo(() => ({ slots: new Int32Array(list.length), frustum: new Frustum(), projection: new Matrix4() }), [list]);
  useLayoutEffect(() => {
    if (!geometry) return;
    const mesh = ref.current;
    mesh.count = instances.length;
    instances.forEach(({ matrix, color }, i) => {
      mesh.setMatrixAt(i, matrix);
      if (tinted) mesh.setColorAt(i, color);
      state.slots[i] = i;
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [instances, geometry, tinted, state, closeUp]);
  useFrame(({ camera }) => {
    if (!closeUp || !geometry) return;
    const mesh = ref.current;
    const { slots, projection, frustum } = state;
    camera.updateMatrixWorld();
    mesh.updateWorldMatrix(true, false);
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(mesh.matrixWorld);
    frustum.setFromProjectionMatrix(projection);
    let count = 0, changed = false;
    for (let i = 0; i < instances.length; i++) {
      const tree = instances[i];
      if (!frustum.intersectsSphere(tree.bounds)) continue;
      if (slots[count] !== i) {
        slots[count] = i;
        mesh.setMatrixAt(count, tree.matrix);
        if (tinted) mesh.setColorAt(count, tree.color);
        changed = true;
      }
      count++;
    }
    mesh.count = count;
    if (changed) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  });
  if (!geometry) return null;
  return <instancedMesh ref={ref} args={[geometry, material, list.length]} castShadow={castShadow} receiveShadow />;
}

useGLTF.preload(TREES_URL());
