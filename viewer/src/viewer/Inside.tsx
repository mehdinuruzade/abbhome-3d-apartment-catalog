import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ContactShadows, Html, Line } from "@react-three/drei";
import { useThree, type ThreeEvent } from "@react-three/fiber";
import {
  type Camera, type Group, type Material, Mesh, MeshBasicMaterial, Plane, PlaneGeometry, PMREMGenerator, Scene, type Texture,
  Vector3, WebGLRenderTarget, type WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { cellsOf, roomAnchor, type Catalog } from "../catalog/catalog";
import { interiorOf, itemRect, type Rect } from "../catalog/interior";
import type { Apartment } from "../catalog/types";
import { roomName, useT } from "../i18n";
import { toWorld } from "./coords";
import { outlineRects } from "./geometry";
import { balconyOf, type Finish, type InsideMode } from "./shared";
import { buildInterior, FLOOR_MATS, ROOM_H, type BuiltInterior } from "./interiorBuild";
import { makeInteriorMaterials, SEE_THROUGH, type IMat } from "./interiorMaterials";
import { FurnitureKit, KIT_URL } from "./FurnitureKit";
import { useGLTF } from "./gltf";
import { Boundary } from "../ui/Boundary";
import { MAX_LAMPS, MAX_RECTS, MAX_ROOMS, MAX_WINDOWS, ROOM_UNIFORMS } from "./roomLight";

// The selected apartment on its own, at full height and at its real floor
// level: a dollhouse seen from above with the tower cut away at its floor, or
// stood in at eye height, room by room or on the balcony, with the real
// building and city round it. Building coordinates, inside the group rotated
// by BUILDING_ROTATION.

/** Dollhouse, the balcony, or a room (its index in apt.rooms) to stand in. */
export type { InsideMode };

export { ROOM_H };     // floor to ceiling, 2.75 m
export const EYE = 1.6;

/** The apartment's floor surface, building z: just over the floor's base. */
export function floorTop(catalog: Catalog, apt: Apartment) {
  return (catalog.floors.find((f) => f.floor === apt.floor)?.z[0] ?? 0) + 0.03;
}

export function aptBounds(catalog: Catalog, apt: Apartment): Rect {
  const rects = cellsOf(catalog, apt).map((c) => c.rect);
  return [Math.min(...rects.map((r) => r[0])), Math.min(...rects.map((r) => r[1])),
    Math.max(...rects.map((r) => r[2])), Math.max(...rects.map((r) => r[3]))];
}

export { balconyOf };

const mainRect = (rects: Rect[]) => rects.reduce((a, b) => ((b[2] - b[0]) * (b[3] - b[1]) > (a[2] - a[0]) * (a[3] - a[1]) ? b : a));
const contains = (r: Rect, x: number, y: number, pad = 0) => x > r[0] - pad && x < r[2] + pad && y > r[1] - pad && y < r[3] + pad;
const onEdge = (r: Rect, x: number, y: number) =>
  contains(r, x, y, 0.06) && (Math.min(Math.abs(x - r[0]), Math.abs(x - r[2])) < 0.06 || Math.min(Math.abs(y - r[1]), Math.abs(y - r[3])) < 0.06);

/** The room (index) a plan point falls in, or -1. */
function roomAt(apt: Apartment, x: number, y: number) {
  return apt.rooms.findIndex((r) => r.rects.some((rect) => contains(rect, x, y)));
}

/** Doors between two rooms of the apartment, with the rooms either side (the front door has -1 on its outer side). */
export function doorways(catalog: Catalog, apt: Apartment) {
  return interiorOf(catalog, apt).doors.map((d) => {
    const mid: [number, number] = [(d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2];
    const horizontal = Math.abs(d.a[1] - d.b[1]) < 1e-3;
    const n: [number, number] = horizontal ? [0, 1] : [1, 0];
    const rooms = [roomAt(apt, mid[0] + n[0] * 0.3, mid[1] + n[1] * 0.3), roomAt(apt, mid[0] - n[0] * 0.3, mid[1] - n[1] * 0.3)];
    return { mid, rooms };
  });
}

/** Where to stand in a room and which way to look (plan direction): back from
 *  the nearest window looking at it (on the balcony: at the railing), or in
 *  the doorway looking in when the room has none. */
export function roomShot(catalog: Catalog, apt: Apartment, i: number): { eye: [number, number]; dir: [number, number] } {
  const room = apt.rooms[i];
  const R = mainRect(room.rects);
  const [ax, ay] = roomAnchor(room);
  const { walls } = interiorOf(catalog, apt);
  const wanted = room.kind === "balcony" ? ["railing"] : ["window", "glazing"];
  const openings = walls.filter((w) => wanted.includes(w.kind))
    .map((w) => [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2] as [number, number])
    .filter(([x, y]) => onEdge(R, x, y));
  const unit = (x: number, y: number): [number, number] => {
    const l = Math.hypot(x, y) || 1;
    return [x / l, y / l];
  };
  const clamp = ([x, y]: [number, number]): [number, number] =>
    [Math.min(R[2] - 0.45, Math.max(R[0] + 0.45, x)), Math.min(R[3] - 0.45, Math.max(R[1] + 0.45, y))];
  if (openings.length) {
    const [mx, my] = openings.sort((p, q) => Math.hypot(p[0] - ax, p[1] - ay) - Math.hypot(q[0] - ax, q[1] - ay))[0];
    // Look square out of the window rather than at a slant.
    const raw = unit(mx - ax, my - ay);
    const dir: [number, number] = Math.abs(raw[0]) > Math.abs(raw[1]) ? [Math.sign(raw[0]), 0] : [0, Math.sign(raw[1])];
    const back = room.kind === "balcony" ? 0.35 : Math.min(1.4, 0.45 * Math.hypot(mx - ax, my - ay) + 0.5);
    return { eye: clear(catalog, apt, R, clamp([ax - dir[0] * back, ay - dir[1] * back])), dir };
  }
  // No window: stand at the end of the room nearest its door and look down its length.
  const alongX = R[2] - R[0] >= R[3] - R[1];
  const [cx, cy] = [(R[0] + R[2]) / 2, (R[1] + R[3]) / 2];
  const ends: [number, number][] = alongX ? [[R[0] + 0.4, cy], [R[2] - 0.4, cy]] : [[cx, R[1] + 0.4], [cx, R[3] - 0.4]];
  const door = doorways(catalog, apt).filter((d) => d.rooms.includes(i))
    .sort((p, q) => Math.hypot(p.mid[0] - cx, p.mid[1] - cy) - Math.hypot(q.mid[0] - cx, q.mid[1] - cy))[0];
  const near = door ? Math.hypot(ends[0][0] - door.mid[0], ends[0][1] - door.mid[1]) < Math.hypot(ends[1][0] - door.mid[0], ends[1][1] - door.mid[1]) : true;
  const [from, to] = near ? ends : [ends[1], ends[0]];
  return { eye: clear(catalog, apt, R, from), dir: unit(to[0] - from[0], to[1] - from[1]) };
}

/** The nearest spot to `p` in R that isn't in (or within 0.3 m of) a piece of
 *  furniture taller than a rug, so the camera never stands inside a wardrobe. */
function clear(catalog: Catalog, apt: Apartment, R: Rect, p: [number, number]): [number, number] {
  const solid = interiorOf(catalog, apt).items.filter((it) => it.kind !== "rug").map((it) => itemRect(it));
  const free = ([x, y]: [number, number]) => x > R[0] + 0.3 && x < R[2] - 0.3 && y > R[1] + 0.3 && y < R[3] - 0.3 &&
    !solid.some((r) => x > r[0] - 0.3 && x < r[2] + 0.3 && y > r[1] - 0.3 && y < r[3] + 0.3);
  if (free(p)) return p;
  for (let ring = 1; ring <= 12; ring++) {
    const d = ring * 0.12;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const q: [number, number] = [p[0] + Math.cos(a) * d, p[1] + Math.sin(a) * d];
      if (free(q)) return q;
    }
  }
  return p;
}

interface Props {
  catalog: Catalog;
  apt: Apartment;
  mode: InsideMode;
  finish: Finish;
  night: boolean;
  /** Stand in a room (a click on its floor, its label or a doorway marker). */
  onRoom: (room: number) => void;
  /** Built but not shown yet: its pictures go to the graphics card and its
   *  shaders compile a little at a time, then `onReady` (with `walk`: built
   *  for standing in a room, else for the dollhouse). Shown later by the same
   *  element, so the step inside costs no freeze. */
  hidden?: boolean;
  onReady?: (walk: boolean) => void;
  /** The building's meshes that get cut open while inside (their materials' cut
   *  shaders are compiled ahead too). */
  cut?: (mesh: Mesh) => boolean;
}

/** The apartment's interior at full height (interiorBuild.ts) in its finish
 *  (interiorMaterials.ts), lit by its windows and lamps (roomLight.ts); a
 *  ceiling when stood in, labels on the floors in the dollhouse, and doorway
 *  markers to the next rooms. */
export function ApartmentInside({ catalog, apt, mode, finish, night, onRoom, hidden = false, onReady, cut }: Props) {
  const t = useT();
  const top = floorTop(catalog, apt);
  const walk = mode !== "dollhouse";
  const here = typeof mode === "number" ? mode : mode === "balcony" ? balconyOf(apt) : -1;

  // Both builds (seen from above, and stood in, with ceilings) are kept once made: stepping
  // between a room and the dollhouse doesn't build either again.
  const builds = useRef(new Map<boolean, BuiltInterior>());
  const built = useMemo(() => {
    let b = builds.current.get(walk);
    if (!b) builds.current.set(walk, (b = buildInterior(catalog, apt, top, walk)));
    return b;
  }, [catalog, apt, top, walk]);
  useEffect(() => () => {
    builds.current.forEach((b) => b.geoms.forEach((g) => g.dispose()));
    builds.current.clear();
  }, [catalog, apt, top]);
  // Reflections of a plain white room rather than the sky, which would tint every gloss blue indoors.
  const gl = useThree((s) => s.gl);
  const env = useMemo(() => roomEnvironment(gl), [gl]);
  const materials = useMemo(() => {
    const m = makeInteriorMaterials(finish);
    for (const x of Object.values(m)) x.envMap = env;
    return m;
  }, [finish, env]);
  useEffect(() => () => Object.values(materials).forEach((m) => m.dispose()), [materials]);
  // Indoors the sky's light comes in by the windows (roomLight.ts), not from all round.
  const envIntensity = night ? (walk ? 0.08 : 0.15) : walk ? 0.35 : 0.8;
  useLayoutEffect(() => {
    for (const [key, m] of Object.entries(materials) as [IMat, typeof materials[IMat]][]) {
      m.envMapIntensity = key === "mirror" || key === "chrome" || key === "steel" ? envIntensity * 2.5 : envIntensity;
      if (key === "glow") m.emissiveIntensity = night ? 2.4 : 0.5;
      if (key === "shade") m.emissiveIntensity = night ? 1.1 : 0;
    }
  }, [materials, envIntensity, night]);
  useLayoutEffect(() => setRoomLight(apt, built, top, night, walk), [apt, built, top, night, walk]);

  const onFloor = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 4) return;
    const i = roomAt(apt, e.point.x, -e.point.z);
    if (i < 0) return;
    e.stopPropagation();
    onRoom(i);
  };

  // In the dollhouse, the rest of the floor as a pale plate with the other apartments outlined.
  const tower = catalog.towerById.get(apt.tower)!;
  const others = useMemo(() => outlineRects(
    catalog.apartments.filter((a) => a.tower === apt.tower && a.floor === apt.floor && a.id !== apt.id)
      .map((a) => cellsOf(catalog, a).map((c) => c.rect)), top - 0.01), [catalog, apt, top]);
  const [bx0, by0, bx1, by1] = aptBounds(catalog, apt);
  const shadowAt = toWorld((bx0 + bx1) / 2, (by0 + by1) / 2, top + 0.016);
  const doors = useMemo(() => doorways(catalog, apt), [catalog, apt]);

  // Hidden: get everything onto the graphics card in small steps, then say so.
  const root = useRef<Group>(null!);
  const [kitIn, setKitIn] = useState(false);
  const kitArrived = useCallback(() => setKitIn(true), []);
  const camera = useThree((s) => s.camera);
  const scene = useThree((s) => s.scene);
  const ready = useRef(onReady);
  ready.current = onReady;
  const cutRef = useRef(cut);
  cutRef.current = cut;
  useEffect(() => {
    if (!hidden) return;
    let live = true;
    // The furniture arrives on its own; past a few seconds, go on without waiting for it.
    const wait = kitIn ? Promise.resolve() : new Promise<void>((r) => setTimeout(r, 6000));
    wait.then(() => (live ? warmUp(gl, camera, scene, root.current, () => live, cutRef.current, walk) : undefined)).then(() => {
      if (live) ready.current?.(walk);
    });
    return () => { live = false; };
  }, [hidden, kitIn, built, materials, gl, camera, scene, walk]);

  return (
    <>
      <group ref={root} visible={!hidden}>
        {[...built.geoms.entries()].map(([mat, geometry]) => (
          <mesh key={`${mat}-${geometry.uuid}`} geometry={geometry} material={materials[mat]}
            castShadow={!SEE_THROUGH.has(mat) && !FLOOR_MATS.has(mat)} receiveShadow
            onClick={FLOOR_MATS.has(mat) && !hidden ? onFloor : undefined} />
        ))}
        <Suspense fallback={null}>
          <Boundary retries={2} fallback={() => null} onRetry={() => useGLTF.clear(KIT_URL())}>
            <Suspense fallback={null}>
              <FurnitureKit placements={built.kit} envIntensity={envIntensity} own={materials} env={env} night={night} />
              <Mounted onMount={kitArrived} />
            </Suspense>
          </Boundary>
        </Suspense>
      </group>
      {!hidden && !walk && (
        <>
          <mesh position={[(tower.rect[0] + tower.rect[2]) / 2, (tower.rect[1] + tower.rect[3]) / 2, top - 0.2]} receiveShadow>
            <boxGeometry args={[tower.rect[2] - tower.rect[0] + 0.3, tower.rect[3] - tower.rect[1] + 0.3, 0.36]} />
            <meshStandardMaterial color="#d9d6d0" roughness={0.95} />
          </mesh>
          {others.length > 0 && <Line points={others} segments color="#a5a8ad" lineWidth={1.2} />}
          {apt.rooms.map((room, i) => {
            const [x, y] = roomAnchor(room);
            return (
              <Html key={i} position={[x, y, top + 0.05]} center zIndexRange={[20, 0]}>
                <button className="room-label room-go" onClick={() => onRoom(i)}>
                  <span>{roomName(room, t)}</span><small>{room.area_m2.toFixed(1)} m²</small>
                </button>
              </Html>
            );
          })}
        </>
      )}
      {!hidden && walk && doors.filter((d) => d.rooms.includes(here) && d.rooms.every((r) => r >= 0)).map((d, k) => {
        const to = d.rooms[0] === here ? d.rooms[1] : d.rooms[0];
        return (
          <Html key={k} position={[d.mid[0], d.mid[1], top + 1.0]} center zIndexRange={[20, 0]}>
            <button className="door-marker" onClick={() => onRoom(to)} aria-label={`${t.goTo} ${roomName(apt.rooms[to], t)}`}>
              <span aria-hidden="true">→</span> {roomName(apt.rooms[to], t)}
            </button>
          </Html>
        );
      })}
      {/* Soft shadows under the furniture, drawn once; the group undoes the building rotation. */}
      {!hidden && (
        <group rotation={[Math.PI / 2, 0, 0]}>
          <ContactShadows key={`${apt.id}-${walk}`} frames={1} position={shadowAt.toArray()} scale={[bx1 - bx0 + 1, by1 - by0 + 1]}
            resolution={1024} far={0.9} blur={1.6} opacity={0.55} color="#2a2219" />
        </group>
      )}
    </>
  );
}

