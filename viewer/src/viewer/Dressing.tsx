import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import {
  AdditiveBlending, BoxGeometry, BufferGeometry, Color, ConeGeometry, CylinderGeometry, Float32BufferAttribute,
  IcosahedronGeometry, InstancedMesh, Matrix4, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, PointsMaterial,
  Quaternion, Vector3,
} from "three";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Dressing, TreeKind } from "../catalog/types";
import { worldVaryings } from "./surfaces";
import { lightPool } from "./textures";
import { Vehicles } from "./Vehicles";

// Trees and street lamps, drawn as instances: one mesh per part however many
// there are; cars, parked and moving, are in Vehicles.tsx. Everything here is in building coordinates (z up), so it goes
// inside the group rotated by BUILDING_ROTATION.

const LEAVES = ["#4f6f3c", "#5b7d41", "#47663a", "#64823f", "#3f5c36", "#6b8a4a"];
const NEEDLES = ["#2f4b33", "#36533a", "#2b4430"];

export function random(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

/** A lumpy crown: overlapping icosahedra with their surface pushed in and out,
 *  ringed by smaller lobes so the outline breaks up. Vertex colours shade it
 *  darker underneath and towards the middle, as a dense crown is. */
function blobs(parts: [number, number, number, number, number?][], seed: number): BufferGeometry {
  const r = random(seed);
  const lobes: [number, number, number, number, number][] = [];
  for (const [x, y, z, radius, stretch = 1] of parts) {
    lobes.push([x, y, z, radius, stretch]);
    const n = Math.round(radius * 2.2);
    for (let k = 0; k < n; k++) {
      const a = r() * Math.PI * 2, up = (r() - 0.35) * 0.9;
      const d = radius * (0.72 + r() * 0.2);
      lobes.push([x + Math.cos(a) * d * Math.cos(up), y + Math.sin(a) * d * Math.cos(up), z + Math.sin(up) * d * stretch,
        radius * (0.38 + r() * 0.2), stretch]);
    }
  }
  return shade(mergeGeometries(lobes.map(([x, y, z, radius, stretch]) => {
    const g = mergeVertices(new IcosahedronGeometry(radius, 1));
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const k = 0.85 + r() * 0.3;
      p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k * stretch);
    }
    g.translate(x, y, z);
    return g.toNonIndexed();
  }))!);
}

/** Vertex colours darker low in the crown and towards its middle. */
function shade(geometry: BufferGeometry): BufferGeometry {
  const p = geometry.attributes.position, out: number[] = [];
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox!;
  for (let i = 0; i < p.count; i++) {
    const height = (p.getZ(i) - min.z) / (max.z - min.z || 1);
    const rim = Math.min(1, Math.hypot(p.getX(i), p.getY(i)) / 3);
    const v = 0.55 + 0.35 * height + 0.15 * rim;
    out.push(v, v, v);
  }
  geometry.setAttribute("color", new Float32BufferAttribute(out, 3));
  return geometry;
}

/** Leaves in clumps: lighter and darker patches a metre or so across, a touch
 *  yellower where they catch the light. */
function leafMaterial() {
  const m = new MeshStandardMaterial({ color: "#ffffff", roughness: 0.95, flatShading: true, vertexColors: true });
  m.onBeforeCompile = (shader) => {
    worldVaryings(shader);
    shader.fragmentShader = shader.fragmentShader.replace("#include <color_fragment>", `#include <color_fragment>
      float clump = vnoise(vWorldPos.xz * 1.3 + vWorldPos.y * 0.9) * 0.6 + vnoise(vWorldPos.xz * 4.1 - vWorldPos.y * 2.3) * 0.4;
      diffuseColor.rgb *= mix(vec3(0.78, 0.82, 0.8), vec3(1.12, 1.1, 0.92), clump);`);
  };
  m.customProgramCacheKey = () => "leaves-clumped";
  return m;
}

