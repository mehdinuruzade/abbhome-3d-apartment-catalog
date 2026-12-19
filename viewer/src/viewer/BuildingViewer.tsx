import "./retry";             // three's loaders try a dropped request again (before anything loads)
import { memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ElementRef } from "react";
import type CameraControlsImpl from "camera-controls";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { CameraControls, ContactShadows, Html, Line, PerformanceMonitor } from "@react-three/drei";
import { useKeyboardWalk } from "./useKeyboardWalk";
import { useGLTF } from "./gltf";     // with the Draco decoder served from web/draco/
import {
  AgXToneMapping, Box3, Color, InstancedMesh, MathUtils, Mesh, MeshStandardMaterial, Object3D, PerspectiveCamera, Plane, Raycaster, RepeatWrapping, Spherical, SRGBColorSpace, TextureLoader, Vector3, type Material,
  type Camera, type Group, type Texture,
} from "three";
import { cellsOf, ROOM_FILL, roomAnchor, STATUS, towerCentre, type Catalog } from "../catalog/catalog";
import type { Apartment, Cell, Facade, Room, RoomKind, Tower } from "../catalog/types";
import type { SunDay } from "../sun/solar";
import { Atmosphere, type TimeOfDay } from "./Atmosphere";
import { BUILDING_ROTATION, toWorld } from "./coords";
import { SiteDressing } from "./Dressing";
import { FacadeSun, SunPath } from "./SunPath";
import { NightGlow } from "./NightGlow";
import { PostEffects } from "./PostEffects";
import { Snapshot } from "./Snapshot";
import { Rooftops } from "./Rooftops";
import { Surroundings } from "./Surroundings";
import { landmarkClearings, Landmarks } from "./Landmarks";
import { FINISH_CODE, FloorInteriors, floorTileMaterial, WALL_H, type Finish } from "./Interiors";
import { aptBounds, ApartmentInside, balconyOf, EYE, FLOOR_OFFSET, ROOM_H, floorTop, roomShot, type InsideMode } from "./Inside";
import { insidePolygon, outlineRects, placeBoxes, prismEdges, shellGeometry, type Box, type Pt, type Rect } from "./geometry";
import { roomName, useT } from "../i18n";
import {
  addFoliage, addGroundWear, addRoomsBehindGlass, addSurfaceDetail, addWeathering, DETAILED, FOLIAGE, NIGHT, WORN,
} from "./surfaces";
import { speckle, windowAtlas, WINDOW_COLS, WINDOW_ROWS } from "./textures";
import { GROUND_URL, LOW_POWER } from "./assets";
import { bakeLight } from "./baked";
import { BakedLight } from "./BakedLight";
import { Reflections, reflect } from "./reflections";
import type { CameraCommands, CameraPreset, Hover, PickKind, PointerInfo } from "./shared";

// The interface's types and camera names live in ./shared (free of three.js,
// so the catalog can use them before this scene is loaded).
export { CAMERA_PRESETS } from "./shared";
export type { CameraCommands, CameraPreset, Hover, PickKind, PointerInfo } from "./shared";

export interface BuildingViewerProps {
  catalog: Catalog;
  modelUrl: string;
  /** Under the pointer, or a row hovered in the results list. */
  hover: Hover | null;
  selected: Apartment | null;
  /** Apartments to tint by status (the filter results), or null for no tint. */
  highlighted: Apartment[] | null;
  /** Tower in focus (framed, and cut open in floor view), or null for the whole complex. */
  tower: string | null;
  /** Floor of `tower` shown cut open from above, or null. */
  floor: number | null;
  time: TimeOfDay;
  onHover: (hover: Hover | null, pointer: PointerInfo | null) => void;
  /** A click (or tap) on a tower, a floor or an apartment; `touch` when it was a tap. */
  onPick: (hover: Hover, kind: PickKind, pointer: PointerInfo, touch: boolean) => void;
  /** Picking a tower's badge on the complex view. */
  onTower?: (tower: string) => void;
  /** The sun study, when on: the day's sun path, and whether to tint sunlit sides.
   *  Where the sun stands now comes from SUN_STUDY. */
  sunStudy?: { day: SunDay; highlight: boolean } | null;
  camera: CameraCommands;
  /** The selected apartment seen from inside (dollhouse, a room, the balcony), or null. */
  inside: InsideMode | null;
  finish: Finish;
  onInsideRoom: (room: number) => void;
  keyboardEnabled: boolean;
  /** Build the selected apartment's inside in this mode without showing it yet
   *  (its pictures and shaders go to the graphics card a little at a time), then
   *  call `onInsideReady` with its id so we can reuse it across views. */
  prepareInside?: InsideMode | null;
  previewReady?: boolean;
  onInsideReady?: (aptId: string) => void;
  /** Goes up when live statuses or prices change (they change on the apartments in place). */
  salesVersion?: number;
  /** The model is loaded and in the scene. */
  onReady?: () => void;
}

const HOVER = "#5b9cff";
const SELECTED = "#2f6fff";
const TILE = { core: "#d6d2ca", empty: "#efefef", dimmed: "#c9c9c9", hovered: "#9cc3ff" };

// Materials of the site and neighbouring buildings: never cut away in floor view.
const SITE_MATERIALS = new Set([
  "ground", "footpath", "paving", "asphalt", "grass", "curb", "hedge", "flowers", "fence", "bark", "foliage",
  "foliage_dark", "context", "context_roof", "context_windows",
]);

const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const PLATE = 0.12;

// Drawing pixels per CSS pixel, by step (see `step` below). Phones and weak
// computers start lower: their screens are dense and their GPUs small.
const RESOLUTION = LOW_POWER ? [1.25, 1] : [2, 1.5, 1];

// Screen-space AO and SMAA only on request (`?fx=1`): the day's light and
// occlusion are baked (baked.ts), and the canvas's own antialiasing is cheaper.
const EFFECTS = !LOW_POWER && new URLSearchParams(location.search).get("fx") === "1";
// Materials of the ground, lit by the baked top-down map round the complex.
const GROUND_MATERIALS = new Set(["ground", "footpath", "paving", "asphalt", "grass", "curb", "paint", "rubber"]);
// Materials with a place in the model's occlusion atlas (blender/export_web.py AO_MATERIALS).
const ATLAS_MATERIALS = new Set(["stone", "glass", "wood", "wood_dark", "metal", "fascia", "fence"]);