/** Calls `onMount` once it is committed: inside a Suspense, once everything beside it has loaded. */
function Mounted({ onMount }: { onMount: () => void }) {
  useEffect(() => onMount(), [onMount]);
  return null;
}

/** A moment the page has nothing else to do (or the next turn, where there is no idle callback). */
const idle = () => new Promise<IdleDeadline | null>((r) => {
  if (typeof requestIdleCallback === "function") requestIdleCallback(r, { timeout: 250 });
  else setTimeout(() => r(null), 16);
});
const TEXTURE_KEYS = ["map", "normalMap", "roughnessMap", "metalnessMap", "aoMap", "emissiveMap", "alphaMap", "bumpMap",
  "clearcoatNormalMap", "sheenColorMap", "sheenRoughnessMap", "specularIntensityMap"] as const;
const EMPTY = new Scene();
let RESET: WebGLRenderTarget | null = null;
// Something drawn with N clipping planes leaves the renderer set up for N:
// shaders compiled next get N planes too.
const CLIP = new Mesh(new PlaneGeometry(0.001, 0.001), new MeshBasicMaterial());
CLIP.frustumCulled = false;
const CLIP_SCENE = new Scene().add(CLIP);

/** Gets a hidden group ready to show without a stall: its pictures uploaded
 *  one per idle moment (each waits for its file), then its shaders compiled a
 *  few per idle moment, then a wait (without blocking) for the driver to finish
 *  linking them. The first frame that shows it then has nothing left to do. */