/** Trunk height and crown geometry of each kind at size factor 1, metres. */
const KINDS: Record<TreeKind, { trunk: number; crown: () => BufferGeometry }> = {
  round: {
    trunk: 3.0,
    crown: () => blobs([[0, 0, 5.4, 2.4], [1.3, 0.4, 4.7, 1.8], [-1.1, -0.6, 4.9, 1.9], [0.2, 1.1, 6.6, 1.6]], 1),
  },
  poplar: {
    trunk: 2.2,
    crown: () => blobs([[0, 0, 4.6, 1.4, 1.8], [0.2, 0.1, 7.2, 1.2, 1.9], [-0.1, -0.2, 9.4, 0.9, 1.6]], 2),
  },
  pine: {
    trunk: 2.8,
    crown: () => {
      const tiers = [[3.0, 2.6, 3.6], [2.3, 2.2, 5.6], [1.5, 2.0, 7.4]].map(([radius, height, z]) => {
        const g = new ConeGeometry(radius, height, 7).rotateX(Math.PI / 2);
        return g.translate(0, 0, z);
      });
      return shade(mergeGeometries(tiers.map((g) => g.toNonIndexed()))!);
    },
  },
};

export function SiteDressing({ dressing, castShadows, night }:
  { dressing: Dressing; castShadows: boolean; night: boolean }) {
  return (
    <>
      <Trees trees={dressing.trees} castShadows={castShadows} />
      <Vehicles dressing={dressing} night={night} />
      {dressing.lamps && dressing.lamps.length > 0 && <Lamps lamps={dressing.lamps} night={night} />}
    </>
  );
}

const LAMP_HEIGHT = 6.4;
const LAMP_REACH = 1.3;      // how far the arm puts the light out over the street

/** Street lamps: a pole with an arm towards the road. At night the lamp glows and
 *  a soft warm pool of light lies on the ground under it (no real lights: dozens
 *  would be too slow on phones). */
function Lamps({ lamps, night }: { lamps: [number, number, number][]; night: boolean }) {
  const parts = useMemo(() => ({
    post: mergeGeometries([
      new CylinderGeometry(0.07, 0.1, LAMP_HEIGHT, 6).rotateX(Math.PI / 2).translate(0, 0, LAMP_HEIGHT / 2),
      new BoxGeometry(LAMP_REACH + 0.1, 0.07, 0.07).translate(LAMP_REACH / 2, 0, LAMP_HEIGHT - 0.05),
    ])!,
    head: new BoxGeometry(0.55, 0.24, 0.12).translate(LAMP_REACH, 0, LAMP_HEIGHT - 0.14),
    pool: new PlaneGeometry(15, 15).translate(LAMP_REACH, 0, 0.16),
    metal: new MeshStandardMaterial({ color: "#3a3d42", roughness: 0.5, metalness: 0.6 }),
    lamp: new MeshStandardMaterial({ color: "#d9d6cc", emissive: "#ffd08a", emissiveIntensity: 0 }),
    glow: new MeshBasicMaterial({
      map: lightPool(), color: "#ffb25e", transparent: true, opacity: 0, blending: AdditiveBlending,
      depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2,
    }),
    // A soft halo round each lamp head, the glow a camera sees in night air.
    halo: new PointsMaterial({
      map: lightPool(), color: "#ffc07a", size: 3.4, sizeAttenuation: true, transparent: true, opacity: 0.6,
      blending: AdditiveBlending, depthWrite: false, toneMapped: false,
    }),
  }), []);
  const heads = useMemo(() => {
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(lamps.flatMap(([x, y, heading]) => {
      const a = (heading * Math.PI) / 180;
      return [x + Math.cos(a) * LAMP_REACH, y + Math.sin(a) * LAMP_REACH, LAMP_HEIGHT - 0.22];
    }), 3));
    return g;
  }, [lamps]);
  const post = useRef<InstancedMesh>(null!), head = useRef<InstancedMesh>(null!), pool = useRef<InstancedMesh>(null!);

  useLayoutEffect(() => {
    const m = new Matrix4(), q = new Quaternion(), up = new Vector3(0, 0, 1), one = new Vector3(1, 1, 1);
    lamps.forEach(([x, y, heading], i) => {
      q.setFromAxisAngle(up, (heading * Math.PI) / 180);
      m.compose(new Vector3(x, y, 0), q, one);
      for (const ref of [post, head, pool]) ref.current.setMatrixAt(i, m);
    });
    for (const ref of [post, head, pool]) ref.current.instanceMatrix.needsUpdate = true;
  }, [lamps]);

  useEffect(() => {
    parts.lamp.emissiveIntensity = night ? 4 : 0;
    parts.glow.opacity = night ? 0.5 : 0;
  }, [parts, night]);

  return (
    <>
      <instancedMesh ref={post} args={[parts.post, parts.metal, lamps.length]} castShadow />
      <instancedMesh ref={head} args={[parts.head, parts.lamp, lamps.length]} />
      <instancedMesh ref={pool} args={[parts.pool, parts.glow, lamps.length]} visible={night} renderOrder={1} />
      <points geometry={heads} material={parts.halo} visible={night} renderOrder={2} frustumCulled={false} />
    </>
  );
}

