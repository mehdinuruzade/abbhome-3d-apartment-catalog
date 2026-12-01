import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { ContactShadows, Html, Line } from "@react-three/drei";
import type { ThreeEvent } from "@react-three/fiber";
import { Color, type InstancedMesh } from "three";
import { cellsOf, ROOM_FILL, roomAnchor, type Catalog } from "../catalog/catalog";
import { interiorOf, itemRect, type Rect } from "../catalog/interior";
import type { Apartment } from "../catalog/types";
import { roomName, useT } from "../i18n";
import { toWorld } from "./coords";
import { outlineRects, placeBoxes } from "./geometry";
import {
  DARK_FLOORS, FINISH_CODE, floorTileMaterial, HEAD, Instances, partsOf, Rounded, SOFT, wallBoxes,
  type Box, type Finish, type Mat,
} from "./Interiors";

// The selected apartment on its own, at full height and at its real floor
// level: a dollhouse seen from above with the tower cut away at its floor, or
// stood in at eye height, room by room or on the balcony, with the real
// building and city round it. Building coordinates, inside the group rotated
// by BUILDING_ROTATION.

/** Dollhouse, the balcony, or a room (its index in apt.rooms) to stand in. */
export type InsideMode = "dollhouse" | "balcony" | number;

export const ROOM_H = 2.75;     // floor to ceiling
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

export const balconyOf = (apt: Apartment) => apt.rooms.findIndex((r) => r.kind === "balcony");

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
    return { eye: clamp([ax - dir[0] * back, ay - dir[1] * back]), dir };
  }
  // No window: stand at the end of the room nearest its door and look down its length.
  const alongX = R[2] - R[0] >= R[3] - R[1];
  const [cx, cy] = [(R[0] + R[2]) / 2, (R[1] + R[3]) / 2];
  const ends: [number, number][] = alongX ? [[R[0] + 0.4, cy], [R[2] - 0.4, cy]] : [[cx, R[1] + 0.4], [cx, R[3] - 0.4]];
  const door = doorways(catalog, apt).filter((d) => d.rooms.includes(i))
    .sort((p, q) => Math.hypot(p.mid[0] - cx, p.mid[1] - cy) - Math.hypot(q.mid[0] - cx, q.mid[1] - cy))[0];
  const near = door ? Math.hypot(ends[0][0] - door.mid[0], ends[0][1] - door.mid[1]) < Math.hypot(ends[1][0] - door.mid[0], ends[1][1] - door.mid[1]) : true;
  const [from, to] = near ? ends : [ends[1], ends[0]];
  return { eye: from, dir: unit(to[0] - from[0], to[1] - from[1]) };
}

interface Props {
  catalog: Catalog;
  apt: Apartment;
  mode: InsideMode;
  finish: Finish;
  night: boolean;
  /** Stand in a room (a click on its floor, its label or a doorway marker). */
  onRoom: (room: number) => void;
}

/** The apartment's interior at full height, with its floors in their
 *  finishes, lamps, curtains and pictures; a ceiling when stood in, labels on
 *  the floors in the dollhouse, and doorway markers to the next rooms. */
