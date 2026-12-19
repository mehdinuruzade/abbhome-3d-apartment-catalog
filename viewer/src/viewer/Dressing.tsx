import { Suspense, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import {
  AdditiveBlending, BoxGeometry, BufferGeometry, CylinderGeometry, Float32BufferAttribute, InstancedMesh, Matrix4,
  MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, PointsMaterial, Quaternion, Vector3,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Dressing, LandmarksFile } from "../catalog/types";
import { lightPool } from "./textures";
import { Trees } from "./Trees";
import { Vehicles } from "./Vehicles";

// Trees (Trees.tsx) and street lamps, drawn as instances: one mesh per part however many
// there are; cars, parked and moving, are in Vehicles.tsx. Everything here is in building coordinates (z up), so it goes
// inside the group rotated by BUILDING_ROTATION.

export function random(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function SiteDressing({ closeUp, landmarks, dressing, castShadows, night }:
  { closeUp: boolean; landmarks: LandmarksFile | null; dressing: Dressing; castShadows: boolean; night: boolean }) {
  return (
    <>
      <Suspense fallback={null}>
        <Trees closeUp={closeUp} landmarks={landmarks} trees={dressing.trees} castShadows={castShadows} />
      </Suspense>
      <Suspense fallback={null}>
        <Vehicles dressing={dressing} night={night} />
      </Suspense>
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
