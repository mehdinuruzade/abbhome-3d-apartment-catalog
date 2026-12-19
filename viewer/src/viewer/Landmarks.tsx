import { useEffect, useMemo, useRef, type CSSProperties, type RefObject } from "react";
import { useFrame } from "@react-three/fiber";
import { Html, Line } from "@react-three/drei";
import { Box3, DoubleSide, ExtrudeGeometry, Ray, Shape, ShapeGeometry, Vector2, Vector3, type Camera, type WebGLRenderer } from "three";
import type { Catalog } from "../catalog/catalog";
import type { Landmark, LandmarksFile } from "../catalog/types";
import { toWorld } from "./coords";
import { useLang, useT } from "../i18n";
import { LANDMARK_COLOUR, LANDMARK_ICON } from "./shared";

// Landmarks round the site and the names of the streets, from landmarks.json
// (OpenStreetMap). Each landmark is outlined on its roof with a pole and a card
// above it; a landmark beyond the mapped neighbours gets a plain massing of its
// mapped outline so there is a building to point at. Street names lie along
// their streets like name plates. Building coordinates (z up), inside the group
// rotated by BUILDING_ROTATION.

const POLE = 14;              // metres from the roof to the card
const DEFAULT_HEIGHT = 12;    // for a landmark with no mapped height or neighbour under it

export { LANDMARK_COLOUR, LANDMARK_ICON };