async function warmUp(gl: WebGLRenderer, camera: Camera, scene: Scene, root: Group, live: () => boolean,
  cut: ((mesh: Mesh) => boolean) | undefined, walk: boolean) {
  const meshes = new Map<Material, Mesh>();
  root.traverse((o) => {
    if (o instanceof Mesh && !Array.isArray(o.material) && !meshes.has(o.material)) meshes.set(o.material, o);
  });
  const textures = new Set<Texture>();
  for (const m of meshes.keys()) {
    for (const k of TEXTURE_KEYS) {
      const t = (m as unknown as Record<string, Texture | null | undefined>)[k];
      if (t?.isTexture) textures.add(t);
    }
  }
  for (const t of textures) {
    // Its picture may still be on its way: look again at each idle moment, for up to 8 s.
    for (let n = 0; n < 60 && !t.image; n++) {
      await new Promise((r) => setTimeout(r, 130));
      if (!live()) return;
    }
    await idle();
    if (!live()) return;
    if (t.image) gl.initTexture(t);
  }
  // Shaders: the program a material gets depends on the clipping planes of the
  // last thing drawn, so start each batch from none (an empty scene, drawn off screen).
  RESET ??= new WebGLRenderTarget(1, 1);
  const reset = () => {
    const prior = gl.getRenderTarget();
    gl.setRenderTarget(RESET);
    gl.render(EMPTY, camera);
    gl.setRenderTarget(prior);
  };
  const list = [...meshes.values()];
  for (let i = 0; i < list.length;) {
    const deadline = await idle();
    if (!live()) return;
    reset();
    do gl.compile(list[i++], camera, scene);
    while (i < list.length && deadline !== null && deadline.timeRemaining() > 6);
  }
  // The tower's materials as they are drawn while inside: cut at the floor
  // (the dollhouse; one plane), or round the apartment (standing in it; six, intersected).
  if (cut) {
    const tower = new Map<Material, Mesh>();
    scene.traverse((o) => {
      if (o instanceof Mesh && !Array.isArray(o.material) && !tower.has(o.material) && cut(o)) tower.set(o.material, o);
    });
    const clip = CLIP.material;
    clip.clippingPlanes = walk ? Array.from({ length: 6 }, () => new Plane(new Vector3(0, -1, 0), 1e6)) : [new Plane(new Vector3(0, -1, 0), 1e6)];
    clip.clipIntersection = walk;
    const set = () => {
      const prior = gl.getRenderTarget();
      gl.setRenderTarget(RESET);
      gl.render(CLIP_SCENE, camera);
      gl.setRenderTarget(prior);
    };
    const meshesCut = [...tower.values()];
    for (let i = 0; i < meshesCut.length;) {
      const deadline = await idle();
      if (!live()) return;
      set();
      do gl.compile(meshesCut[i++], camera, scene);
      while (i < meshesCut.length && deadline !== null && deadline.timeRemaining() > 6);
    }
  }
  if (!live()) return;
  reset();
  // Then wait, without blocking, for the driver to finish linking them. Not
  // compileAsync: it throws if the group is taken down meanwhile (its
  // materials disposed), and can't be told to stop.
  const linking = [...gl.compile(root, camera, scene)];
  for (let n = 0; n < 300 && live(); n++) {
    const pending = linking.some((m) => {
      const program = (gl.properties.get(m) as { currentProgram?: { isReady(): boolean } }).currentProgram;
      return program !== undefined && !program.isReady();
    });
    if (!pending) return;
    await new Promise((r) => setTimeout(r, 16));
  }
}