export function ApartmentInside({ catalog, apt, mode, finish, night, onRoom }: Props) {
  const t = useT();
  const top = floorTop(catalog, apt);
  const walk = mode !== "dollhouse";
  const here = typeof mode === "number" ? mode : mode === "balcony" ? balconyOf(apt) : -1;

  const groups = useMemo(() => {
    const out = new Map<Mat, Box[]>();
    const add = (mat: Mat, [x0, y0, z0, x1, y1, z1]: Box) => {
      if (!out.has(mat)) out.set(mat, []);
      out.get(mat)!.push([x0, y0, top + z0, x1, y1, top + z1]);
    };
    const { walls, doors, items } = interiorOf(catalog, apt);
    for (const w of walls) wallBoxes(w, add, ROOM_H);
    // Door leaves (open, 2.05 m high), frames and the wall over each opening.
    for (const { a, b, hinge: [hx, hy], swing: [sx, sy], width } of doors) {
      const [tx, ty] = [hx + sx * width, hy + sy * width];
      add("door", sx !== 0
        ? [Math.min(hx, tx), hy - 0.02, 0, Math.max(hx, tx), hy + 0.02, 2.05]
        : [hx - 0.02, Math.min(hy, ty), 0, hx + 0.02, Math.max(hy, ty), 2.05]);
      const horizontal = Math.abs(a[1] - b[1]) < 1e-3;
      const [lo, hi] = horizontal ? [Math.min(a[0], b[0]), Math.max(a[0], b[0])] : [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
      const across = (u0: number, u1: number, depth: number, z0: number, z1: number): Box => horizontal
        ? [u0, a[1] - depth / 2, z0, u1, a[1] + depth / 2, z1]
        : [a[0] - depth / 2, u0, z0, a[0] + depth / 2, u1, z1];
      add("wall", across(lo, hi, 0.1, 2.1, ROOM_H));
      add("skirting", across(lo - 0.05, lo, 0.14, 0, 2.1));
      add("skirting", across(hi, hi + 0.05, 0.14, 0, 2.1));
      add("skirting", across(lo - 0.05, hi + 0.05, 0.14, 2.05, 2.1));
    }
    for (const item of items) {
      for (const [mat, u0, v0, z0, u1, v1, z1] of partsOf(item, ROOM_H)) {
        const [x0, y0, x1, y1] = itemRect(item, u0, v0, u1, v1);
        add(mat, [x0, y0, z0, x1, y1, z1]);
      }
    }
    // Curtains either side of the windows of living rooms and bedrooms, on a rail.
    for (const w of walls) {
      if (w.kind !== "window") continue;
      const [mx, my] = [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2];
      const i = apt.rooms.findIndex((r) => (r.kind === "living" || r.kind === "bedroom") && r.rects.some((R) => onEdge(R, mx, my)));
      if (i < 0) continue;
      const [ax, ay] = roomAnchor(apt.rooms[i]);
      const horizontal = Math.abs(w.a[1] - w.b[1]) < 1e-3;
      const inward = horizontal ? Math.sign(ay - my) : Math.sign(ax - mx);
      const [lo, hi] = horizontal ? [Math.min(w.a[0], w.b[0]), Math.max(w.a[0], w.b[0])] : [Math.min(w.a[1], w.b[1]), Math.max(w.a[1], w.b[1])];
      const at = (horizontal ? my : mx) + inward * 0.22;
      const panel = (u0: number, u1: number, d: number, z0: number, z1: number): Box => horizontal
        ? [u0, Math.min(at, at + inward * d), z0, u1, Math.max(at, at + inward * d), z1]
        : [Math.min(at, at + inward * d), u0, z0, Math.max(at, at + inward * d), u1, z1];
      add("curtain", panel(lo - 0.15, lo + 0.3, 0.1, 0.04, HEAD + 0.15));
      add("curtain", panel(hi - 0.3, hi + 0.15, 0.1, 0.04, HEAD + 0.15));
      add("frame", panel(lo - 0.2, hi + 0.2, 0.03, HEAD + 0.15, HEAD + 0.18));
    }
    // A lamp in the middle of each room's ceiling, the ceiling itself when stood in.
    apt.rooms.forEach((room) => {
      const [cx, cy] = roomAnchor(room);
      if (!walk) return;       // no ceiling over the dollhouse, so no lamps either
      if (room.kind !== "balcony") add("lamp", [cx - 0.22, cy - 0.22, ROOM_H - 0.06, cx + 0.22, cy + 0.22, ROOM_H]);
      for (const [x0, y0, x1, y1] of room.rects) add("ceiling", [x0, y0, ROOM_H, x1, y1, ROOM_H + 0.05]);
    });
    return [...out.entries()];
  }, [catalog, apt, top, walk]);

  // The floors, room by room, in the package's finishes; clicking one stands you in that room.
  const tiles = useMemo(() => apt.rooms.flatMap((room, i) => room.rects.map((rect) => ({ rect, i, kind: room.kind }))), [apt]);
  const finishes = useMemo(() => new Float32Array(tiles.map((x) => FINISH_CODE[x.kind])), [tiles]);
  const tileRef = useRef<InstancedMesh>(null!);
  const tileMaterial = useMemo(() => floorTileMaterial(true), []);
  useEffect(() => () => tileMaterial.dispose(), [tileMaterial]);
  useLayoutEffect(() => {
    placeBoxes(tileRef.current, tiles.map(({ rect: [x0, y0, x1, y1] }) => [x0, y0, top - 0.12, x1, y1, top]));
    const c = new Color();
    tiles.forEach(({ kind }, k) => tileRef.current.setColorAt(k, c.set(finish === "dark" ? DARK_FLOORS[kind] : ROOM_FILL[kind])));
    tileRef.current.instanceColor!.needsUpdate = true;
  }, [tiles, top, finish]);
  const onFloor = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 4 || e.instanceId === undefined) return;
    e.stopPropagation();
    onRoom(tiles[e.instanceId].i);
  };

  // In the dollhouse, the rest of the floor as a pale plate with the other apartments outlined.
  const tower = catalog.towerById.get(apt.tower)!;
  const others = useMemo(() => outlineRects(
    catalog.apartments.filter((a) => a.tower === apt.tower && a.floor === apt.floor && a.id !== apt.id)
      .map((a) => cellsOf(catalog, a).map((c) => c.rect)), top - 0.01), [catalog, apt, top]);
  const [bx0, by0, bx1, by1] = aptBounds(catalog, apt);
  const shadowAt = toWorld((bx0 + bx1) / 2, (by0 + by1) / 2, top + 0.003);
  const glow = night ? 0.1 : 0.06;     // a little bounce light, so rooms out of the sun aren't black
  const lamps = apt.rooms.filter((r) => r.kind !== "balcony").map(roomAnchor);
  const doors = useMemo(() => doorways(catalog, apt), [catalog, apt]);

  return (
    <>
      {groups.map(([mat, boxes]) => SOFT.has(mat)
        ? <Rounded key={`${mat}-${finish}`} mat={mat} boxes={boxes} night={night} finish={finish} glow={glow} />
        : <Instances key={`${mat}-${boxes.length}-${finish}`} mat={mat} boxes={boxes} night={night} finish={finish} glow={glow} />)}
      <instancedMesh ref={tileRef} args={[undefined, undefined, tiles.length]} material={tileMaterial} receiveShadow
        frustumCulled={false} onClick={onFloor}>
        <boxGeometry>
          <instancedBufferAttribute attach="attributes-aFinish" args={[finishes, 1]} />
        </boxGeometry>
      </instancedMesh>
      {night && lamps.map(([x, y], k) => (
        <pointLight key={k} position={[x, y, top + ROOM_H - 0.35]} intensity={3.2} distance={7} decay={1.6} color="#ffd6a0" />
      ))}
      {!walk && (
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
      {walk && doors.filter((d) => d.rooms.includes(here) && d.rooms.every((r) => r >= 0)).map((d, k) => {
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
      <group rotation={[Math.PI / 2, 0, 0]}>
        <ContactShadows key={`${apt.id}-${walk}`} frames={1} position={shadowAt.toArray()} scale={[bx1 - bx0 + 1, by1 - by0 + 1]}
          resolution={512} far={1.2} blur={2.2} opacity={0.45} color="#2a2622" />
      </group>
    </>
  );
}
