import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Html, Line } from "@react-three/drei";
import { useThree, type ThreeEvent } from "@react-three/fiber";
import {
  CanvasTexture, type Camera, type Group, type Object3D, type Material, Mesh, MeshBasicMaterial, Plane, PlaneGeometry, PMREMGenerator, Scene, type Texture,
  SRGBColorSpace, Vector3, WebGLRenderTarget, type WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { cellsOf, roomAnchor, type Catalog } from "../catalog/catalog";
import { doorLeafTip, interiorOf, itemPoint, itemRect, type Point, type Rect } from "../catalog/interior";
import type { Apartment } from "../catalog/types";
import { roomName, useT } from "../i18n";
import { toWorld } from "./coords";
import { outlineRects } from "./geometry";
import { balconyOf, type Finish, type InsideMode } from "./shared";
import { buildInterior, FLOOR_MATS, ROOM_H, type BuiltInterior } from "./interiorBuild";
import { makeInteriorMaterials, SEE_THROUGH, type IMat } from "./interiorMaterials";
import { LOW_POWER } from "./assets";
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
export const FLOOR_OFFSET = 0.03;

/** The apartment's floor surface, building z: just over the floor's base. */
export function floorTop(catalog: Catalog, apt: Apartment) {
  return (catalog.floors.find((f) => f.floor === apt.floor)?.z[0] ?? 0) + FLOOR_OFFSET;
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
    return { mid, rooms, door: d };
  });
}

/** Compose a diagonal view of the main furniture where possible. Balconies
 *  keep their perpendicular outward view for comparisons between floors. */
export function roomShot(catalog: Catalog, apt: Apartment, i: number): { eye: [number, number]; dir: [number, number] } {
  const room = apt.rooms[i];
  const R = mainRect(room.rects);
  const [ax, ay] = roomAnchor(room);
  const { walls, items, doors } = interiorOf(catalog, apt);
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
  const feature = { bedroom: "bed", living: "sofa", kitchen: "kitchen", bathroom: "basin", hall: null, balcony: null }[room.kind];
  const focal = items.find((it) => it.kind === feature && contains(R, ...itemPoint(it, 0, it.d / 2)));
  if (focal) {
    const [mx, my] = itemPoint(focal, 0, focal.d * 0.6);
    const [nx, ny] = itemPoint(focal, 0, 1);
    const target: Point = [mx * 0.72 + ax * 0.28, my * 0.72 + ay * 0.28];
    // Frame the worktop and seating together when entering an open kitchen.
    const counter = room.kitchenette && items.find((it) => it.kind === "kitchen" && contains(R, ...it.at));
    if (counter) {
      const [kx, ky] = itemPoint(counter, 0, counter.d / 2);
      target[0] = (mx + kx) / 2;
      target[1] = (my + ky) / 2;
    }
    const obstacles = items.filter((it) => it.kind !== "rug").map((it) => itemRect(it));
    const tall = doors.map((door): Rect => {
      const [x, y] = door.hinge, [u, v] = doorLeafTip(door);
      return [Math.min(x, u), Math.min(y, v), Math.max(x, u), Math.max(y, v)];
    });
    for (const it of items) if (["wardrobe", "fridge", "hall_storage", "shower"].includes(it.kind)) tall.push(itemRect(it));
    let best = -Infinity, eye: Point | undefined;
    for (let u = 0; u <= 8; u++) for (let v = 0; v <= 8; v++) {
      const x = R[0] + 0.42 + (R[2] - R[0] - 0.84) * u / 8;
      const y = R[1] + 0.42 + (R[3] - R[1] - 0.84) * v / 8;
      if (obstacles.some((r) => contains(r, x, y, 0.19))) continue;
      const dx = target[0] - x, dy = target[1] - y;
      if (tall.some((r) => [0, 0.12, 0.25, 0.45, 0.65].some((t) => contains(r, x + dx * t, y + dy * t, 0.2)))) continue;
      // Pull back for scale, favour the front of the piece and daylight ahead.
      const depth = (x - mx) * (nx - focal.at[0]) + (y - my) * (ny - focal.at[1]);
      const light = openings.length ? Math.min(...openings.map(([wx, wy]) => Math.hypot(x - wx, y - wy))) : 0;
      const score = Math.hypot(dx, dy) + 0.55 * depth + 0.22 * light;
      if (score > best) { best = score; eye = [x, y]; }
    }
    if (eye) return { eye, dir: unit(target[0] - eye[0], target[1] - eye[1]) };
  }
  if (openings.length) {
    const [mx, my] = openings.sort((p, q) => Math.hypot(p[0] - ax, p[1] - ay) - Math.hypot(q[0] - ax, q[1] - ay))[0];
    // Look square out of the window rather than at a slant.
    const raw = unit(mx - ax, my - ay);
    const dir: [number, number] = Math.abs(raw[0]) > Math.abs(raw[1]) ? [Math.sign(raw[0]), 0] : [0, Math.sign(raw[1])];
    const back = room.kind === "balcony" ? 0.35 : Math.min(1.4, 0.45 * Math.hypot(mx - ax, my - ay) + 0.5);
    return { eye: clear(catalog, apt, R, clamp([ax - dir[0] * back, ay - dir[1] * back])), dir };
  }
  // In a straight entry hall, start just inside the front door facing
  // the studio. Looking from the far end puts the viewer behind the leaf.
  if (room.kind === "hall" && room.rects.length === 1) {
    const links = doorways(catalog, apt).filter((d) => d.rooms.includes(i));
    const entry = links.find((d) => d.rooms.includes(-1));
    const studio = links.find((d) => d.rooms.some((j) => apt.rooms[j]?.kitchenette));
    if (entry && studio) {
      // Step beyond the latch so the door can close behind the viewer.
      const { a, b, hinge, width } = entry.door;
      const latch = hinge === a ? b : a;
      const step = 0.35 / width;
      const eye = clear(catalog, apt, R, clamp([
        latch[0] + (latch[0] - hinge[0]) * step,
        latch[1] + (latch[1] - hinge[1]) * step,
      ]));
      return { eye, dir: unit(studio.mid[0] - eye[0], studio.mid[1] - eye[1]) };
    }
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

// Mount a depth-tested plaque on the inside face, visible through open
// doorways but never through a wall. The swing normal points into the hall.
function EntranceSign({ mid, inward, top }: { mid: Point; inward: Point; top: number }) {
  const { entrance } = useT();
  const texture = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#332d28";
    ctx.fillRect(0, 0, 512, 128);
    ctx.strokeStyle = "#d2b890";
    ctx.lineWidth = 4;
    ctx.strokeRect(6, 6, 500, 116);
    ctx.fillStyle = "#fffaf0";
    ctx.font = "600 78px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(entrance, 256, 64, 460);
    const map = new CanvasTexture(canvas);
    map.colorSpace = SRGBColorSpace;
    return map;
  }, [entrance]);
  useEffect(() => () => texture.dispose(), [texture]);
  const [nx, ny] = inward;
  return (
    <mesh name={entrance} position={[mid[0] + nx * 0.032, mid[1] + ny * 0.032, top + 1.52]}
      rotation={[Math.PI / 2, 0, Math.atan2(nx, -ny), "ZXY"]}>
      <planeGeometry args={[0.44, 0.11]} />
      <meshBasicMaterial map={texture} toneMapped={false} />
    </mesh>
  );
}