let ENV: Texture | null = null;
function roomEnvironment(gl: WebGLRenderer): Texture {
  if (!ENV) {
    const pmrem = new PMREMGenerator(gl);
    ENV = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
  }
  return ENV;
}

/** Fills the shared lighting uniforms (roomLight.ts) for this apartment:
 *  its rooms' rectangles, which of their edges are walls, the windows, the
 *  lamps that are on, and each room's bounce light. */
function setRoomLight(apt: Apartment, built: BuiltInterior, top: number, night: boolean, walk: boolean) {
  const U = ROOM_UNIFORMS;
  const rects = apt.rooms.flatMap((room, i) => room.rects.map((r) => ({ r, i })));
  const touches = (a: Rect, b: Rect, side: number) => {
    const ov = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0) > 0.05;
    if (side === 0) return Math.abs(a[1] - b[3]) < 0.03 && ov(a[0], a[2], b[0], b[2]);
    if (side === 1) return Math.abs(a[3] - b[1]) < 0.03 && ov(a[0], a[2], b[0], b[2]);
    if (side === 2) return Math.abs(a[0] - b[2]) < 0.03 && ov(a[1], a[3], b[1], b[3]);
    return Math.abs(a[2] - b[0]) < 0.03 && ov(a[1], a[3], b[1], b[3]);
  };
  U.uNumRects.value = Math.min(rects.length, MAX_RECTS);
  rects.slice(0, MAX_RECTS).forEach(({ r, i }, k) => {
    U.uRects.value[k].set(r[0], r[1], r[2], r[3]);
    const open = [0, 1, 2, 3].map((side) => rects.some((o) => o.i === i && o.r !== r && touches(r, o.r, side)));
    U.uRectEdge.value[k].set(...(open.map((o) => (o ? 0 : 1)) as [number, number, number, number]));
    U.uRectRoom.value[k] = i;
  });
  const wins = built.windows.slice(0, MAX_WINDOWS);
  U.uNumWin.value = wins.length;
  wins.forEach((w, k) => {
    w.corners.forEach(([x, y, z], c) => U.uWin.value[k * 4 + c].copy(toWorld(x, y, z)));
    U.uWinRoom.value[k] = w.room;
  });
  const lamps = built.lamps.filter((l) => (night ? l.night : l.day)).slice(0, MAX_LAMPS);
  U.uNumLamp.value = lamps.length;
  lamps.forEach((l, k) => {
    const p = toWorld(...l.at);
    U.uLamp.value[k].set(p.x, p.y, p.z, l.power * (night ? 1 : 0.8));
    U.uLampRoom.value[k] = l.room;
  });
  U.uFloorY.value = top;
  U.uCeilH.value = walk ? ROOM_H : 99;
  U.uAO.value = walk ? 0.45 : 0.3;
  const sky = walk ? 2.4 : 1.2;
  if (night) U.uSky.value.set(0.015, 0.02, 0.035);
  else U.uSky.value.set(sky * 1.0, sky * 0.99, sky * 0.97);
  U.uLampColor.value.set(1.0, 0.72, 0.45);
  U.uOut.value.setScalar(walk || night ? 0 : 0.45);
  apt.rooms.slice(0, MAX_ROOMS).forEach((room, i) => {
    const glass = built.windows.filter((w) => w.room === i)
      .reduce((s, w) => s + Math.hypot(w.corners[1][0] - w.corners[0][0], w.corners[1][1] - w.corners[0][1]) * (w.corners[2][2] - w.corners[1][2]), 0);
    const ratio = glass / Math.max(room.area_m2, 1);
    const lit = lamps.filter((l) => l.room === i).reduce((s, l) => s + l.power, 0);
    const day = night ? 0 : (walk ? 0.12 + Math.min(0.5, ratio * 1.6) : 0.05);
    const warm = lit * 0.05 / Math.max(room.area_m2 / 10, 0.6);
    U.uRoomAmb.value[i].set(day * 1.0 + warm * 1.0, day * 0.97 + warm * 0.74, day * 0.92 + warm * 0.5);
  });
}