function inside([x, y]: [number, number], pts: [number, number][]) {
  let hit = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/** Where the distant city must leave room for a landmark: [x, y, radius]. */
export function landmarkClearings(data: LandmarksFile | null): [number, number, number][] {
  return (data?.landmarks ?? []).filter((l) => l.kind !== "park").map((l) => {
    const pts = [...(l.outline ?? []), ...(l.grounds ?? [])];
    const r = Math.max(15, ...pts.map(([x, y]) => Math.hypot(x - l.at[0], y - l.at[1])));
    return [l.at[0], l.at[1], r + 10];
  });
}

interface Placed extends Landmark {
  roof: number;
  massing: boolean;           // not among the mapped neighbours: draw it ourselves
  distance: number;           // metres from the new building's centre
}

export function Landmarks({ catalog, visible }: { catalog: Catalog; visible: boolean }) {
  const data = catalog.landmarks;
  const placed = useMemo((): Placed[] => (data?.landmarks ?? []).map((l) => {
    const block = (catalog.dressing.blocks ?? []).find(([, , outline]) => inside(l.at, outline));
    return {
      ...l,
      roof: l.kind === "park" ? 0.2 : l.height ?? block?.[0] ?? DEFAULT_HEIGHT,
      massing: !block && !!l.outline,
      distance: Math.hypot(l.at[0] - catalog.centre[0], l.at[1] - catalog.centre[1]),
    };
  }), [data, catalog.dressing.blocks, catalog.centre]);
  // The towers in world coordinates (cores and landings included), for hiding labels behind them.
  TOWERS.splice(0, TOWERS.length, ...catalog.towers.map(({ rect: [x0, y0, x1, y1] }) =>
    new Box3(new Vector3(x0, 0, -(y1 + 2.2)), new Vector3(x1, 54, -(y0 - 2.2)))));
  // Where the interface lies over the scene, read once a frame before the labels look.
  useFrame(({ gl }) => { if (visible) readInterface(gl); }, -1);
  if (!data) return null;
  return (
    <group>
      {placed.map((l) => <LandmarkMarker key={l.label} landmark={l} show={visible} />)}
      {visible && data.streets.flatMap((s) => s.labels.map(([x, y, angle], i) => (
        <StreetName key={`${s.name}-${i}`} name={s.name} x={x} y={y} angle={angle} />
      )))}
    </group>
  );
}

function LandmarkMarker({ landmark: l, show }: { landmark: Placed; show: boolean }) {
  const colour = LANDMARK_COLOUR[l.kind];
  const geometry = useMemo(() => {
    if (!l.massing || !l.outline) return null;
    const shape = new Shape(l.outline.map(([x, y]) => new Vector2(x, y)));
    return new ExtrudeGeometry(shape, { depth: l.roof, bevelEnabled: false });
  }, [l]);
  const yard = useMemo(() => {
    if (!l.grounds) return null;
    const ring = [...l.grounds, l.grounds[0]].map(([x, y]) => [x, y, 0.09] as [number, number, number]);
    return { ring, fill: new ShapeGeometry(new Shape(l.grounds.map(([x, y]) => new Vector2(x, y)))) };
  }, [l]);
  const ring = useMemo(() => {
    const pts = l.outline ?? square(l.at, 6);
    return [...pts, pts[0]].map(([x, y]) => [x, y, l.roof + 0.45] as [number, number, number]);
  }, [l]);
  const [x, y] = l.at;
  const card = useRef<HTMLDivElement>(null);
  const t = useT();
  const lang = useLang();
  const anchor = useMemo(() => toWorld(x, y, l.roof + POLE), [x, y, l.roof]);
  useTowerOcclusion(card, anchor, lang);
  return (
    <>
      {geometry && (
        <mesh geometry={geometry} castShadow receiveShadow>
          <meshStandardMaterial color="#e6dfd2" roughness={0.85} />
        </mesh>
      )}
      <group visible={show}>
        {yard && (
          <>
            {/* The plot, tinted on the ground with its edge drawn. */}
            <mesh geometry={yard.fill} position={[0, 0, 0.08]} renderOrder={1}>
              <meshBasicMaterial color={colour} transparent opacity={l.kind === "park" ? 0.05 : 0.16} depthWrite={false} side={DoubleSide} toneMapped={false} />
            </mesh>
            <Line points={yard.ring} color={colour} lineWidth={2} dashed dashSize={2} gapSize={1.2} />
          </>
        )}
        {l.kind !== "park" && <Line points={ring} color={colour} lineWidth={3} />}
        <Line points={[[x, y, l.roof], [x, y, l.roof + POLE]]} color={colour} lineWidth={2} />
        <mesh position={[x, y, l.roof + 0.4]}>
          <sphereGeometry args={[0.7, 16, 12]} />
          <meshBasicMaterial color={colour} toneMapped={false} />
        </mesh>
      </group>
      {show && (
        <Html position={[x, y, l.roof + POLE]} zIndexRange={[18, 0]} style={{ pointerEvents: "none" }}>
          <div ref={card} className="landmark-label" style={{ "--lm": colour } as CSSProperties}>
            <span className="landmark-icon"><svg viewBox="0 0 24 24" aria-hidden="true">{LANDMARK_ICON[l.kind]}</svg></span>
            <span>
              <strong>{lang === "az" ? l.label_az : l.label}</strong>
              <small>{l.alias ?? (lang === "az" ? l.label : l.label_az)} · {t.away(l.distance)}</small>
            </span>
          </div>
        </Html>
      )}
    </>
  );
}

// The new towers in world coordinates: labels one stands in front of are
// hidden rather than drawn over its facade.
const TOWERS: Box3[] = [];
const ray = new Ray(), hit = new Vector3();

function behindTower(camera: Camera, point: Vector3) {
  ray.origin.copy(camera.position);
  ray.direction.copy(point).sub(camera.position);
  const far = ray.direction.length();
  ray.direction.normalize();
  return TOWERS.some((box) => !box.containsPoint(camera.position) &&
    ray.intersectBox(box, hit) !== null && hit.distanceTo(camera.position) < far - 0.5);
}

// The interface over the scene (panels, the hint, the tap card) in screen
// pixels, and the canvas's own place on the page: a label never sits on them.
const UI: [number, number, number, number][] = [];
const CANVAS = { left: 0, top: 0, width: 1, height: 1 };
const PAD = 6;
function readInterface(gl: WebGLRenderer) {
  const c = gl.domElement.getBoundingClientRect();
  Object.assign(CANVAS, { left: c.left, top: c.top, width: c.width || 1, height: c.height || 1 });
  UI.length = 0;
  const root = gl.domElement.closest(".catalog") ?? document;
  root.querySelectorAll<HTMLElement>(".panel, .hint, .tooltip").forEach((el) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true }))) return;
    UI.push([r.left - PAD, r.top - PAD, r.right + PAD, r.bottom + PAD]);
  });
}