// Hide markers that would be cut in half by the edge of the viewport.
const doorPosition = new Vector3();
function projectDoor(object: Object3D, camera: Camera, { width, height }: { width: number; height: number }): [number, number] {
  doorPosition.setFromMatrixPosition(object.matrixWorld).project(camera);
  const x = width * (1 + doorPosition.x) / 2, y = height * (1 - doorPosition.y) / 2;
  return x < 62 || x > width - 62 || y < 24 || y > height - 24 ? [-200, -200] : [x, y];
}

/** Bake soft contact under furniture once, in plan metres. This keeps the
 *  shadow on the rugs too, without rendering the full site into a depth map. */
function floorShadows(catalog: Catalog, apt: Apartment) {
  const [x0, y0, x1, y1] = aptBounds(catalog, apt);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = LOW_POWER ? 384 : 512;
  const g = canvas.getContext("2d")!;
  const sx = canvas.width / (x1 - x0), sy = canvas.height / (y1 - y0);
  g.setTransform(sx, 0, 0, -sy, -x0 * sx, y1 * sy);
  g.fillStyle = "#20180f";
  for (const item of interiorOf(catalog, apt).items) {
    if (item.kind === "rug") continue;
    const open = ["coffee_table", "desk", "dining", "chair", "bistro"].includes(item.kind);
    const [a, b, c, d] = itemRect(item);
    for (let i = 0; i < 10; i++) {
      const pad = i * 0.04 - (open ? 0.17 : 0.11);
      const w = c - a + pad * 2, h = d - b + pad * 2;
      if (Math.min(w, h) <= 0) continue;
      g.globalAlpha = (open ? 0.032 : 0.073) * (1 - i / 10);
      g.beginPath();
      if (g.roundRect) g.roundRect(a - pad, b - pad, w, h, 0.12 + i * 0.015);
      else g.rect(a - pad, b - pad, w, h);
      g.fill();
    }
  }
  return new CanvasTexture(canvas);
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
   *  shaders compile a little at a time, then `onReady` signals
   *  the floor preview or requested room can be shown. */
  hidden?: boolean;
  /** The floor owns its own picking, labels and slab during a preview. */
  preview?: boolean;
  onReady?: () => void;
  /** The building's meshes that get cut open while inside (their materials' cut
   *  shaders are compiled ahead too). */
  cut?: (mesh: Mesh) => boolean;
}

