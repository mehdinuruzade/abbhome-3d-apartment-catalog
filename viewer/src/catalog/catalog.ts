import type {
  Apartment, ApartmentsFile, Cell, CellsFile, CorePlan, Dressing, Floor, LandmarksFile, Room, RoomKind, Status, Tower,
} from "./types";
import { applyProperty, fetchProperties, linkProperties, type AbbProperty, type AbbSource } from "./abb";
import { ABB } from "../config";
import { fetchRetry } from "../net";

/** Everything the viewer needs, with lookups by ID. Apartments can come from
 *  apartments.json today and from the back-office API later: only the
 *  apartment list changes, the cells stay fixed. */
export interface Catalog {
  building: CellsFile["building"];
  site: CellsFile["site"];
  floors: Floor[];
  towers: Tower[];
  towerById: Map<string, Tower>;
  /** Middle of the whole complex, building metres. */
  centre: [number, number];
  cells: Cell[];
  cellById: Map<string, Cell>;
  apartments: Apartment[];
  apartmentById: Map<string, Apartment>;
  apartmentByCell: Map<string, Apartment>;
  dressing: Dressing;
  corePlan: CorePlan | null;
  landmarks: LandmarksFile | null;
  /** The apartments came from the sales API (live statuses and prices), not the static file. */
  live: boolean;
  /** ABB Home's live data, when any of it was linked (for refreshing it). */
  abb?: AbbSource | null;
}

export function buildCatalog(cellsFile: CellsFile, apartmentsFile: ApartmentsFile,
  dressing: Dressing = { trees: [], cars: [] }, landmarks: LandmarksFile | null = null): Catalog {
  const apartmentByCell = new Map<string, Apartment>();
  for (const apt of apartmentsFile.apartments) {
    for (const id of apt.cells) apartmentByCell.set(id, apt);
  }
  const towers = cellsFile.towers;
  const xs = towers.flatMap((t) => [t.rect[0], t.rect[2]]), ys = towers.flatMap((t) => [t.rect[1], t.rect[3]]);
  return {
    building: cellsFile.building,
    site: cellsFile.site,
    floors: cellsFile.floors,
    towers,
    towerById: new Map(towers.map((t) => [t.id, t])),
    centre: [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2],
    cells: cellsFile.cells,
    cellById: new Map(cellsFile.cells.map((c) => [c.id, c])),
    apartments: apartmentsFile.apartments,
    apartmentById: new Map(apartmentsFile.apartments.map((a) => [a.id, a])),
    apartmentByCell,
    dressing,
    corePlan: cellsFile.core_plan ?? null,
    landmarks,
    live: false,
  };
}

/** The live data an API serves for the apartments: only these fields are
 *  read (anything else is ignored); the plans, rooms and cells always come
 *  from apartments.json. Apartments it leaves out keep the file's values. */
export interface LiveApartments {
  apartments: { id: string; status: Status; price: number | null }[];
}

/** `api`: the live data API (GET <api>apartments, see LiveApartments); its
 *  statuses and prices are laid over apartments.json. If it is null or
 *  doesn't answer, apartments.json is used as it is (`live` false). */
export async function loadCatalog(base = "/", api: string | null = null, abb: AbbSource | null = ABB): Promise<Catalog> {
  const [cells, apartments, dressing, landmarks, sales, real] = await Promise.all([
    fetchJson<CellsFile>(`${base}cells.json`),
    fetchJson<ApartmentsFile>(`${base}apartments.json`),
    // Trees, cars, landmarks and street names are decoration: the catalog works without them.
    fetchJson<Dressing>(`${base}site.json`).catch(() => undefined),
    fetchJson<LandmarksFile>(`${base}landmarks.json`).catch(() => null),
    api ? fetchJson<LiveApartments>(`${api}apartments`).catch(() => null) : null,
    abb ? fetchAbb(abb) : null,
  ]);
  // ABB Home's live data, tower by tower: its apartments are linked to the
  // model's, which take their number, area, price and status. In a tower whose
  // data is complete (most of its floors are there), model apartments with no
  // real counterpart are left out: they are not sold as apartments.
  const links = new Map<string, AbbProperty>();
  let listed = apartments.apartments;
  for (const [tower, properties] of real ?? []) {
    const mine = listed.filter((a) => a.tower === tower);
    const found = linkProperties(mine, properties);
    for (const [id, p] of found) links.set(id, p);
    const floors = new Set(mine.map((a) => a.floor)), covered = new Set(properties.map((p) => Number(p.floorNumber)));
    const complete = [...floors].filter((f) => covered.has(f)).length >= floors.size / 2;
    if (complete) listed = listed.filter((a) => a.tower !== tower || found.has(a.id));
  }
  const catalog = buildCatalog(cells, { ...apartments, apartments: listed }, dressing, landmarks);
  if (sales) applySales(catalog, sales);
  for (const [id, p] of links) {
    const apt = catalog.apartmentById.get(id);
    if (apt) applyProperty(apt, p);
  }
  return { ...catalog, live: sales !== null || links.size > 0, abb: links.size > 0 ? abb : null };
}

