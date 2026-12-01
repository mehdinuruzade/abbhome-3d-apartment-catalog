import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Html, Line } from "@react-three/drei";
import {
  BufferGeometry, DoubleSide, Float32BufferAttribute, Line as ThreeLine, LineBasicMaterial, MathUtils, Mesh, MeshBasicMaterial,
} from "three";
import type { Catalog } from "../catalog/catalog";
import type { Facade } from "../catalog/types";
import { clock, shinesOn, type SunDay } from "../sun/solar";
import { useT } from "../i18n";
import { FACES, facadeBearing, SUN_STUDY } from "../sun/study";

// The sun study in the scene: the day's path of the sun as an arc over the
// complex with the hours marked, the sun on it now and its ray to the ground,
// a compass ring on the ground with where the sun rises and sets, and the
// towers' sides tinted while the sun shines on them. Building coordinates
// (z up), inside the group rotated by BUILDING_ROTATION.

const R = 115;                 // metres from the middle of the complex to the arc and the ring
const RING_Z = 0.35;

type P3 = [number, number, number];

function sky(catalog: Catalog, azimuth: number, elevation: number, r = R): P3 {
  const a = MathUtils.degToRad(azimuth - catalog.site.north_bearing), e = MathUtils.degToRad(elevation);
  const [cx, cy] = catalog.centre;
  return [cx + r * Math.cos(e) * Math.sin(a), cy + r * Math.cos(e) * Math.cos(a), r * Math.sin(e)];
}

export function SunPath({ catalog, day }: { catalog: Catalog; day: SunDay }) {
  const [cx, cy] = catalog.centre;
  const arc = useMemo(() => day.minutes.filter((s, m) => m % 4 === 0 && s.elevation > -0.8)
    .map((s) => sky(catalog, s.azimuth, s.elevation)), [catalog, day]);
  const hours = useMemo(() => Array.from({ length: 24 }, (_, h) => ({ h, s: day.minutes[h * 60] }))
    .filter(({ s }) => s.elevation > 1.5), [day]);
  const ring = useMemo(() => Array.from({ length: 97 }, (_, k): P3 => {
    const a = (k / 96) * Math.PI * 2;
    return [cx + R * Math.cos(a), cy + R * Math.sin(a), RING_Z];
  }), [cx, cy]);
  const ground = (bearing: number, r = R): P3 => { const [x, y] = sky(catalog, bearing, 0, r); return [x, y, RING_Z]; };

  // The sun now, and its ray down to the middle of the complex.
  const ball = useRef<Mesh>(null!);
  const ray = useMemo(() => {
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute([cx, cy, 2, cx, cy, 2], 3));
    return new ThreeLine(g, new LineBasicMaterial({ color: "#ffb52e", transparent: true, opacity: 0.75, toneMapped: false }));
  }, [cx, cy]);
  useFrame(() => {
    const up = SUN_STUDY.on && SUN_STUDY.elevation > -0.8;
    ball.current.visible = ray.visible = up;
    if (!up) return;
    const [x, y, z] = sky(catalog, SUN_STUDY.azimuth, SUN_STUDY.elevation);
    ball.current.position.set(x, y, z);
    const pos = ray.geometry.getAttribute("position") as Float32BufferAttribute;
    pos.setXYZ(1, x, y, z);
    pos.needsUpdate = true;
  });

  const t = useT();
  const events = [
    day.sunrise !== null && { at: ground(day.sunriseAz), text: `${t.sunrise} ${clock(day.sunrise)}`, az: day.sunriseAz },
    day.sunset !== null && { at: ground(day.sunsetAz), text: `${t.sunset} ${clock(day.sunset)}`, az: day.sunsetAz },
  ].filter(Boolean) as { at: P3; text: string; az: number }[];
  return (
    <group>
      {arc.length > 1 && <Line points={arc} color="#ffb52e" lineWidth={2.5} transparent opacity={0.9} />}
      {hours.map(({ h, s }) => {
        const p = sky(catalog, s.azimuth, s.elevation);
        return (
          <group key={h}>
            <mesh position={p}><sphereGeometry args={[1.1, 10, 8]} /><meshBasicMaterial color="#ffb52e" toneMapped={false} /></mesh>
            <Html position={p} center zIndexRange={[16, 0]} style={{ pointerEvents: "none" }}>
              <div className="sun-hour">{String(h).padStart(2, "0")}</div>
            </Html>
          </group>
        );
      })}
      <mesh ref={ball}>
        <sphereGeometry args={[4, 20, 14]} />
        <meshBasicMaterial color="#ffd54a" toneMapped={false} />
      </mesh>
      <primitive object={ray} />

      <Line points={ring} color="#ffffff" lineWidth={1.5} transparent opacity={0.8} />
      {[0, 90, 180, 270].map((bearing) => (
        <Html key={bearing} position={ground(bearing, R + 8)} center zIndexRange={[16, 0]} style={{ pointerEvents: "none" }}>
          <div className="sun-compass">{t.compassPoints[bearing / 22.5]}</div>
        </Html>
      ))}
      {events.map((e) => (
        <group key={e.text}>
          <Line points={[[cx, cy, RING_Z], e.at]} color="#ffb52e" lineWidth={2} dashed dashSize={4} gapSize={2.5} />
          <Html position={e.at} center zIndexRange={[16, 0]} style={{ pointerEvents: "none" }}>
            <div className="sun-event">{e.text} · {Math.round(e.az)}°</div>
          </Html>
        </group>
      ))}
    </group>
  );
}

/** A warm tint on each side of each tower, as strong as the sun falls on it. */
export function FacadeSun({ catalog }: { catalog: Catalog }) {
  const H = catalog.building.height;
  const faces = useMemo(() => catalog.towers.flatMap((t) => FACES.map((face: Facade) => {
    const [x0, y0, x1, y1] = t.rect;
    // Stand clear of the core and its landings on the tower's back.
    const back = (t.turn ? "S" : "N") === face;
    const o = back ? 2.4 : 0.5;
    const quad: Record<Facade, [number, number, number, number]> = {
      S: [x0, y0 - o, x1, y0 - o], N: [x0, y1 + o, x1, y1 + o], W: [x0 - o, y0, x0 - o, y1], E: [x1 + o, y0, x1 + o, y1],
    };
    const [ax, ay, bx, by] = quad[face];
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute([ax, ay, 0.4, bx, by, 0.4, bx, by, H, ax, ay, H], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const material = new MeshBasicMaterial({
      color: "#ffc53d", transparent: true, opacity: 0, depthWrite: false, side: DoubleSide, toneMapped: false,
    });
    return { key: `${t.id}${face}`, geometry: g, material, bearing: facadeBearing(catalog, face) };
  })), [catalog, H]);
  useFrame(() => {
    for (const f of faces) f.material.opacity = SUN_STUDY.on ? 0.36 * shinesOn(SUN_STUDY, f.bearing) : 0;
  });
  return <>{faces.map((f) => <mesh key={f.key} geometry={f.geometry} material={f.material} renderOrder={3} />)}</>;
}
