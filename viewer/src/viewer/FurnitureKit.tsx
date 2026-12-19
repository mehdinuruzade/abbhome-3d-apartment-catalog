import { shared } from "../assetBase";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useGLTF } from "./gltf";
import { Matrix4, Mesh, type BufferGeometry, type InstancedMesh, type MeshStandardMaterial, type Texture } from "three";
import type { KitId, KitPlacement } from "./interiorBuild";
import { roomLit } from "./roomLight";
import { gradeChunk, type IMat } from "./interiorMaterials";

/** Kit materials regraded to the palette: saturation kept, brightness. */
const GRADE: Record<string, [number, number, string?]> = {
  dining_chair_02: [0.15, 4.5, "#e3cfb4"],       // dark brown leather to a pale tan
  modern_arm_chair_01_pillow: [0.4, 2.6, "#9a9670"],   // black leather to olive
};
/** Kit materials replaced by the interior's own (the frames' prints and glass). */
const REPLACE: Record<string, IMat> = {
  hanging_picture_frame_01_artwork: "art", hanging_picture_frame_01_glass: "glass",
};

// The Poly Haven furniture kit (web/furniture.glb, built by
// blender/build_furniture_kit.py): one instanced mesh per piece and material,
// placed where interiorBuild.ts puts it, lit by the room like the rest.

export const KIT_URL = () => shared("furniture.glb");

interface Part { geometry: BufferGeometry; material: MeshStandardMaterial; local: Matrix4 }

export function FurnitureKit({ placements, walk, envIntensity, own, env, night }: {
  placements: KitPlacement[]; walk: boolean; envIntensity: number; own: Record<IMat, MeshStandardMaterial>; env: Texture; night: boolean;
}) {
  // Draco-compressed meshes (decoder from web/draco/, see gltf.ts), WebP textures.
  const gltf = useGLTF(KIT_URL());
  const parts = useMemo(() => {
    const out = new Map<string, Part[]>();
    const materials = new Map<string, MeshStandardMaterial>();
    gltf.scene.updateMatrixWorld(true);
    for (const node of gltf.scene.children) {
      const inverse = node.matrixWorld.clone().invert();
      const list: Part[] = [];
      node.traverse((o) => {
        if (!(o instanceof Mesh)) return;
        const src = o.material as MeshStandardMaterial;
        let material = REPLACE[src.name] ? own[REPLACE[src.name]] : materials.get(src.uuid);
        if (!material) {
          const g = GRADE[src.name];
          material = roomLit(src.clone(), g ? gradeChunk(g[0], g[1]) : undefined);
          if (g?.[2]) material.color.set(g[2]);
          material.envMap = env;
          materials.set(src.uuid, material);
        }
        list.push({ geometry: o.geometry, material, local: inverse.clone().multiply(o.matrixWorld) });
      });
      out.set(node.name, list);
    }
    return { out, materials: [...materials.values()] };
  }, [gltf, own, env]);
  useEffect(() => {
    for (const m of parts.materials) {
      m.envMapIntensity = envIntensity;
      // The pendant's globe lights up at night.
      if (m.name === "modern_ceiling_globe") {
        m.emissive.set("#ffd9a8");
        m.emissiveIntensity = night ? 2.2 : 0;
      }
    }
  }, [parts, envIntensity, night]);
  useEffect(() => () => parts.materials.forEach((m) => m.dispose()), [parts]);

  const byId = useMemo(() => {
    const m = new Map<KitId, Matrix4[]>();
    for (const p of placements) {
      if (!m.has(p.id)) m.set(p.id, []);
      m.get(p.id)!.push(p.matrix);
    }
    return [...m.entries()];
  }, [placements]);

  return (
    <>
      {byId.flatMap(([id, matrices]) => (parts.out.get(id) ?? []).map((part, k) => (
        <KitInstances key={`${id}-${k}-${matrices.length}`} part={part} matrices={matrices} visible={walk || id !== "modern_ceiling_lamp_01"} />
      )))}
    </>
  );
}

function KitInstances({ part, matrices, visible }: { part: Part; matrices: Matrix4[]; visible: boolean }) {
  const ref = useRef<InstancedMesh>(null!);
  useLayoutEffect(() => {
    const m = new Matrix4();
    matrices.forEach((mat, i) => ref.current.setMatrixAt(i, m.multiplyMatrices(mat, part.local)));
    ref.current.instanceMatrix.needsUpdate = true;
    ref.current.computeBoundingSphere();
  }, [part, matrices]);
  const transparent = part.material.transparent || part.material.name.includes("glass");
  return (
    <instancedMesh ref={ref} args={[part.geometry, part.material, matrices.length]} castShadow={!transparent} receiveShadow
      visible={visible} />
  );
}
