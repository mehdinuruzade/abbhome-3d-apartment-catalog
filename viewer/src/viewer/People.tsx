import { useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import {
  BoxGeometry, BufferGeometry, CapsuleGeometry, Color, CylinderGeometry, InstancedMesh, Matrix4, SphereGeometry, Vector3,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { random } from "./Dressing";

// People on the pavements and the plaza: walkers pacing up and down their
// stretch with swinging arms and legs, and small groups standing together.
// Each body part is one instanced mesh; building coordinates (z up), inside the
// group rotated by BUILDING_ROTATION.

const SKIN = ["#efcfb2", "#e3b994", "#c99872", "#a8734f", "#7d4f35"];
const HAIR = ["#1d1814", "#3a281c", "#5b3d26", "#8a6a48", "#b9a88f", "#d8c28a"];
const TOPS = ["#2f3c57", "#8a2f2f", "#e4e0d6", "#3d5a3c", "#6b6f76", "#c9a14a", "#22252a", "#7d93b0", "#a8645a", "#d9c7a7"];
const LEGS = ["#23272e", "#3b4a63", "#5c5148", "#2b2b2b", "#7d7a72", "#4a3f36", "#2e3d52"];
const BAGS = ["#2a2622", "#6b4a32", "#384048", "#8c2f2f"];

const HIP = 0.86, SHOULDER = 1.38;
// Nobody walks: the scene is drawn only when the view changes, to spare the visitor's processor.
const STILL = true;

/** Someone walking back and forth along `dir` around `at` (span 0: standing, facing `heading`). */
export interface Person {
  at: [number, number];
  dir: [number, number];
  span: number;
  speed: number;
  phase: number;
  heading: number;
  size: number;
}

type PartName = "legL" | "legR" | "armL" | "armR" | "hips" | "torso" | "head" | "hair" | "bag";
const SWING: Partial<Record<PartName, [number, number]>> = {     // pivot height, swing sign
  legL: [HIP, 1], legR: [HIP, -1], armL: [SHOULDER, -0.8], armR: [SHOULDER, 0.8],
};

/** Body parts of a figure 1.72 m tall facing +y, each limb hanging from its pivot. */
function bodyParts(): Record<PartName, BufferGeometry> {
  const capsule = (radius: number, length: number, x: number, z: number) =>
    new CapsuleGeometry(radius, length, 3, 8).rotateX(Math.PI / 2).translate(x, 0, z);
  const leg = (x: number) => mergeGeometries([
    capsule(0.072, 0.66, x, 0.46),
    new BoxGeometry(0.1, 0.25, 0.08).translate(x, 0.04, 0.04),               // shoe
  ])!;
  const arm = (x: number) => mergeGeometries([
    capsule(0.045, 0.46, x, 1.08),
    new SphereGeometry(0.05, 8, 6).translate(x, 0.01, 0.8),                // hand
  ])!;
  return {
    legL: leg(-0.095), legR: leg(0.095), armL: arm(-0.22), armR: arm(0.22),
    hips: new CylinderGeometry(0.17, 0.16, 0.2, 12).rotateX(Math.PI / 2).scale(1, 0.62, 1).translate(0, 0, 0.9),
    torso: mergeGeometries([
      new CylinderGeometry(0.2, 0.165, 0.5, 12).rotateX(Math.PI / 2).scale(1, 0.6, 1).translate(0, 0, 1.18),
      new CapsuleGeometry(0.06, 0.26, 3, 8).rotateY(Math.PI / 2).scale(1, 0.75, 1).translate(0, 0, 1.39),   // shoulders
    ])!,
    head: mergeGeometries([
      new CylinderGeometry(0.045, 0.05, 0.1, 8).rotateX(Math.PI / 2).translate(0, 0, 1.47),
      new SphereGeometry(0.1, 12, 10).scale(0.92, 1, 1.1).translate(0, 0.01, 1.6),
    ])!,
    hair: new SphereGeometry(0.107, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55).rotateX(Math.PI / 2)
      .scale(0.95, 1.05, 1.08).translate(0, -0.012, 1.615),
    bag: new BoxGeometry(0.08, 0.3, 0.32).translate(0.29, 0, 0.98),
  };
}

const PALETTE: Record<PartName, string[]> = {
  legL: LEGS, legR: LEGS, hips: LEGS, armL: TOPS, armR: TOPS, torso: TOPS, head: SKIN, hair: HAIR, bag: BAGS,
};

export function People({ people, castShadows }: { people: Person[]; castShadows: boolean }) {
  const parts = useMemo(bodyParts, []);
  const refs = useRef<Partial<Record<PartName, InstancedMesh>>>({});
  // Per person: a colour for each palette, and whether they carry a bag or have hair.
  const looks = useMemo(() => {
    const r = random(91);
    return people.map(() => ({
      pick: { legs: r(), tops: r(), skin: r(), hair: r(), bags: r() },
      bag: r() < 0.3, bald: r() < 0.08,
    }));
  }, [people]);

  useLayoutEffect(() => {
    const c = new Color();
    for (const name of Object.keys(parts) as PartName[]) {
      const mesh = refs.current[name];
      if (!mesh) continue;
      const list = PALETTE[name];
      const key = list === LEGS ? "legs" : list === TOPS ? "tops" : list === SKIN ? "skin" : list === HAIR ? "hair" : "bags";
      looks.forEach(({ pick }, i) => mesh.setColorAt(i, c.set(list[Math.floor(pick[key] * list.length)])));
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }, [parts, looks]);

  const m = useMemo(() => ({
    base: new Matrix4(), part: new Matrix4(), swing: new Matrix4(), up: new Matrix4(), down: new Matrix4(),
    zero: new Matrix4().makeScale(0, 0, 0), pos: new Vector3(),
  }), []);
  const pose = (time: number) => {
    people.forEach((p, i) => {
      let x = p.at[0], y = p.at[1], heading = p.heading, swing = 0;
      if (p.span > 0) {
        // Back and forth along the stretch, turning at each end.
        const travelled = (STILL ? 0 : time) * p.speed + p.phase;
        const u = travelled % (4 * p.span);
        const s = u < 2 * p.span ? u - p.span : 3 * p.span - u;
        const forward = u < 2 * p.span ? 1 : -1;
        x += p.dir[0] * s;
        y += p.dir[1] * s;
        heading = Math.atan2(p.dir[1] * forward, p.dir[0] * forward) - Math.PI / 2;
        swing = STILL ? 0 : Math.sin((travelled / 1.45) * Math.PI * 2) * 0.42;
      }
      m.base.makeRotationZ(heading).scale(m.pos.set(p.size, p.size, p.size)).setPosition(x, y, 0);
      for (const name of Object.keys(parts) as PartName[]) {
        const mesh = refs.current[name];
        if (!mesh) continue;
        if ((name === "bag" && !looks[i].bag) || (name === "hair" && looks[i].bald)) {
          mesh.setMatrixAt(i, m.zero);
          continue;
        }
        const pivot = SWING[name];
        if (!pivot || swing === 0) mesh.setMatrixAt(i, m.base);
        else {
          m.up.makeTranslation(0, 0, pivot[0]);
          m.down.makeTranslation(0, 0, -pivot[0]);
          m.swing.makeRotationX(swing * pivot[1]);
          mesh.setMatrixAt(i, m.part.copy(m.base).multiply(m.up).multiply(m.swing).multiply(m.down));
        }
      }
    });
    for (const mesh of Object.values(refs.current)) if (mesh) mesh.instanceMatrix.needsUpdate = true;
  };
  useLayoutEffect(() => {
    pose(0);
    for (const mesh of Object.values(refs.current)) mesh?.computeBoundingSphere();
  });
  useFrame(({ clock }) => { if (!STILL) pose(clock.elapsedTime); });

  return (
    <>
      {(Object.keys(parts) as PartName[]).map((name) => (
        <instancedMesh key={name} ref={(o) => { if (o) refs.current[name] = o; }}
          args={[parts[name], undefined, people.length]} castShadow={castShadows} receiveShadow frustumCulled={false}>
          <meshStandardMaterial roughness={name === "head" ? 0.6 : name === "hair" ? 0.7 : 0.88} />
        </instancedMesh>
      ))}
    </>
  );
}