export const BuildingViewer = memo(function BuildingViewer(props: BuildingViewerProps) {
  const { catalog, tower, floor, onHover, selected } = props;
  // Inside the selected apartment the floor view's plate gives way to the apartment itself.
  const inside = props.inside !== null && selected ? props.inside : null;
  const walking = inside !== null && inside !== "dollhouse";
  const level = inside !== null || floor === null || tower === null ? null : catalog.floors.find((f) => f.floor === floor) ?? null;
  // Use the same finished floor elevation as the room camera and dollhouse.
  const plateZ = level ? level.z[0] + FLOOR_OFFSET - PLATE : null;
  const preview = plateZ !== null && props.prepareInside === "dollhouse" && !!props.previewReady;
  // The dollhouse cuts the tower away at the apartment's floor; standing in it, the
  // tower stays whole round you but loses its solid core block.
  const clipAt = inside === "dollhouse" ? floorTop(catalog, selected!) - 0.02 : plateZ;
  const clipTower = inside !== null ? selected!.tower : tower;
  const plane = useMemo(() => new Plane(new Vector3(0, -1, 0)), []);
  const cutaway = useRef<Group>(null);
  // Standing in it, the tower keeps everything but the apartment's own volume,
  // where the modelled facade and core block would stand in the rooms.
  const hollow = useMemo(() => {
    if (!walking) return null;
    const [x0, y0, x1, y1] = aptBounds(catalog, selected!);
    const z = floorTop(catalog, selected!);
    return { tower: selected!.tower, box: [x0 - 0.02, y0 - 0.02, z - 0.05, x1 + 0.02, y1 + 0.02, z + 2.85] as Box };
  }, [walking, catalog, selected]);
  const ground = toWorld(catalog.centre[0], catalog.centre[1], 0.03);
  // Resolution: as sharp as the screen up to RESOLUTION[0] (2 drawing pixels per
  // CSS pixel on a capable device, so Retina screens are crisp), one step down
  // each time the frame rate falls and stays low, never back up (no flicker
  // between sizes). At the last step: one pixel per CSS pixel and no post effects.
  const [step, setStep] = useState(0);
  const slow = step === RESOLUTION.length - 1 && RESOLUTION.length > 1;
  const clearings = useMemo(() => landmarkClearings(catalog.landmarks), [catalog]);
  const selectedId = selected?.id ?? null;
  const onInsideReady = props.onInsideReady;
  const readyInside = useCallback(() => { if (selectedId) onInsideReady?.(selectedId); }, [selectedId, onInsideReady]);
  // The meshes Building cuts open while inside: the apartment's tower, the site's surfaces apart.
  const cutTower = selected?.tower ?? null;
  const cutWhileInside = useCallback((m: Mesh) => towerOf(m) === cutTower && !SITE_MATERIALS.has((m.material as Material).name),
    [cutTower]);
  return (
    <Canvas
      // No shadow map: shadows are baked (BakedLight).
      // Drawn only when something changes (the camera, a selection, a texture arriving): an idle catalog costs nothing.
      frameloop="demand"
      camera={{ fov: 38, near: 0.5, far: 6000 }}
      // The screen's own density, capped by the current step (never more than the screen has).
      dpr={[1, RESOLUTION[step]]}
      onCreated={({ gl, scene, get }) => {
        if (import.meta.env.DEV) Object.assign(window, { __scene: scene, __three: get });   // for debugging in the console
        gl.localClippingEnabled = true;
        gl.toneMapping = AgXToneMapping;
        gl.toneMappingExposure = 1.0;
      }}
      onPointerMissed={() => onHover(null, null)}
    >
      <color attach="background" args={[props.time === "night" ? "#0b111c" : "#a9c3dc"]} />
      {/* Ambient occlusion and antialiasing; phones and tablets go without (`?fx=0` turns them off). */}
      <Settle watch={[props.tower, props.floor, props.selected?.id, props.time, props.inside, props.finish, props.highlighted, props.salesVersion, slow]} />
      <PerformanceMonitor onDecline={() => setStep((n) => Math.min(n + 1, RESOLUTION.length - 1))} />
      {EFFECTS && !slow && <PostEffects ao={inside === null} />}
      <Snapshot />
      <Reflections />
      <Atmosphere site={catalog.site} time={props.time} lowPower={LOW_POWER} study={!!props.sunStudy} />
      <BakedLight night={props.time === "night"} study={!!props.sunStudy}
        cut={clipAt !== null && clipTower ? catalog.towerById.get(clipTower)!.rect as Rect : null} />
      <Suspense fallback={null}>
        <Building plane={plane} url={props.modelUrl} towers={catalog.towers} clipAt={clipAt} clipTower={clipTower} night={props.time === "night"}
          hollow={hollow} onReady={props.onReady} />
        {/* Soft shadows where buildings, trees and cars meet the ground, drawn once. */}
        <ContactShadows frames={1} position={ground.toArray()} scale={360} resolution={1024}
          far={14} blur={2.4} opacity={0.3} color="#1d2531" />
        {/* Inside the Suspense so the first framing can test views against the loaded neighbours. */}
        <CameraRig catalog={catalog} selected={props.selected} tower={tower} floor={floor} plateZ={plateZ}
          onInsideRoom={props.onInsideRoom} keyboardEnabled={props.keyboardEnabled}
          commands={props.camera} inside={inside} plane={plane} clipAt={clipAt} cutaway={cutaway} />
      </Suspense>
      <group rotation={BUILDING_ROTATION}>
        {/* Roof plant, but not on a tower cut open (floor view, dollhouse). */}
        <Rooftops catalog={catalog} skip={clipAt !== null ? clipTower : null} />
        <NightGlow catalog={catalog} visible={props.time === "night"} />
        <SiteDressing closeUp={inside !== null || plateZ !== null} landmarks={catalog.landmarks} dressing={catalog.dressing} castShadows={!LOW_POWER} night={props.time === "night"} />
        <Surroundings dressing={catalog.dressing} castShadows={!LOW_POWER} night={props.time === "night"}
          clearings={clearings} />
        {/* No landmark or street labels in any view from inside the apartment, the balcony included. */}
        <Landmarks catalog={catalog} visible={plateZ === null && inside === null} />
        {plateZ === null && inside === null && <TowerBadges catalog={catalog} tower={tower} onTower={props.onTower} />}
        {props.sunStudy && <SunPath catalog={catalog} day={props.sunStudy.day} />}
        {props.sunStudy?.highlight && plateZ === null && inside === null && <FacadeSun catalog={catalog} />}
        <group ref={cutaway} name="cutaway">
          {/* The inside: shown, or built hidden ahead of the step in (the same element then shows it). */}
          {selected && (inside !== null || props.prepareInside != null) && (
            <ApartmentInside key={selected.id} catalog={catalog} apt={selected} mode={inside ?? props.prepareInside!}
              finish={props.finish} night={props.time === "night"} onRoom={props.onInsideRoom}
              hidden={inside === null && !preview} preview={preview} onReady={readyInside} cut={cutWhileInside} />
          )}
          {inside === null && (plateZ === null
            ? <FacadeLayer {...props} />
            : <FloorLayer {...props} tower={tower!} plateZ={plateZ} preview={preview} />)}
        </group>
      </group>
    </Canvas>
  );
});

// ------------------------------------------------------------------ scene --

/** A scanned ground texture (Poly Haven, CC0; web/env, from blender/export_sky.py). */
function scanned(name: string): Texture {
  const t = new TextureLoader().load(GROUND_URL(name));
  t.wrapS = t.wrapT = RepeatWrapping;
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Tiling textures for the model's surfaces, by material name: [texture,
 *  metres per tile, tint multiplied on it]. Asphalt, paving and lawns are
 *  scanned; the rest is drawn in the browser (textures.ts). */
const SURFACES: Record<string, () => [Texture, number, string?]> = {
  ground: () => [speckle([150, 140, 122], 24, 11), 10],
  asphalt: () => [scanned("asphalt"), 6, "#c9c9cc"],
  paving: () => [scanned("paving"), 3.2, "#fbf9f4"],
  footpath: () => [scanned("paving"), 2.6, "#fffdf8"],
  curb: () => [speckle([184, 182, 176], 8, 15), 2],
  grass: () => [scanned("grass"), 3.5, "#c4ffaa"],
  context_roof: () => [speckle([96, 96, 96], 14, 17), 8],
};

/** Textures and finish on the loaded model: tiling surfaces, a window grid on
 *  the neighbouring blocks (their wall colour comes from vertex colours; some
 *  windows glow at night), glossier glass with rooms behind it that light up at
 *  night, and panels, grain and wear on the building (surfaces.ts). Returns the
 *  materials whose glow follows day and night. */
function dressMaterials(scene: Object3D): MeshStandardMaterial[] {
  const done = new Set<Material>();
  const glowing: MeshStandardMaterial[] = [];
  scene.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const mat = mesh.material as MeshStandardMaterial;
    if (done.has(mat)) return;
    done.add(mat);
    const surface = SURFACES[mat.name];
    if (surface) {
      const [map, tile, tint] = surface();
      map.repeat.set(1 / tile, 1 / tile);
      mat.map = map;
      mat.color.set(tint ?? "#ffffff");
      // Lawns: the scan is a dry meadow; push it to a watered summer green.
      if (mat.name === "grass") mat.color.setRGB(0.62, 1.0, 0.42, SRGBColorSpace);
      if (WORN.has(mat.name)) addGroundWear(mat);
    } else if (mat.name === "context") {
      const { map, roughness, emissive } = windowAtlas(21);
      for (const t of [map, roughness, emissive]) {
        t.flipY = false;            // glTF texture coordinates run top-down
        t.repeat.set(1 / WINDOW_COLS, 1 / WINDOW_ROWS);
      }
      mat.map = map;
      mat.roughnessMap = roughness;
      mat.roughness = 1;
      mat.color.set("#ffffff");
      mat.emissiveMap = emissive;
      mat.emissive.set("#ffffff");
      mat.emissiveIntensity = 0;
      addWeathering(mat, [WINDOW_COLS, WINDOW_ROWS]);
      glowing.push(mat);
    } else if (mat.name === "glass") {
      reflect(mat, 1.9);        // glass reflects the sky about twice as strongly as stone and paint
      mat.roughness = 0.03;
      addRoomsBehindGlass(mat);
    } else if (DETAILED.has(mat.name)) {
      addSurfaceDetail(mat);
    } else if (FOLIAGE.has(mat.name)) {
      addFoliage(mat);
    }
    mat.needsUpdate = true;
  });
  return glowing;
}

/** The tower a mesh of the model belongs to: its name starts "B_" (the podium,
 *  "P_", and the site belong to none). */
const towerOf = (mesh: Object3D) => /^([A-Z])_/.exec(mesh.name)?.[1] ?? null;

/** The file holds tower A once: B and C are its meshes placed again, B moved
 *  along the street, C moved and turned half round (cells.json's `towers`).
 *  A point (x, y) of A stands at (x + dx, y + dy), or (dx - x, dy - y) turned,
 *  so in three.js a copy is moved by (dx, 0, -dy) and turned about the y axis. */
