// Shapes of the files exported by blender/export_web.py (see web/README.md).
// All positions are building coordinates in metres: x east, y north, z up.

export type Facade = "S" | "N" | "E" | "W";

export interface Cell {
  id: string;                 // "B-F07-C3": tower B, floor 7, column C, row 3 (of the tower's own plan)
  tower: string;              // "A", "B" or "C"
  floor: number;
  label: string;              // "C3", from the tower's front-left corner
  kind: "unit" | "core";      // core = lifts, stairs, corridor
  faces: Facade[];            // facades the cell touches; empty = interior
  rect: [number, number, number, number];                   // x0, y0, x1, y1 floor-plan footprint
  z: [number, number];                                       // floor bottom, top
  box: [number, number, number, number, number, number];   // x0, y0, z0, x1, y1, z1 pick volume
  area_m2: number;
}

export interface Floor {
  floor: number;
  z: [number, number];
  label: string;
}

export interface Site {
  pin: [number, number];                // latitude, longitude of the plot
  north_bearing: number;                // compass bearing of the building's +y axis
  sun: { bearing: number; elevation: number };   // true compass bearing, degrees
}

export type TreeKind = "round" | "poplar" | "pine";

/** Trees and parked cars around the building (site.json), in building metres. */
export interface Dressing {
  trees: [number, number, TreeKind, number][];   // x, y, kind, size factor
  cars: [number, number, number, number][];      // x, y, heading in degrees from +x, paint index
  lamps?: [number, number, number][];            // x, y, heading of the arm in degrees from +x
  roads?: [number, [number, number][]][];        // width, street centre line
  blocks?: [number, number, [number, number][]][];   // height, levels, outline (counter-clockwise)
}

export type CoreKind = "block" | "lift" | "stairs" | "shaft" | "utility" | "vestibule" | "landing";

/** One thing inside the core: block = a walled enclosure (lift core, stair core). */
export interface CoreFeature {
  kind: CoreKind;
  label: string;              // "Lift 1000 kg"
  rect: [number, number, number, number];
  side?: Facade;              // lifts: where the doors open; stairs: the end their doors are at
}

export interface CorePlan {
  floors: number[];           // floors it applies to (the ground floor differs)
  towers: Record<string, CoreFeature[]>;   // each tower's core, where it stands
}

/** One of the complex's towers: all have tower A's plan, B moved along the
 *  street, C also turned half round (its front faces north). */
export interface Tower {
  id: string;
  rect: [number, number, number, number];   // footprint, building metres
  turn: boolean;
  offset: [number, number];
}

export type LandmarkKind = "school" | "kindergarten" | "mall" | "government" | "park";

/** A named place round the site (landmarks.json, from OpenStreetMap), building metres. */
export interface Landmark {
  label: string;              // "School No. 94"
  label_az: string;           // "94 saylı orta məktəb"
  kind: LandmarkKind;
  alias?: string;
  paths?: { width: number; points: [number, number][] }[];
  name: string;               // as mapped
  at: [number, number];
  outline: [number, number][] | null;    // the building
  grounds: [number, number][] | null;    // its plot (school yard, kindergarten grounds)
  height: number | null;      // mapped height, when there is one
}

export interface LandmarksFile {
  landmarks: Landmark[];
  streets: { name: string; labels: [number, number, number][] }[];   // x, y, street angle in degrees from +x
}

export interface CellsFile {
  building: { width: number; depth: number; height: number };
  site: Site;
  floors: Floor[];
  towers: Tower[];
  cells: Cell[];
  core_plan?: CorePlan;
}

export type Status = "available" | "reserved" | "sold";

export type RoomKind = "living" | "bedroom" | "kitchen" | "bathroom" | "hall" | "balcony";

export interface Room {
  name: string;               // as on the floor plan, "Mətbəx"
  name_en: string;            // "Kitchen"
  kind: RoomKind;
  kitchenette?: boolean;     // open kitchen in the living room
  area_m2: number;            // estimated in proposed conversions
  rects: [number, number, number, number][];   // x0, y0, x1, y1 in building metres; they tile the apartment
}

export interface Apartment {
  id: string;                 // "B-F07-2A"
  number: string;             // "B-701" (placeholder numbering)
  tower: string;              // "A", "B" or "C"
  type: string;               // type code on the floor plan, "2A"; first digit = room count
  floor: number;
  cells: string[];            // cell IDs the apartment is made of
  room_count: number;         // listed category, independent of proposed conversions
  bedrooms: number;
  area_m2: number;            // official total from the floor plan, balcony included
  area_secondary_m2: number;  // second figure on the plan; meaning not stated
  position: string;
  rooms: Room[];
  status: Status;
  price: number | null;
  /** ABB Home's id for this apartment, once linked to its live data (catalog/abb.ts). */
  propertyId?: number;
}

export interface ApartmentsFile {
  areas: string;              // what the two area figures are
  apartments: Apartment[];
}