/** The apartment's interior at full height (interiorBuild.ts) in its finish
 *  (interiorMaterials.ts), lit by its windows and lamps (roomLight.ts); a
 *  ceiling when stood in, labels on the floors in the dollhouse, and doorway
 *  markers to the next rooms. */
export function ApartmentInside({ catalog, apt, mode, finish, night, onRoom, hidden = false, preview = false, onReady, cut }: Props) {
  const t = useT();
  const top = floorTop(catalog, apt);
  const walk = mode !== "dollhouse";
  const here = typeof mode === "number" ? mode : mode === "balcony" ? balconyOf(apt) : -1;

  const built = useMemo(() => buildInterior(catalog, apt, top), [catalog, apt, top]);
  useEffect(() => () => {
    built.geoms.forEach((g) => g.dispose());
    built.ceiling.geoms.forEach((g) => g.dispose());
  }, [built]);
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
  const shadows = useMemo(() => floorShadows(catalog, apt), [catalog, apt]);
  useEffect(() => () => shadows.dispose(), [shadows]);
  const doors = useMemo(() => doorways(catalog, apt), [catalog, apt]);
  const entry = doors.find(({ door }) => door.entrance);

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
    const wait = kitIn ? Promise.resolve() : new Promise<void>((r) => setTimeout(r, 2200));
    wait.then(() => (live ? warmUp(gl, camera, scene, root.current, () => live, cutRef.current, walk) : undefined)).then(() => {
      if (live) ready.current?.();
    });
    return () => { live = false; };
  }, [hidden, kitIn, built, materials, gl, camera, scene, walk]);

  return (
    <>
      <group ref={root} visible={!hidden}>
        {walk && entry && <EntranceSign mid={entry.mid} inward={entry.door.swing} top={top} />}
        {[...built.geoms.entries()].map(([mat, geometry]) => (
          <mesh key={`${mat}-${geometry.uuid}`} geometry={geometry} material={materials[mat]}
            castShadow={!SEE_THROUGH.has(mat) && !FLOOR_MATS.has(mat)} receiveShadow
            onClick={FLOOR_MATS.has(mat) && !hidden && !preview ? onFloor : undefined} />
        ))}
        <group visible={walk}>
          {[...built.ceiling.geoms.entries()].map(([mat, geometry]) => (
            <mesh key={mat} geometry={geometry} material={materials[mat]} receiveShadow />
          ))}
        </group>
        <Suspense fallback={null}>
          <Boundary retries={2} fallback={() => null} onRetry={() => useGLTF.clear(KIT_URL())}>
            <Suspense fallback={null}>
              <FurnitureKit placements={built.kit} walk={walk} envIntensity={envIntensity} own={materials} env={env} night={night} />
              <Mounted onMount={kitArrived} />
            </Suspense>
          </Boundary>
        </Suspense>
      </group>
      {!hidden && !preview && !walk && (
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
          <Html key={k} calculatePosition={projectDoor} position={[d.mid[0], d.mid[1], top + 1.0]} center zIndexRange={[20, 0]}>
            <button className="door-marker" onClick={() => onRoom(to)} aria-label={`${t.goTo} ${roomName(apt.rooms[to], t)}`}>
              <span aria-hidden="true">→</span> {roomName(apt.rooms[to], t)}
            </button>
          </Html>
        );
      })}
      {!hidden && (
        <mesh position={[(bx0 + bx1) / 2, (by0 + by1) / 2, top + 0.018]}>
          <planeGeometry args={[bx1 - bx0, by1 - by0]} />
          <meshBasicMaterial transparent depthWrite={false} toneMapped={false} map={shadows} />
        </mesh>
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
 *  in short idle batches, then its shaders compiled a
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
  // Share one deadline across files. A delayed map must not hold up all
  // the decoded textures, or add a separate timeout per material.
  const until = performance.now() + 1800;
  while (textures.size && performance.now() < until) {
    const deadline = await idle();
    if (!live()) return;
    const start = performance.now();
    let uploaded = 0;
    for (const t of textures) {
      if (!t.image) continue;
      gl.initTexture(t);
      textures.delete(t);
      if (++uploaded >= 6 || performance.now() - start >= 5 || (deadline && deadline.timeRemaining() < 2)) break;
    }
    if (!uploaded) await new Promise((r) => setTimeout(r, 40));
  }
  if (!live()) return;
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
    const start = performance.now();
    do gl.compile(list[i++], camera, scene);
    while (i < list.length && performance.now() - start < 5 && (!deadline || deadline.timeRemaining() > 3));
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
      const start = performance.now();
      do gl.compile(meshesCut[i++], camera, scene);
      while (i < meshesCut.length && performance.now() - start < 5 && (!deadline || deadline.timeRemaining() > 3));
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