function placeTowers(scene: Object3D, towers: Tower[]) {
  if (scene.userData.towersPlaced) return;     // the loaded scene is cached and shared
  scene.userData.towersPlaced = true;
  const a: Mesh[] = [];
  scene.traverse((o) => { if ((o as Mesh).isMesh && towerOf(o) === "A") a.push(o as Mesh); });
  for (const t of towers) {
    if (t.id === "A") continue;
    for (const mesh of a) {
      const copy = mesh.clone();            // shares the geometry
      copy.name = mesh.name.replace(/^A_/, `${t.id}_`);
      copy.position.set(t.offset[0], 0, -t.offset[1]).add(mesh.position);
      if (t.turn) copy.rotation.y = Math.PI;
      mesh.parent!.add(copy);
    }
  }
}

function Building({ url, towers, plane, clipAt, clipTower, night, hollow, onReady }: {
  url: string; towers: Tower[]; plane: Plane; clipAt: number | null; clipTower: string | null; night: boolean;
  /** A tower with a box (building metres) cut out of it, so the camera can stand inside. */
  hollow: { tower: string; box: Box } | null;
  onReady?: () => void;
}) {
  const { scene } = useGLTF(url, true);
  useEffect(() => onReady?.(), [onReady]);
  const glowing = useMemo(() => {
    placeTowers(scene, towers);
    const copies = new Map<string, Material>();
    scene.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      const tower = towerOf(mesh);
      const mat = mesh.material as Material;
      // Everything outside tower A that shares a material with it (towers B and
      // C, the podium, the site's lamp posts and pergola) gets its own copy, so
      // cutting one never undoes another.
      if (tower !== "A" && !SITE_MATERIALS.has(mat.name)) {
        const key = `${tower ?? "site"}:${mat.uuid}`;
        if (!copies.has(key)) copies.set(key, mat.clone());
        mesh.material = copies.get(key)!;
      }
    });
    const glowing = dressMaterials(scene);
    // The baked daylight: the towers, podium and site parts from the model's
    // occlusion atlas, the ground from the top-down map, the rest from the sun height map.
    scene.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      const mat = mesh.material as MeshStandardMaterial;
      const atlas = mat.aoMap || (ATLAS_MATERIALS.has(mat.name) && mesh.geometry.getAttribute("uv"));
      bakeLight(mat, GROUND_MATERIALS.has(mat.name) ? "ground" : atlas ? "atlas" : "height", towerOf(mesh),
        mesh.geometry.getAttribute("uv1") ? 1 : 0);
    });
    return glowing;
  }, [scene, towers]);
  useEffect(() => {
    NIGHT.value = night ? 1 : 0;
    for (const mat of glowing) mat.emissiveIntensity = night ? 1.5 : 0;
  }, [glowing, night]);
  // A box's six faces, normals out, in world space: with clipIntersection a
  // fragment is cut only when it is inside all six, i.e. inside the box.
  const boxPlanes = useMemo(() => {
    if (!hollow) return null;
    const [x0, y0, z0, x1, y1, z1] = hollow.box;
    return [
      new Plane(new Vector3(1, 0, 0), -x1), new Plane(new Vector3(-1, 0, 0), x0),
      new Plane(new Vector3(0, 1, 0), -z1), new Plane(new Vector3(0, -1, 0), z0),
      new Plane(new Vector3(0, 0, 1), y0), new Plane(new Vector3(0, 0, -1), -y1),
    ];
  }, [hollow]);
  useLayoutEffect(() => {
    scene.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      const mat = mesh.material as Material;
      if (SITE_MATERIALS.has(mat.name)) return;
      const tower = towerOf(mesh);
      const planes = clipAt !== null && tower === clipTower ? [plane] : boxPlanes && tower === hollow?.tower ? boxPlanes : null;
      if (mat.clippingPlanes === planes || (!mat.clippingPlanes?.length && !planes)) return;
      mat.clippingPlanes = planes;
      mat.clipIntersection = planes === boxPlanes;
      mat.clipShadows = true;
      mat.needsUpdate = true;
    });
  }, [scene, plane, clipAt, clipTower, boxPlanes, hollow]);
  return <primitive object={scene} />;
}

/** A letter over each tower's roof; picking one focuses that tower. */
function TowerBadges({ catalog, tower, onTower }: { catalog: Catalog; tower: string | null; onTower?: (t: string) => void }) {
  const t = useT();
  return (
    <>
      {catalog.towers.map((tw) => {
        const [x, y] = towerCentre(tw);
        return (
          <Html key={tw.id} position={[x, y, catalog.building.height + 5]} center zIndexRange={[19, 0]}>
            <button className="tower-badge" aria-pressed={tower === tw.id} onClick={() => onTower?.(tw.id)}
              title={t.tower(tw.id)} aria-label={t.tower(tw.id)}>{tw.id}</button>
          </Html>
        );
      })}
    </>
  );
}

// -------------------------------------------------------- picking layers --

// The last kind of pointer pressed: taps preview first, clicks open straight away.
let lastPointer = "mouse";
if (typeof window !== "undefined") addEventListener("pointerdown", (e) => { lastPointer = e.pointerType; }, true);

/** Pointer handlers for an instanced pick mesh whose instance i stands for targets[i]. */
function usePickHandlers(targets: (Hover | null)[], { onHover, onPick }: BuildingViewerProps) {
  return useMemo(() => {
    const at = (e: ThreeEvent<PointerEvent | MouseEvent>) => (e.instanceId === undefined ? null : targets[e.instanceId] ?? null);
    const where = (e: ThreeEvent<PointerEvent | MouseEvent>) => ({ x: e.nativeEvent.clientX, y: e.nativeEvent.clientY });
    return {
      onPointerMove(e: ThreeEvent<PointerEvent>) {
        if (e.nativeEvent.pointerType === "touch") return;     // a finger orbiting; taps preview instead
        e.stopPropagation();
        const target = at(e);
        onHover(target, target && where(e));
        document.body.style.cursor = target ? "pointer" : "";
      },
      onPointerOut(e: ThreeEvent<PointerEvent>) {
        if (e.nativeEvent.pointerType === "touch") return;
        onHover(null, null);
        document.body.style.cursor = "";
      },
      onClick(e: ThreeEvent<MouseEvent>) {
        if (e.delta > 4) return;           // the end of a drag that orbited the camera
        e.stopPropagation();
        const target = at(e);
        if (target) onPick(target, "click", where(e), lastPointer === "touch");
      },
      onDoubleClick(e: ThreeEvent<MouseEvent>) {
        if (lastPointer === "touch") return;
        e.stopPropagation();
        const target = at(e);
        if (target) onPick(target, "double", where(e), false);
      },
    };
  }, [targets, onHover, onPick]);
}

/** A tower's whole volume, a little outside its walls, roof included. */
const towerBox = (catalog: Catalog, id: string, pad = 0.3): Box => {
  const [x0, y0, x1, y1] = catalog.towerById.get(id)!.rect;
  return [x0 - pad, y0 - pad, 0, x1 + pad, y1 + pad, catalog.building.height + 1.5];
};

/** One floor of a tower as a band round its walls. */
const floorBox = (catalog: Catalog, id: string, floor: number): Box | null => {
  const level = catalog.floors.find((f) => f.floor === floor);
  if (!level) return null;
  const [x0, y0, x1, y1] = catalog.towerById.get(id)!.rect;
  return [x0 - 0.35, y0 - 0.35, level.z[0], x1 + 0.35, y1 + 0.35, level.z[1]];
};

/** Whole-building view. Towers other than the focused one are picked whole
 *  (invisible boxes round them); the focused tower by its cells, through
 *  invisible boxes just outside the facade. Hovering a tower outlines it,
 *  hovering a floor shows it as a band with the apartment under the pointer
 *  outlined inside; the filter results are tinted by status. */
function FacadeLayer(props: BuildingViewerProps) {
  const { catalog, hover, selected, highlighted, tower } = props;
  const others = useMemo(() => catalog.towers.filter((t) => t.id !== tower), [catalog, tower]);
  const cells = useMemo(
    () => (tower === null ? [] : catalog.cells.filter((c) => c.faces.length > 0 && c.tower === tower)), [catalog, tower]);
  const towerTargets = useMemo(() => others.map((t): Hover => ({ tower: t.id, floor: null, apt: null })), [others]);
  const cellTargets = useMemo(() => cells.map((c): Hover => (
    { tower: c.tower, floor: c.floor, apt: catalog.apartmentByCell.get(c.id) ?? null })), [catalog, cells]);
  const towerHandlers = usePickHandlers(towerTargets, props);
  const cellHandlers = usePickHandlers(cellTargets, props);
  const towerRef = useRef<InstancedMesh>(null!);
  const cellRef = useRef<InstancedMesh>(null!);
  useLayoutEffect(() => placeBoxes(towerRef.current, others.map((t) => towerBox(catalog, t.id))), [catalog, others]);
  useLayoutEffect(() => {
    if (cellRef.current) placeBoxes(cellRef.current, cells.map((c) => c.box));
  }, [cells]);
  const band = hover && hover.floor !== null ? floorBox(catalog, hover.tower, hover.floor) : null;
  return (
    <>
      <instancedMesh key={`t${others.length}`} ref={towerRef} args={[undefined, undefined, others.length]}
        frustumCulled={false} {...towerHandlers}>
        <boxGeometry />
        <meshBasicMaterial colorWrite={false} depthWrite={false} />
      </instancedMesh>
      {cells.length > 0 && (
        <instancedMesh key={`c${tower}`} ref={cellRef} args={[undefined, undefined, cells.length]}
          frustumCulled={false} {...cellHandlers}>
          <boxGeometry />
          <meshBasicMaterial colorWrite={false} depthWrite={false} />
        </instancedMesh>
      )}
      {highlighted && <StatusShells catalog={catalog} apartments={highlighted} />}
      {hover && hover.floor === null && hover.apt === null && (
        <Highlight boxes={[towerBox(catalog, hover.tower, 0.4)]} color={HOVER} fill={0.1} width={2.5} />
      )}
      {band && <Highlight boxes={[band]} color="#ffffff" fill={0.2} width={1.6} />}
      {hover?.apt && hover.apt.id !== selected?.id && (
        <Highlight boxes={cellsOf(catalog, hover.apt).map((c) => c.box)} color={HOVER} fill={0.22} width={2.5} />
      )}
      {selected && <Highlight boxes={cellsOf(catalog, selected).map((c) => c.box)} color={SELECTED} fill={0.3} width={3.5} />}
    </>
  );
}