const projected = new Vector3();
/** The anchor's place on the page, in CSS pixels. */
function onScreen(camera: Camera, anchor: Vector3): [number, number] | null {
  projected.copy(anchor).project(camera);
  if (projected.z > 1) return null;                  // behind the camera
  return [CANVAS.left + ((projected.x + 1) / 2) * CANVAS.width, CANVAS.top + ((1 - projected.y) / 2) * CANVAS.height];
}
// Hide the entire label at the canvas edge, including in embedded views.
const labelBlocked = (l: number, t: number, r: number, b: number) =>
  l < CANVAS.left + PAD || t < CANVAS.top + PAD ||
  r > CANVAS.left + CANVAS.width - PAD || b > CANVAS.top + CANVAS.height - PAD ||
  UI.some(([ul, ut, ur, ub]) => l < ur && r > ul && t < ub && b > ut);

/** The element's size, measured once (and again when its text changes with the language). */
function useSize(ref: RefObject<HTMLElement>, key: unknown) {
  const size = useRef<[number, number]>([0, 0]);
  useEffect(() => { size.current = [0, 0]; }, [key]);
  return () => {
    if (!size.current[0] && ref.current) size.current = [ref.current.offsetWidth, ref.current.offsetHeight];
    return size.current;
  };
}

/** Fades the card out while the tower hides its anchor or while it would sit on
 *  the interface. The card stands centred above its anchor (.landmark-label). */
function useTowerOcclusion(ref: RefObject<HTMLElement>, anchor: Vector3, key: unknown) {
  const size = useSize(ref, key);
  useFrame(({ camera }) => {
    if (!ref.current) return;
    const at = onScreen(camera, anchor);
    const [w, h] = at ? size() : [0, 0];          // measured only when on screen (hidden ones measure 0)
    if (!at || behindTower(camera, anchor)) {
      ref.current.style.opacity = "0";
      return;
    }
    // Near the rail or screen edge, let the card extend to one side of
    // its pole. Never move a marker whose anchor is itself off screen.
    const [x, y] = at;
    const left = x < CANVAS.left || x > CANVAS.left + CANVAS.width || y > CANVAS.top + CANVAS.height
      ? undefined : [x - w/2, x - w - 6, x + 6].find((l) => !labelBlocked(l, y - h - 6, l + w, y - 6));
    if (left !== undefined) ref.current.style.transform = `translate(${left - x}px, -100%)`;
    ref.current.style.opacity = left === undefined ? "0" : "1";
  });
}

const square = ([x, y]: [number, number], r: number): [number, number][] =>
  [[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r]];


/** A street's name lying along it: turned each frame to follow the street as
 *  the camera sees it, never upside down. */
function StreetName({ name, x, y, angle }: { name: string; x: number; y: number; angle: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const ends = useMemo(() => {
    const a = (angle * Math.PI) / 180;
    return [toWorld(x - Math.cos(a) * 6, y - Math.sin(a) * 6, 0.3), toWorld(x + Math.cos(a) * 6, y + Math.sin(a) * 6, 0.3)];
  }, [x, y, angle]);
  const p = useMemo(() => [new Vector3(), new Vector3()], []);
  const anchor = useMemo(() => toWorld(x, y, 0.3), [x, y]);
  const measure = useSize(ref, name);
  useFrame(({ camera, size }) => {
    if (!ref.current) return;
    p[0].copy(ends[0]).project(camera);
    p[1].copy(ends[1]).project(camera);
    let deg = (Math.atan2(-(p[1].y - p[0].y) * size.height, (p[1].x - p[0].x) * size.width) * 180) / Math.PI;
    if (deg > 90) deg -= 180;
    if (deg < -90) deg += 180;
    ref.current.style.transform = `rotate(${deg.toFixed(1)}deg)`;
    // The turned plate's box, centred on its anchor.
    const at = onScreen(camera, anchor);
    const [w, h] = at ? measure() : [0, 0];       // measured only when on screen (hidden ones measure 0)
    const a = (deg * Math.PI) / 180, bw = Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a)), bh = Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a));
    const covered = !at || labelBlocked(at[0] - bw / 2, at[1] - bh / 2, at[0] + bw / 2, at[1] + bh / 2);
    ref.current.style.opacity = covered || behindTower(camera, anchor) ? "0" : "1";
  });
  return (
    <Html position={[x, y, 0.3]} center zIndexRange={[17, 0]} style={{ pointerEvents: "none" }}>
      <div ref={ref} className="street-label">{name}</div>
    </Html>
  );
}