function Trees({ trees, castShadows }: { trees: Dressing["trees"]; castShadows: boolean }) {
  const parts = useMemo(() => ({
    trunk: new CylinderGeometry(0.11, 0.17, 1, 6).rotateX(Math.PI / 2).translate(0, 0, 0.5),
    crowns: Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, v.crown()])) as Record<TreeKind, BufferGeometry>,
    bark: new MeshStandardMaterial({ color: "#5a4636", roughness: 1 }),
    leaves: leafMaterial(),
  }), []);
  const byKind = useMemo(() => {
    const groups: Record<TreeKind, Dressing["trees"]> = { round: [], poplar: [], pine: [] };
    for (const t of trees) groups[t[2]]?.push(t);
    return groups;
  }, [trees]);
  const trunkRef = useRef<InstancedMesh>(null!);

  useLayoutEffect(() => {
    const m = new Matrix4(), q = new Quaternion(), up = new Vector3(0, 0, 1);
    trees.forEach(([x, y, kind, s], i) => {
      const h = KINDS[kind].trunk * s;
      q.setFromAxisAngle(up, 0);
      m.compose(new Vector3(x, y, 0), q, new Vector3(s, s, h));
      trunkRef.current.setMatrixAt(i, m);
    });
    trunkRef.current.instanceMatrix.needsUpdate = true;
  }, [trees]);

  return (
    <>
      <instancedMesh ref={trunkRef} args={[parts.trunk, parts.bark, trees.length]} castShadow={castShadows} />
      {(Object.keys(byKind) as TreeKind[]).map((kind) => byKind[kind].length > 0 && (
        <Crowns key={kind} kind={kind} trees={byKind[kind]} geometry={parts.crowns[kind]}
          material={parts.leaves} castShadows={castShadows} />
      ))}
    </>
  );
}

function Crowns({ kind, trees, geometry, material, castShadows }: {
  kind: TreeKind; trees: Dressing["trees"]; geometry: BufferGeometry; material: MeshStandardMaterial; castShadows: boolean;
}) {
  const ref = useRef<InstancedMesh>(null!);
  useLayoutEffect(() => {
    const m = new Matrix4(), q = new Quaternion(), up = new Vector3(0, 0, 1), c = new Color();
    const palette = kind === "pine" ? NEEDLES : LEAVES;
    trees.forEach(([x, y, , s], i) => {
      const spin = ((x * 12.9898 + y * 78.233) % 1) * Math.PI * 2;   // stable per tree
      q.setFromAxisAngle(up, spin);
      m.compose(new Vector3(x, y, 0), q, new Vector3(s, s, s));
      ref.current.setMatrixAt(i, m);
      c.set(palette[Math.abs(Math.floor(x * 3.1 + y * 7.7)) % palette.length]);
      ref.current.setColorAt(i, c);
    });
    ref.current.instanceMatrix.needsUpdate = true;
    if (ref.current.instanceColor) ref.current.instanceColor.needsUpdate = true;
  }, [trees, kind]);
  return <instancedMesh ref={ref} args={[geometry, material, trees.length]} castShadow={castShadows} receiveShadow />;
}