function StatusShells({ catalog, apartments }: { catalog: Catalog; apartments: Apartment[] }) {
  return (
    <>
      {(Object.keys(STATUS) as (keyof typeof STATUS)[]).map((status) => {
        const group = apartments.filter((a) => a.status === status);
        return group.length > 0 && (
          <Shell key={status} catalog={catalog} apartments={group} color={STATUS[status].color} opacity={0.28} />
        );
      })}
    </>
  );
}

function Shell({ catalog, apartments, color, opacity }:
  { catalog: Catalog; apartments: Apartment[]; color: string; opacity: number }) {
  // Rebuilt when the set of apartment IDs changes, not on every new array.
  const key = apartments.map((a) => a.id).join();
  const geometry = useMemo(() => shellGeometry(apartments.map((a) => cellsOf(catalog, a))), [catalog, key]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh geometry={geometry} renderOrder={2}>
      <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

/** A volume picked out on the facade: a light fill, its edges drawn as a line
 *  with a soft glow round it. The far edges hide behind the building. */
function Highlight({ boxes, color, fill, width }: { boxes: Box[]; color: string; fill: number; width: number }) {
  const key = boxes.map((b) => b.join()).join("|");
  const edges = useMemo(() => prismEdges(boxes), [key]);
  const geometry = useMemo(() => shellGeometry([boxes.map((box) => ({ box }))]), [key]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  if (edges.length < 2) return null;
  return (
    <>
      <mesh geometry={geometry} renderOrder={3}>
        <meshBasicMaterial color={color} transparent opacity={fill} depthWrite={false} toneMapped={false} />
      </mesh>
      <Line points={edges} segments color={color} lineWidth={width * 3.2} transparent opacity={0.3}
        depthWrite={false} toneMapped={false} renderOrder={4} />
      <Line points={edges} segments color={color} lineWidth={width} toneMapped={false} renderOrder={5} />
    </>
  );
}

type TileKind = RoomKind | "core" | "cell";

interface Tile {
  rect: Rect;
  apt: Apartment | null;
  kind: TileKind;
}

/** Floor view: the floor's plan lying on the cut. Each apartment is drawn room by
 *  room (cells stand in where an apartment has no room plan), the selected one in
 *  its floor finishes, and furnished with low cut-away walls (Interiors.tsx).
 *  Rooms get labels when the plan is big enough on screen to read them, and
 *  always for the selected and hovered apartment. An invisible layer of cells
 *  under the plan does the picking, as on the facade. */
function FloorLayer(props: BuildingViewerProps & { tower: string; plateZ: number; preview: boolean }) {
  const { catalog, tower, floor, plateZ, hover, selected, highlighted } = props;
  const hovered = hover?.apt ?? null;
  const cells = useMemo(() => catalog.cells.filter((c) => c.floor === floor && c.tower === tower), [catalog, tower, floor]);
  const apartments = useMemo(
    () => catalog.apartments.filter((a) => a.floor === floor && a.tower === tower), [catalog, tower, floor]);
  const previewId = props.preview ? selected?.id : undefined;
  const overview = useMemo(() => previewId ? apartments.filter((a) => a.id !== previewId) : apartments, [apartments, previewId]);
  const targets = useMemo(() => cells.map((c): Hover | null => {
    const apt = catalog.apartmentByCell.get(c.id);
    return apt ? { tower, floor: c.floor, apt } : null;
  }), [catalog, cells, tower]);
  const handlers = usePickHandlers(targets, props);
  const pickRef = useRef<InstancedMesh>(null!);
  const tileRef = useRef<InstancedMesh>(null!);
  const matchIds = useMemo(() => highlighted && new Set(highlighted.map((a) => a.id)), [highlighted]);
  const detailed = useReadablePlan();
  const labels = useRef<Rect[]>([]);
  useFrame(() => { labels.current.length = 0; }, -0.5);
  const compact = useThree((s) => s.size.width < 720 || s.size.height <= 500);
  const top = plateZ + PLATE;
  const night = props.time === "night";
  const tileMaterial = useMemo(() => floorTileMaterial(!night), [night]);
  useEffect(() => () => tileMaterial.dispose(), [tileMaterial]);

  const tiles = useMemo(() => {
    const planned = new Set(apartments.filter((a) => a.rooms.length > 0).flatMap((a) => a.cells));
    const list: Tile[] = overview.flatMap((apt) =>
      apt.rooms.flatMap((room) => room.rects.map((rect) => ({ rect, apt, kind: room.kind }))));
    for (const c of cells) {
      if (planned.has(c.id)) continue;
      list.push({ rect: c.rect, apt: catalog.apartmentByCell.get(c.id) ?? null, kind: c.kind === "core" ? "core" : "cell" });
    }
    return list;
  }, [catalog, cells, apartments, overview]);
  const finishes = useMemo(() => new Float32Array(tiles.length), [tiles]);

  const lines = useMemo(() => ({
    apartments: outlineRects([
      ...apartments.map((a) => cellsOf(catalog, a).map((c) => c.rect)),
      cells.filter((c) => c.kind === "core").map((c) => c.rect),
    ], top + 0.02),
  }), [catalog, cells, apartments, top]);
  const selectedLine = useMemo(
    // Along the wall tops, where the furniture can't hide it.
    () => (selected?.floor === floor && selected.tower === tower
      ? outlineRects([cellsOf(catalog, selected).map((c) => c.rect)], top + (previewId ? ROOM_H : WALL_H) + 0.02) : []),
    [catalog, selected, tower, floor, top, previewId],
  );

  useLayoutEffect(() => {
    placeBoxes(pickRef.current, cells.map(({ rect: [x0, y0, x1, y1] }) => [x0, y0, plateZ, x1, y1, top]));
    placeBoxes(tileRef.current, tiles.map(({ rect: [x0, y0, x1, y1] }) => [x0, y0, plateZ, x1, y1, top]));
  }, [cells, tiles, plateZ, top]);

  useLayoutEffect(() => {
    const color = new Color();
    const white = new Color("#ffffff");
    tiles.forEach(({ apt, kind }, i) => {
      if (kind === "core") color.set(TILE.core);
      else if (!apt) color.set(TILE.empty);
      else if (apt.id === selected?.id) color.set(kind === "cell" ? TILE.hovered : ROOM_FILL[kind]);
      else {
        if (apt.id === hovered?.id) color.set(TILE.hovered);
        else if (matchIds && !matchIds.has(apt.id)) color.set(TILE.dimmed);
        else color.set(STATUS[apt.status].color).lerp(white, 0.35);
        if (kind === "balcony") color.lerp(white, 0.45);
      }
      tileRef.current.setColorAt(i, color);
      // Floor finishes on the selected apartment only.
      finishes[i] = apt && apt.id === selected?.id && kind in FINISH_CODE ? FINISH_CODE[kind as RoomKind] : 0;
    });
    if (tileRef.current.instanceColor) tileRef.current.instanceColor.needsUpdate = true;
    tileRef.current.geometry.getAttribute("aFinish").needsUpdate = true;
  }, [tiles, finishes, hovered, selected, matchIds, props.salesVersion]);

  return (
    <>
      <instancedMesh ref={pickRef} args={[undefined, undefined, cells.length]} frustumCulled={false} {...handlers}>
        <boxGeometry />
        <meshBasicMaterial colorWrite={false} depthWrite={false} />
      </instancedMesh>
      <instancedMesh key={tiles.length} ref={tileRef} args={[undefined, undefined, tiles.length]} material={tileMaterial}
        frustumCulled={false} receiveShadow>
        <boxGeometry>
          <instancedBufferAttribute attach="attributes-aFinish" args={[finishes, 1]} />
        </boxGeometry>
      </instancedMesh>
      {lines.apartments.length > 0 && <Line points={lines.apartments} segments color="#2b2f36" lineWidth={1.5} />}
      {selectedLine.length > 0 && <Line points={selectedLine} segments color={SELECTED} lineWidth={3} />}
      <FloorInteriors catalog={catalog} tower={tower} floor={floor!} apartments={overview} top={top} plate={PLATE}
        labels={detailed} finish={props.finish} night={props.time === "night"} />
      {apartments.map((apt) => {
        // The preview replaces only the geometry. Keep the same room anchors
        // throughout the transition, even on a narrow screen.
        const picked = apt.id === selected?.id;
        const showRooms = apt.rooms.length > 0 && (picked || (!selected && !compact && (detailed || apt.id === hovered?.id)));
        return showRooms
          ? apt.rooms.map((room, i) => (
            <RoomLabel key={`${apt.id}-${i}`} room={room} z={top + (picked ? 1.55 : 0.5)}
              number={!picked && room.kind === "living" ? apt.number : undefined}
              labels={picked ? labels.current : undefined} withArea={!compact && (detailed || picked)} />
          ))
          : <ApartmentLabel key={apt.id} cells={cellsOf(catalog, apt)} apt={apt} z={top + 0.5} />;
      })}
    </>
  );
}

/** True while the floor plan is shown large enough on screen to read every
 *  room's name (with a little hysteresis so labels don't flicker). */
function useReadablePlan() {
  const [readable, setReadable] = useState(false);
  const current = useRef(false);
  useFrame(({ camera, controls, size }) => {
    const distance = (controls as { distance?: number } | null)?.distance;
    if (distance === undefined) return;
    const fov = MathUtils.degToRad((camera as PerspectiveCamera).fov);
    const pxPerMetre = size.height / (2 * distance * Math.tan(fov / 2));
    const next = current.current ? pxPerMetre > 21 : pxPerMetre > 25;
    if (next !== current.current) {
      current.current = next;
      setReadable(next);
    }
  });
  return readable;
}

function RoomLabel({ room, z, number, labels, withArea }: {
  room: Room; z: number; number?: string; labels?: Rect[]; withArea: boolean;
}) {
  const t = useT();
  const [x, y] = roomAnchor(room);
  const element = useRef<HTMLDivElement>(null);
  // Two narrow rooms can be closer than one translated name. Keep the
  // room's horizontal anchor and stagger only labels that actually touch.
  const project = useMemo(() => {
    if (!labels) return undefined;
    const point = new Vector3();
    let w = 0, h = 0;
    return (object: Object3D, camera: Camera, size: { width: number; height: number }) => {
      point.setFromMatrixPosition(object.matrixWorld).project(camera);
      const cx = (1 + point.x) * size.width / 2, cy = (1 - point.y) * size.height / 2;
      if (!w && element.current) {
        w = element.current.offsetWidth / 2 + 1;
        h = element.current.offsetHeight / 2 + 1;
      }
      if (!w || point.z > 1) return [cx, cy];
      let above = cy, below = cy;
      for (let i = 0; i < labels.length; i++) {
        const prevAbove = above, prevBelow = below;
        for (const [left, top, right, bottom] of labels) {
          if (cx + w <= left || cx - w >= right) continue;
          if (above + h > top && above - h < bottom) above = top - h;
          if (below + h > top && below - h < bottom) below = bottom + h;
        }
        if (prevAbove === above && prevBelow === below) break;
      }
      const py = cy - above <= below - cy ? above : below;
      labels.push([cx - w, py - h, cx + w, py + h]);
      return [cx, py];
    };
  }, [labels, room, t, withArea]);
  return (
    <Html position={[x, y, z]} center calculatePosition={project} zIndexRange={labels ? [23, 21] : [20, 0]} style={{ pointerEvents: "none" }}>
      <div ref={element} className={labels ? "room-label selected-room" : "room-label"}>
        {number && <strong>{number}</strong>}
        <span>{roomName(room, t)}</span>
        {withArea && <small>{room.area_m2.toFixed(1)} m²</small>}
      </div>
    </Html>
  );
}

function ApartmentLabel({ apt, cells, z }: { apt: Apartment; cells: Cell[]; z: number }) {
  let area = 0, x = 0, y = 0;
  for (const { rect: [x0, y0, x1, y1] } of cells) {
    const a = (x1 - x0) * (y1 - y0);
    area += a;
    x += ((x0 + x1) / 2) * a;
    y += ((y0 + y1) / 2) * a;
  }
  return (
    <Html position={[x / area, y / area, z]} center zIndexRange={[20, 0]} style={{ pointerEvents: "none" }}>
      <div className="apt-label">
        <strong>{apt.number}</strong>
        <span>{apt.area_m2.toFixed(1)} m²</span>
      </div>
    </Html>
  );
}

// ----------------------------------------------------------------- camera --

/** What to frame: a point, the direction the camera looks at it from, and how
 *  much room around it (metres) must stay in view. */
interface View {
  target: Vector3;
  direction: Vector3;
  radius: number;
  halfWidth?: number; // keep the outer towers in view even on portrait screens
}

/** The whole complex from above the courtyard, as in the client's aerial view
 *  (from the north-east, B on the left, A at the back, C on the right). */
const complexView = (catalog: Catalog): View => ({
  target: toWorld(catalog.centre[0], catalog.centre[1], 17),
  direction: toWorld(0.62, 0.58, 0.54).normalize(),
  radius: 63,
  halfWidth: 69,
});

/** A tower seen from in front and to one side, as in render 02 (C faces north). */
function towerView(catalog: Catalog, id: string): View {
  const t = catalog.towerById.get(id)!;
  const [x, y] = towerCentre(t);
  const s = t.turn ? -1 : 1;
  return { target: toWorld(x, y, 21), direction: toWorld(0.594 * s, -0.797 * s, 0.4).normalize(), radius: 44 };
}

/** A tower's floor from above its front, 58° down. */
function floorView(catalog: Catalog, id: string, plateZ: number): View {
  const t = catalog.towerById.get(id)!;
  const [x, y] = towerCentre(t);
  const s = t.turn ? -1 : 1;
  // Allow for perspective at the near edge of the slab in portrait view.
  return { target: toWorld(x, y, plateZ), direction: toWorld(0, -0.53 * s, 0.85).normalize(), radius: 22,
    halfWidth: (t.rect[2] - t.rect[0]) * 0.59 };
}

/** An apartment's plan in floor view, from above and slightly in front of its tower. */
function apartmentPlanView(catalog: Catalog, apt: Apartment, plateZ: number): View {
  const rects = cellsOf(catalog, apt).map((c) => c.rect);
  const x0 = Math.min(...rects.map((r) => r[0])), x1 = Math.max(...rects.map((r) => r[2]));
  const y0 = Math.min(...rects.map((r) => r[1])), y1 = Math.max(...rects.map((r) => r[3]));
  const s = catalog.towerById.get(apt.tower)?.turn ? -1 : 1;
  return {
    target: toWorld((x0 + x1) / 2, (y0 + y1) / 2, plateZ),
    direction: toWorld(0, -0.34 * s, 0.94).normalize(),
    radius: Math.max(5, Math.hypot(x1 - x0, y1 - y0) / 2 + 1), halfWidth: (x1 - x0) * 0.6 + 0.6,
  };
}

/** A camera button's view of the focused tower, or of the complex; the
 *  courtyard view always looks over the courtyard east of tower C. */
function presetView(catalog: Catalog, preset: CameraPreset, tower: string | null): View {
  if (preset === "courtyard") {
    return { target: toWorld(78, 60, 8), direction: toWorld(0.82, 0.42, 0.5).normalize(), radius: 44 };
  }
  const t = tower ? catalog.towerById.get(tower) : undefined;
  const [x, y] = t ? towerCentre(t) : catalog.centre;
  const s = t?.turn ? -1 : 1;              // a turned tower's front faces north
  const direction = preset === "top" ? toWorld(0, -0.05, 1)
    : preset === "front" ? toWorld(0.2 * s, -s, 0.42) : toWorld(-0.2 * s, s, 0.42);
  return { target: toWorld(x, y, t ? 21 : 12), direction: direction.normalize(), radius: t ? 44 : preset === "top" ? 66 : 78 };
}

const NORMAL: Record<Facade, [number, number]> = { S: [0, -1], N: [0, 1], E: [1, 0], W: [-1, 0] };
const APARTMENT_RADIUS = 19;   // keeps about five floors and the building's corner in view
// Materials of the neighbouring buildings, which can stand between the camera and an apartment.
const OCCLUDERS = new Set(["context", "context_roof"]);

/** Views of the apartment from outside, best first: square-on to the facades it
 *  faces, then each facade on its own, then turned 40° either way. */
function apartmentViews(catalog: Catalog, apt: Apartment): View[] {
  const cells = cellsOf(catalog, apt);
  let cx = 0, cy = 0, cz = 0, nx = 0, ny = 0;
  const faces = new Set<Facade>();
  for (const { box, faces: f } of cells) {
    cx += (box[0] + box[3]) / 2;
    cy += (box[1] + box[4]) / 2;
    cz += (box[2] + box[5]) / 2;
    f.forEach((x) => faces.add(x));
  }
  for (const f of faces) {
    nx += NORMAL[f][0];
    ny += NORMAL[f][1];
  }
  if (Math.hypot(nx, ny) === 0) [nx, ny] = [0, -1];
  const n = cells.length || 1;
  const target = toWorld(cx / n, cy / n, cz / n);
  const turn = ([x, y]: [number, number], deg: number): [number, number] => {
    const a = MathUtils.degToRad(deg);
    return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
  };
  const dirs: [number, number][] = [[nx, ny], ...[...faces].map((f) => NORMAL[f])];
  for (const d of [...dirs]) dirs.push(turn(d, 40), turn(d, -40));
  return dirs.map(([x, y]) => ({
    target,
    direction: toWorld(x, y, 0.25 * Math.hypot(x, y)).normalize(),
    radius: APARTMENT_RADIUS,
  }));
}

/** The first of `views` whose camera can see the target past the neighbouring
 *  buildings (or the first one, if none can). */
function clearView(views: View[], scene: Object3D, place: (v: View) => Vector3): View {
  const occluders: Object3D[] = [];
  scene.traverse((o) => {
    const mesh = o as Mesh;
    if (mesh.isMesh && OCCLUDERS.has((mesh.material as Material).name)) occluders.push(mesh);
  });
  if (occluders.length === 0) return views[0];
  const ray = new Raycaster();
  for (const view of views) {
    const toCamera = place(view).sub(view.target);
    const distance = toCamera.length();
    ray.set(view.target, toCamera.normalize());
    ray.far = distance;
    if (ray.intersectObjects(occluders, false).length === 0) return view;
  }
  return views[0];
}

type Insets = { left: number; right: number; top: number; bottom: number };

/** Screen space the panels cover round the 3D view, in CSS pixels, measured
 *  from the panels on screen: a tall panel at a side takes that side (the
 *  search, the floor list, the details), a short one at the top or bottom takes
 *  that edge (the trail, the camera and module bars, the phone's floor row and
 *  details sheet). Without the page (or before it is laid out), an estimate. */
function coveredBy(size: { width: number; height: number }, detailsOpen: boolean, dom?: HTMLElement): Insets {
  const root = dom?.closest(".catalog");
  const narrow = size.width < 720;
  if (!root) {
    return narrow ? { left: 0, right: 0, top: 110, bottom: detailsOpen ? size.height * 0.52 : 150 }
      : { left: 0, right: 152 + (detailsOpen ? 356 : 0), top: 60, bottom: 130 };
  }
  const box = root.getBoundingClientRect();
  const out: Insets = { left: 0, right: 0, top: 0, bottom: 0 };
  const panels = [".filters", ".floors", ".details", ".topbar", ".camera-bar", ".modules"];
  for (const sel of panels) {
    const el = root.querySelector(sel);
    if (!el || getComputedStyle(el).display === "none") continue;
    if (sel === ".details" && !detailsOpen) continue;
    // The camera buttons in a corner leave the centre of the model free.
    if (sel === ".camera-bar" && !el.classList.contains("with-controls") && (narrow || size.height <= 500)) continue;
    const b = el.getBoundingClientRect();
    if (b.width === 0 || b.height === 0) continue;
    const x0 = b.left - box.left, x1 = b.right - box.left, y0 = b.top - box.top, y1 = b.bottom - box.top;
    const tall = b.height > box.height * 0.4, wide = b.width > box.width * 0.6;
    if (sel === ".floors" && !narrow && size.height <= 500) {
      out.right = Math.max(out.right, box.width - x0);
      continue;
    }
    if (tall && !wide) {
      // A column: the side it stands nearer to.
      if (x0 + x1 < box.width) out.left = Math.max(out.left, x1);
      else out.right = Math.max(out.right, box.width - x0);
    } else if (y0 + y1 < box.height) out.top = Math.max(out.top, y1);
    else out.bottom = Math.max(out.bottom, box.height - y0);
  }
  // The phone's details sheet opens as a peek: frame for that, not for its full height.
  if (narrow && detailsOpen) out.bottom = Math.min(Math.max(out.bottom, size.height * 0.52), size.height * 0.6);
  // Leave a little air round the free area, and never less than a third of the screen.
  out.left = Math.min(out.left, size.width * 0.4);
  out.right = Math.min(out.right, size.width * 0.5);
  out.top = Math.min(out.top + 8, size.height * 0.3);
  out.bottom = Math.min(out.bottom + 8, size.height * 0.62);
  return out;
}

/** Camera position that fits the view into the part of the screen left free by
 *  the panels, and the focal offset that centres it there. */
function frame(view: View, camera: PerspectiveCamera, size: { width: number; height: number }, detailsOpen: boolean,
  dom?: HTMLElement) {
  const c = coveredBy(size, detailsOpen, dom);
  const tanV = Math.tan(MathUtils.degToRad(camera.fov) / 2);
  const tanH = tanV * (size.width / size.height);
  const freeW = Math.max(0.25, (size.width - c.left - c.right) / size.width);
  const freeH = Math.max(0.25, (size.height - c.top - c.bottom) / size.height);
  // A tall phone screen may crop the view's sides a little rather than stand so far back the haze hides it.
  const sideways = size.width < size.height ? 0.72 : 1;
  const distance = Math.max(view.radius / (tanV * freeH), (view.halfWidth ?? sideways * view.radius) / (tanH * freeW));
  const metresPerPx = (2 * distance * tanV) / size.height;
  // camera-controls' focal offset is in screen axes (x right, y down): moving the
  // camera right and down puts the target left of and above the covered parts.
  return {
    position: view.target.clone().addScaledVector(view.direction, distance),
    offset: [((c.right - c.left) / 2) * metresPerPx, ((c.bottom - c.top) / 2) * metresPerPx] as const,
  };
}

type Controls = ElementRef<typeof CameraControls>;

// The orbit target stays over the complex: its plot (building x -17..113,
// y -12..83) and 15 m round it, from the ground to just over the roofs
// (world coordinates: x east, y up, z south).
const BOUNDS = new Box3(new Vector3(-32, 0, -98), new Vector3(128, 58, 27));
/** Looking down at least this far (degrees above the horizon) close in and far
 *  out: far out the camera looks down steeply enough that the horizon and the
 *  end of the built city stay out of the frame. */
const PITCH = { near: 9, far: 27, nearDistance: 60, farDistance: 240 };
const MIN_EYE = 16;             // metres above the ground the camera keeps outside: over the tree crowns and street life
const SPIN = 0.05;              // radians a second, the complex view's slow turn

/** Look into the apartment from above. On phones, fit side studios lengthwise. */
function dollhouseView(catalog: Catalog, apt: Apartment, portrait: boolean): View {
  const [x0, y0, x1, y1] = aptBounds(catalog, apt);
  const s = catalog.towerById.get(apt.tower)?.turn ? -1 : 1;
  const studio = apt.rooms.find((r) => r.kitchenette);
  // On wider screens look across the partition towards the worktop.
  // From the other side the near exterior wall obscures the kitchen.
  const side = studio && x1 - x0 > y1 - y0;
  const direction = side && portrait ? toWorld(studio.rects[0][0] === x0 ? -0.28 : 0.28, s * 0.06, 1)
    : side ? toWorld(-0.05 * s, 0.23 * s, 1)
    : studio ? toWorld(0.075 * s, -0.3 * s, 1) : toWorld(0.22 * s, -0.43 * s, 0.93);
  const length = Math.hypot(direction.x, direction.z);
  return {
    target: toWorld((x0 + x1) / 2, (y0 + y1) / 2, floorTop(catalog, apt) + 0.8),
    direction: direction.clone().normalize(),
    radius: Math.hypot(x1 - x0, y1 - y0) / 2 + 1,
    halfWidth: ((x1 - x0) * Math.abs(direction.z) + (y1 - y0) * Math.abs(direction.x)) / length * (studio ? 0.6 : 0.54),
  };
}

type Lens = "outside" | "dollhouse" | "walk";

/** Camera and controls for each way of looking: orbiting outside, round the
 *  dollhouse, or looking round from eye height (a wide lens, drag turns the
 *  head, the wheel or a pinch zooms the lens instead of moving). */
function setLens(c: Controls, camera: PerspectiveCamera, lens: Lens, farthest: number) {
  const A = (c.constructor as typeof CameraControlsImpl).ACTION;
  const walk = lens === "walk";
  camera.fov = walk ? (camera.aspect < 0.8 ? 83 : 70) : 38;
  // Far enough for the sky dome (4800 m round the camera) and its clouds.
  camera.near = walk ? 0.1 : 0.5;
  camera.far = walk ? 5000 : 6000;
  camera.updateProjectionMatrix();
  c.minDistance = walk ? 0.001 : lens === "dollhouse" ? 4 : 10;
  c.maxDistance = lens === "dollhouse" ? 70 : lens === "walk" ? 260 : farthest;
  c.minPolarAngle = walk ? Math.PI * 0.12 : 0;
  // Outside, the lowest pitch follows the distance every frame (CameraRig).
  c.maxPolarAngle = walk ? Math.PI * 0.88 : lens === "dollhouse" ? Math.PI * 0.46 : Math.PI / 2 - MathUtils.degToRad(PITCH.near);
  c.azimuthRotateSpeed = c.polarRotateSpeed = walk ? -0.35 : 1;
  c.dollyToCursor = !walk;
  c.minZoom = 1;
  c.maxZoom = 2.5;
  c.mouseButtons.wheel = walk ? A.ZOOM : A.DOLLY;
  c.mouseButtons.middle = walk ? A.NONE : A.DOLLY;
  c.mouseButtons.right = walk ? A.NONE : A.TRUCK;
  c.touches.two = walk ? A.TOUCH_ZOOM : A.TOUCH_DOLLY_TRUCK;
  c.touches.three = walk ? A.NONE : A.TOUCH_TRUCK;
  if (!walk) c.zoomTo(1, false);
}

/** With drawing on demand, things that arrive or settle over a moment
 *  (textures, shadow maps, a selection's highlight) still need their frames:
 *  keep drawing for a short while after the scene opens and after each change. */
function Settle({ watch }: { watch: unknown[] }) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    let frame = 0;
    const until = performance.now() + 650;
    const tick = () => {
      invalidate();
      if (performance.now() < until) frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, watch);        // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

interface FloorCut {
  plane: Plane;
  clipAt: number | null;
  cutaway: React.RefObject<Group>;
}

// The plane is in world Y and the furnished plan is in building Z. Move both
// by the same distance, including the pick targets, preview and HTML anchors.
function useFloorCut({ plane, clipAt, cutaway }: FloorCut, tower: string | null, roof: number, walking: boolean) {
  const previous = useRef<{ tower: string | null; cut: number | null; walking: boolean }>();
  const move = useRef<{
    from: number; to: number; elapsed: number; duration: number;
    camera?: (progress: number, manual: boolean) => void;
    manual?: boolean;
  } | null>(null);
  useLayoutEffect(() => {
    const prior = previous.current;
    previous.current = { tower, cut: clipAt, walking };
    move.current = null;
    if (clipAt !== null && prior && !prior.walking && !reduceMotion() &&
        (prior.tower !== tower || prior.cut === null || Math.abs(prior.cut - clipAt) > 1)) {
      const switching = prior.tower === tower && prior.cut !== null;
      // A second selection can reverse direction while the first is moving.
      const from = switching ? plane.constant : roof;
      const duration = switching ? Math.min(1, 0.52 + Math.abs(from - clipAt) * 0.014) : 1.05;
      move.current = { from, to: clipAt, elapsed: 0, duration };
      plane.constant = from;
    } else plane.constant = clipAt ?? 0;
    if (cutaway.current) cutaway.current.position.z = plane.constant - (clipAt ?? 0);
  }, [plane, clipAt, cutaway, tower, roof, walking]);

  // Run before CameraControls (-1). Time spent building the plan or compiling
  // its shaders must not consume the first part of the animation.
  useFrame(({ invalidate }, dt) => {
    const m = move.current;
    if (!m) return;
    m.elapsed += Math.min(dt, 1 / 30);
    const t = MathUtils.smootherstep(m.elapsed, 0, m.duration);
    plane.constant = MathUtils.lerp(m.from, m.to, t);
    if (cutaway.current) cutaway.current.position.z = plane.constant - m.to;
    m.camera?.(t, !!m.manual);
    if (t < 1) invalidate();
    else move.current = null;
  }, -2);
  return move;
}

// Follow the same easing as the slice, taking the shortest orbit even when
// the camera has crossed north. All vectors are reused for the whole flight.
function floorFlight(c: Controls, end: Vector3, target: Vector3, offset: readonly [number, number]) {
  const start = c.getTarget(new Vector3(), false);
  const focal = c.getFocalOffset(new Vector3(), false);
  const a = c.getSpherical(new Spherical(), false);
  const b = new Spherical().setFromVector3(end.clone().sub(target));
  const turn = Math.atan2(Math.sin(b.theta - a.theta), Math.cos(b.theta - a.theta));
  const p = new Vector3(), at = new Vector3();
  const travel = target.clone().sub(start);
  let last = 0;
  return (t: number, manual: boolean) => {
    const step = t - last;
    last = t;
    if (manual) {
      // A drag or pinch takes over the orbit, but the remaining translation
      // still follows the cut. Add it to any pan the visitor has made.
      c.getTarget(at).addScaledVector(travel, step);
      c.moveTo(at.x, at.y, at.z, false);
      return;
    }
    at.lerpVectors(start, target, t);
    p.setFromSphericalCoords(MathUtils.lerp(a.radius, b.radius, t), MathUtils.lerp(a.phi, b.phi, t), a.theta + turn * t).add(at);
    c.setFocalOffset(MathUtils.lerp(focal.x, offset[0], t), MathUtils.lerp(focal.y, offset[1], t), 0, false);
    c.setLookAt(p.x, p.y, p.z, at.x, at.y, at.z, false);
  };
}

function CameraRig({ catalog, selected, tower, floor, plateZ, commands, inside, onInsideRoom, keyboardEnabled, ...cut }: FloorCut & {
  catalog: Catalog; selected: Apartment | null; tower: string | null; floor: number | null; plateZ: number | null;
  commands: CameraCommands; inside: InsideMode | null;
  onInsideRoom: (room: number) => void; keyboardEnabled: boolean;
}) {
  const ref = useRef<Controls>(null);
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const size = useThree((s) => s.size);
  const scene = useThree((s) => s.scene);
  const dom = useThree((s) => s.gl.domElement);
  const { preset, reset, north, autoRotate, needle, onUserMove, marker } = commands;
  const prev = useRef<{
    plateZ: number | null; tower: string | null; selectedId: string | null; focusId: string | null; detailsOpen: boolean;
    preset: CameraPreset | null; reset: number; inside: string | null; aspect: number;
  } | null>(null);
  const lens: Lens = inside === null ? "outside" : inside === "dollhouse" ? "dollhouse" : "walk";
  const roof = useMemo(() => Math.max(...catalog.floors.map((f) => f.z[1])), [catalog]);
  const flight = useFloorCut(cut, tower, roof, lens === "walk");
  const crossed = useKeyboardWalk(ref, catalog, selected, inside, onInsideRoom, keyboardEnabled);

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    // The farthest the camera may go out: a little past the whole-complex view
    // framed for this screen, so the complex always fills a good part of it.
    const whole = frame(complexView(catalog), camera, size, false, dom);
    setLens(c, camera, lens, Math.max(150, whole.position.distanceTo(complexView(catalog).target) * 1.12));
    // The details panel is put away while inside the apartment.
    const detailsOpen = selected !== null && inside === null;
    // In floor view, an apartment selected on that floor is shown up close.
    const focus = plateZ !== null && selected?.floor === floor && selected.tower === tower ? selected : null;
    const before = prev.current;
    // Refit after rotation or a substantial resize. Ignore small changes
    // from browser chrome so scrolling does not reset an orbit.
    const aspect = size.width / size.height;
    const refit = before && Math.abs(aspect / before.aspect - 1) > 0.15;
    const insideKey = inside === null ? null : String(inside);
    prev.current = {
      aspect: !before || refit ? aspect : before.aspect,
      plateZ, tower, selectedId: selected?.id ?? null, focusId: focus?.id ?? null, detailsOpen, preset, reset, inside: insideKey,
    };
    if (crossed.current !== null) {
      const walked = crossed.current === inside && before?.selectedId === selected?.id && before?.reset === reset;
      crossed.current = null;
      if (walked) return;
    }
    const home = preset ? presetView(catalog, preset, tower) : tower ? towerView(catalog, tower) : complexView(catalog);
    // Cross walls with a brief dissolve at the destination. Flying through
    // furniture or the ceiling makes it hard to tell where a room begins.
    const wasWalking = before?.inside != null && before.inside !== "dollhouse";
    const motion = !reduceMotion();
    const changeRoom = before && before.inside !== insideKey && (wasWalking || lens === "walk");
    if (changeRoom && motion) dom.animate([{ opacity: 0.42 }, { opacity: 1 }], { duration: 240, easing: "ease-out" });
    const go = (view: View, smooth: boolean) => {
      const { position: p, offset } = frame(view, camera, size, detailsOpen, dom);
      const t = view.target;
      const animate = smooth && motion && !wasWalking;
      if (flight.current) {
        if (animate && plateZ !== null && (before?.plateZ !== plateZ || before.tower !== tower)) {
          flight.current.camera = floorFlight(c, p, t, offset);
          return;
        }
        flight.current.camera = undefined;
      }
      c.setFocalOffset(offset[0], offset[1], 0, animate);
      c.setLookAt(p.x, p.y, p.z, t.x, t.y, t.z, animate);
    };
    const floorOrPlan = (z: number) => (focus ? apartmentPlanView(catalog, focus, z) : floorView(catalog, tower!, z));
    const outside = (apt: Apartment) =>
      clearView(apartmentViews(catalog, apt), scene, (v) => frame(v, camera, size, detailsOpen, dom).position);

    if (inside !== null && selected) {
      if (before && !(refit && inside === "dollhouse") && insideKey === before.inside && selected.id === before.selectedId && reset === before.reset) return;
      const smooth = before !== null;
      const room = inside === "balcony" ? balconyOf(selected) : inside;
      if (room === "dollhouse" || room < 0) {
        go(dollhouseView(catalog, selected, aspect < 0.8), smooth);
        return;
      }
      // At eye height in the room, looking the way roomShot says, a little down.
      if (inside === "balcony" && before?.inside === "balcony" && before.selectedId &&
          before.selectedId !== selected.id && before.reset === reset) {
        const prior = catalog.apartmentById.get(before.selectedId);
        if (prior && prior.tower === selected.tower && prior.type === selected.type) {
          // Compare exactly the same direction and zoom at the new eye height.
          const target = c.getTarget(new Vector3(), true);
          c.moveTo(target.x, target.y + floorTop(catalog, selected) - floorTop(catalog, prior), target.z, false);
          return;
        }
      }
      c.zoomTo(1, false);
      const { eye, dir } = roomShot(catalog, selected, room);
      const z = floorTop(catalog, selected) + EYE;
      const e = toWorld(eye[0], eye[1], z), t = toWorld(eye[0] + dir[0] * 0.01, eye[1] + dir[1] * 0.01, z - (inside === "balcony" ? 0.0012 : 0.0026));
      c.setFocalOffset(0, 0, 0, false);
      c.setLookAt(e.x, e.y, e.z, t.x, t.y, t.z, false);
      return;
    }
    if (before === null || refit) {
      go(plateZ !== null ? floorOrPlan(plateZ) : selected && !preset ? outside(selected) : home, false);
    } else if ((preset !== null && preset !== before.preset) || reset !== before.reset) {
      // A camera button: its view, whatever is selected. (A preset cleared by
      // moving the camera by hand leaves the camera where it is.)
      go(plateZ !== null ? floorOrPlan(plateZ) : home, true);
    } else if (plateZ !== null) {
      if (plateZ !== before.plateZ || tower !== before.tower || (focus?.id ?? null) !== before.focusId ||
        detailsOpen !== before.detailsOpen) {
        go(floorOrPlan(plateZ), true);
      }
    } else if (selected) {
      if (selected.id !== before.selectedId || before.plateZ !== null || before.inside !== null) go(outside(selected), true);
      else if (tower !== before.tower) go(home, true);
    } else if (before.plateZ !== null || tower !== before.tower) {
      go(home, true);
    } else if (before.detailsOpen) {
      c.setFocalOffset(0, 0, 0, true);     // the panel closed: re-centre, stay where the user is
    }
  }, [catalog, selected, tower, floor, plateZ, camera, size, scene, preset, reset, inside, lens, dom, flight, crossed]);

  // Turn north up on the screen: the camera looks along true north.
  const northAxis = useMemo(() => {
    const a = MathUtils.degToRad(-catalog.site.north_bearing);
    return toWorld(Math.sin(a), Math.cos(a), 0);
  }, [catalog]);
  const firstNorth = useRef(north);
  useEffect(() => {
    const c = ref.current;
    if (!c || north === firstNorth.current) return;
    firstNorth.current = north;
    if (flight.current) flight.current.manual = true;
    // The camera sits at (sin θ, cos θ) from the target and looks back along it.
    const goal = Math.atan2(-northAxis.x, -northAxis.z);
    const turns = Math.round((c.azimuthAngle - goal) / (2 * Math.PI));
    c.rotateTo(goal + turns * 2 * Math.PI, c.polarAngle, true);
  }, [north, northAxis, flight]);

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    c.setBoundary(BOUNDS);
    c.boundaryFriction = 0.15;
    const takeOver = () => { if (flight.current) flight.current.manual = true; };
    c.addEventListener("controlstart", onUserMove);
    c.addEventListener("control", takeOver);
    return () => {
      c.removeEventListener("controlstart", onUserMove);
      c.removeEventListener("control", takeOver);
    };
  }, [onUserMove, flight]);

  // Outside, the camera never ends up inside a tower or a neighbouring block:
  // if a move would put it there, it is brought back out along its line to the
  // target (towards the target, or away from it when the target is on that
  // building's own facade). Volumes in building metres: [x0, y0, x1, y1, top]
  // boxes for the towers, outlines with a height for the neighbours.
  const solids = useMemo(() => ({
    boxes: catalog.towers.map((t) => towerBox(catalog, t.id, 1.2)),
    blocks: (catalog.dressing.blocks ?? []).map(([h, , outline]) => ({ h: h + 1.5, outline: outline as Pt[] })),
  }), [catalog]);
  const insideSolid = (x: number, y: number, z: number) =>
    solids.boxes.some(([x0, y0, , x1, y1, z1]) => x > x0 && x < x1 && y > y0 && y < y1 && z < z1) ||
    solids.blocks.some(({ h, outline }) => z < h && insidePolygon(x, y, outline));
  const look = useMemo(() => new Vector3(), []);
  const probe = useMemo(() => new Vector3(), []), probe2 = useMemo(() => new Vector3(), []);
  useFrame((_, dt) => {
    const c = ref.current;
    if (c && autoRotate) c.rotate(SPIN * Math.min(dt, 0.1), 0, false);
    if (c && lens === "outside") {
      // The lowest pitch: steeper the farther out, and never below MIN_EYE.
      c.getTarget(look);
      // Zoomed in on the ground, stay far enough out to keep over the crowns.
      c.minDistance = Math.max(10, MIN_EYE + 2 - look.y);
      const d = Math.max(c.distance, 1e-3);
      const far = MathUtils.smoothstep(d, PITCH.nearDistance, PITCH.farDistance);
      const pitch = Math.max(MathUtils.degToRad(MathUtils.lerp(PITCH.near, PITCH.far, far)),
        Math.asin(MathUtils.clamp((MIN_EYE - look.y) / d, -1, 1)));
      c.maxPolarAngle = Math.PI / 2 - pitch;
      // camera-controls applies its limits only to new moves: bring the camera
      // up (and out) when zooming has carried it under them.
      if (c.polarAngle > c.maxPolarAngle + 0.004) c.rotatePolarTo(c.maxPolarAngle, true);
      if (d < c.minDistance - 0.05) c.dollyTo(c.minDistance, true);
      const p = camera.position;
      if (plateZ === null && insideSolid(p.x, -p.z, p.y)) {
        const dir = probe.copy(p).sub(look).normalize();
        const out = insideSolid(look.x, -look.z, look.y) ? 1 : -1;
        let dist = d;
        for (let k = 0; k < 120 && dist > 1; k++) {
          dist += out * 1;
          const q = probe2.copy(look).addScaledVector(dir, dist);
          if (!insideSolid(q.x, -q.z, q.y)) break;
        }
        c.dollyTo(dist + out * 1.5, false);
      }
    }
    // The compass: north's angle on screen, clockwise from up.
    if (needle.current) {
      // Which way is "up the screen" on the ground: where the camera looks, or
      // when it looks straight down, the top of the screen.
      camera.getWorldDirection(look);
      if (Math.hypot(look.x, look.z) < 0.05) look.set(0, 1, 0).applyQuaternion(camera.quaternion);
      look.y = 0;
      look.normalize();
      const right = { x: -look.z, z: look.x };
      const deg = MathUtils.radToDeg(Math.atan2(northAxis.x * right.x + northAxis.z * right.z,
        northAxis.x * look.x + northAxis.z * look.z));
      needle.current.setAttribute("transform", `rotate(${deg.toFixed(1)} 20 20)`);
    }
    // Where you stand on the mini plan (building metres; the plan is drawn y up).
    if (marker.current && lens === "walk") {
      camera.getWorldDirection(look);
      const heading = MathUtils.radToDeg(Math.atan2(-look.z, look.x));
      marker.current.setAttribute("transform",
        `translate(${camera.position.x.toFixed(2)} ${(-camera.position.z).toFixed(2)}) rotate(${heading.toFixed(1)})`);
    }
  });

  return (
    <CameraControls ref={ref} makeDefault smoothTime={0.35} />
  );
}
