import { useMemo, useRef, type CSSProperties, type ReactNode, type RefObject } from "react";
import { useFrame } from "@react-three/fiber";
import { Html, Line } from "@react-three/drei";
import { Box3, DoubleSide, ExtrudeGeometry, Ray, Shape, ShapeGeometry, Vector2, Vector3, type Camera } from "three";
import type { Catalog } from "../catalog/catalog";
import type { Landmark, LandmarkKind, LandmarksFile } from "../catalog/types";
import { toWorld } from "./coords";
import { useLang, useT } from "../i18n";

// Landmarks round the site and the names of the streets, from landmarks.json
// (OpenStreetMap). Each landmark is outlined on its roof with a pole and a card
// above it; a landmark beyond the mapped neighbours gets a plain massing of its
// mapped outline so there is a building to point at. Street names lie along
// their streets like name plates. Building coordinates (z up), inside the group
// rotated by BUILDING_ROTATION.

const POLE = 14;              // metres from the roof to the card
const DEFAULT_HEIGHT = 12;    // for a landmark with no mapped height or neighbour under it

export const LANDMARK_COLOUR: Record<LandmarkKind, string> = {
  school: "#d18f00", kindergarten: "#d9487f", mall: "#7247c9", government: "#1d7a58",
};

export const LANDMARK_ICON: Record<LandmarkKind, ReactNode> = {
  school: <path d="M12 4 2 9l10 5 8-4v6h2V9L12 4zm-6 8.2V16c0 1.7 2.7 3 6 3s6-1.3 6-3v-3.8l-6 3-6-3z" />,
  kindergarten: <path d="M12 3a3 3 0 1 1 0 6 3 3 0 0 1 0-6zm-5 7h10l-1.5 5H14l-.6 6h-2.8l-.6-6H8.5L7 10z" />,
  mall: <path d="M7 7V6a5 5 0 0 1 10 0v1h3l-1 14H5L4 7h3zm2 0h6V6a3 3 0 0 0-6 0v1z" />,
  government: <path d="M12 2 2 7v2h20V7L12 2zM4 10v8h3v-8H4zm6.5 0v8h3v-8h-3zM17 10v8h3v-8h-3zM2 20v2h20v-2H2z" />,
};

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
  return (data?.landmarks ?? []).map((l) => {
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
      roof: l.height ?? block?.[0] ?? DEFAULT_HEIGHT,
      massing: !block && !!l.outline,
      distance: Math.hypot(l.at[0] - catalog.centre[0], l.at[1] - catalog.centre[1]),
    };
  }), [data, catalog.dressing.blocks, catalog.centre]);
  // The towers in world coordinates (cores and landings included), for hiding labels behind them.
  TOWERS.splice(0, TOWERS.length, ...catalog.towers.map(({ rect: [x0, y0, x1, y1] }) =>
    new Box3(new Vector3(x0, 0, -(y1 + 2.2)), new Vector3(x1, 54, -(y0 - 2.2)))));
  if (!data) return null;
  return (
    <group visible={visible}>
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
  useTowerOcclusion(card, anchor);
  return (
    <>
      {geometry && (
        <mesh geometry={geometry} castShadow receiveShadow>
          <meshStandardMaterial color="#e6dfd2" roughness={0.85} />
        </mesh>
      )}
      {yard && (
        <>
          {/* The plot, tinted on the ground with its edge drawn. */}
          <mesh geometry={yard.fill} position={[0, 0, 0.08]} renderOrder={1}>
            <meshBasicMaterial color={colour} transparent opacity={0.16} depthWrite={false} side={DoubleSide} toneMapped={false} />
          </mesh>
          <Line points={yard.ring} color={colour} lineWidth={2} dashed dashSize={2} gapSize={1.2} />
        </>
      )}
      <Line points={ring} color={colour} lineWidth={3} />
      <Line points={[[x, y, l.roof], [x, y, l.roof + POLE]]} color={colour} lineWidth={2} />
      <mesh position={[x, y, l.roof + 0.4]}>
        <sphereGeometry args={[0.7, 16, 12]} />
        <meshBasicMaterial color={colour} toneMapped={false} />
      </mesh>
      {show && (
        <Html position={[x, y, l.roof + POLE]} zIndexRange={[18, 0]} style={{ pointerEvents: "none" }}>
          <div ref={card} className="landmark-label" style={{ "--lm": colour } as CSSProperties}>
            <span className="landmark-icon"><svg viewBox="0 0 24 24" aria-hidden="true">{LANDMARK_ICON[l.kind]}</svg></span>
            <span>
              <strong>{lang === "az" ? l.label_az : l.label}</strong>
              <small>{lang === "az" ? l.label : l.label_az} · {t.away(l.distance)}</small>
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

/** Fades the element out while the tower hides its anchor. */
function useTowerOcclusion(ref: RefObject<HTMLElement>, anchor: Vector3) {
  useFrame(({ camera }) => {
    if (ref.current) ref.current.style.opacity = behindTower(camera, anchor) ? "0" : "1";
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
  useFrame(({ camera, size }) => {
    if (!ref.current) return;
    ref.current.style.opacity = behindTower(camera, anchor) ? "0" : "1";
    p[0].copy(ends[0]).project(camera);
    p[1].copy(ends[1]).project(camera);
    let deg = (Math.atan2(-(p[1].y - p[0].y) * size.height, (p[1].x - p[0].x) * size.width) * 180) / Math.PI;
    if (deg > 90) deg -= 180;
    if (deg < -90) deg += 180;
    ref.current.style.transform = `rotate(${deg.toFixed(1)}deg)`;
  });
  return (
    <Html position={[x, y, 0.3]} center zIndexRange={[17, 0]} style={{ pointerEvents: "none" }}>
      <div ref={ref} className="street-label">{name}</div>
    </Html>
  );
}