/** Each tower's real apartments (a tower whose building doesn't answer is skipped). */
async function fetchAbb(abb: AbbSource): Promise<[string, AbbProperty[]][]> {
  const towers = await Promise.all(Object.entries(abb.buildings).map(async ([tower, id]) =>
    [tower, await fetchProperties(abb.api, id).catch(() => [] as AbbProperty[])] as [string, AbbProperty[]]));
  return towers.filter(([, list]) => list.length > 0);
}

/** Fetches ABB Home's data again and writes any change into the linked apartments; true if anything changed. */
async function refreshAbb(catalog: Catalog): Promise<boolean> {
  if (!catalog.abb) return false;
  const byProperty = new Map(catalog.apartments.flatMap((a) => (a.propertyId ? [[a.propertyId, a] as const] : [])));
  let changed = false;
  for (const [, properties] of await fetchAbb(catalog.abb)) {
    for (const p of properties) {
      const apt = byProperty.get(p.propertyId);
      if (apt && applyProperty(apt, p)) changed = true;
    }
  }
  return changed;
}

/** Lays live statuses and prices over the catalog's apartments, in place; true if anything changed. */
function applySales(catalog: Catalog, live: LiveApartments): boolean {
  let changed = false;
  for (const { id, status, price } of live.apartments ?? []) {
    const apt = catalog.apartmentById.get(id);
    const ok = (status === "available" || status === "reserved" || status === "sold") &&
      (price === null || (typeof price === "number" && price >= 0));
    if (!apt || !ok || (apt.status === status && apt.price === price)) continue;
    apt.status = status;
    apt.price = price;
    changed = true;
  }
  return changed;
}

/** Fetches the live statuses and prices and writes any change into the
 *  catalog's apartments in place (so everything keyed on them keeps its
 *  identity). True if anything changed; false too when the API is away. */
export async function refreshSales(catalog: Catalog, api: string | null): Promise<boolean> {
  try {
    const own = api ? applySales(catalog, await fetchJson<LiveApartments>(`${api}apartments`)) : false;
    const real = await refreshAbb(catalog);          // ABB Home's data last: it wins over the demo's
    return own || real;
  } catch {
    return false;
  }
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetchRetry(url);
  if (!res.ok) throw new Error(`Could not load ${url} (${res.status})`);
  return (await res.json()) as T;
}

/** Middle of a tower's footprint, building metres. */
export const towerCentre = (t: Tower): [number, number] => [(t.rect[0] + t.rect[2]) / 2, (t.rect[1] + t.rect[3]) / 2];

export function cellsOf(catalog: Catalog, apt: Apartment): Cell[] {
  return apt.cells.flatMap((id) => catalog.cellById.get(id) ?? []);
}

export const STATUS: Record<Status, { label: string; color: string }> = {
  available: { label: "Available", color: "#2da44e" },
  reserved: { label: "Reserved", color: "#d4a72c" },
  sold: { label: "Sold", color: "#cf222e" },
};

/** Floor finish colours per room kind, used in the floor view and the apartment
 *  plan: oak in the living room and hall, a paler oak in bedrooms, stone tiles in
 *  the kitchen, ceramic in bathrooms, decking on balconies. */
export const ROOM_FILL: Record<RoomKind, string> = {
  living: "#e8cfa6",
  bedroom: "#eedcbd",
  kitchen: "#e4e0d8",
  bathroom: "#d3e4e8",
  hall: "#dcc39c",
  balcony: "#cdbda3",
};

/** Where to put a room's label: the middle of its largest rectangle. */
export function roomAnchor(room: Room): [number, number] {
  const area = ([x0, y0, x1, y1]: number[]) => (x1 - x0) * (y1 - y0);
  const [x0, y0, x1, y1] = room.rects.reduce((a, b) => (area(b) > area(a) ? b : a));
  return [(x0 + x1) / 2, (y0 + y1) / 2];
}

export const roomsLabel = (n: number) => `${n}-room`;

export const formatArea = (m2: number) => `${m2.toFixed(2)} m²`;

export const formatPrice = (price: number | null) =>
  price === null ? "Price on request" : new Intl.NumberFormat("en", { maximumFractionDigits: 0 }).format(price) + " ₼";
