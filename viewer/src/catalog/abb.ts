import type { Apartment, Status } from "./types";
import { fetchRetry } from "../net";

// Live apartment data from ABB Home's own service (the one behind the picture
// viewer on abbhome.az): GET <api>buildings/<buildingId>/published-spin-viewer.
// The response is made for that viewer (views, frames, polygons); the catalog
// takes only the apartments in it: property id, number, floor, rooms, area,
// price and status. See docs/CURRENT_SOLUTION.md.

export interface AbbProperty {
  propertyId: number;
  propertyNumber: string;
  propertyType: string;
  status: string;
  area: number;
  roomCount: number;
  price: number | null;
  planUrl: string | null;
  floorNumber: string;
  /** The model apartment this one is, set in ABB Home's admin (e.g. "B-F07-2A"). */
  modelId?: string | null;
}

interface SpinViewer {
  views?: { polygons?: { property?: AbbProperty | null }[] }[];
}

/** Where the data comes from: the service's base URL (with a trailing slash)
 *  and which of its buildings each of the model's towers is. */
export interface AbbSource {
  api: string;
  buildings: Record<string, number>;
}

const STATUS: Record<string, Status> = { AVAILABLE: "available", RESERVED: "reserved", SOLD: "sold" };

/** Every apartment of one building, once each (one on a corner is drawn on two views). */
export async function fetchProperties(api: string, buildingId: number): Promise<AbbProperty[]> {
  const res = await fetchRetry(`${api}buildings/${buildingId}/published-spin-viewer`, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`building ${buildingId}: ${res.status}`);
  const data = (await res.json()) as SpinViewer;
  const byId = new Map<number, AbbProperty>();
  for (const view of data.views ?? []) {
    for (const polygon of view.polygons ?? []) {
      const p = polygon.property;
      if (p && p.propertyType === "residential") byId.set(p.propertyId, p);
    }
  }
  return [...byId.values()];
}

/** Which of a tower's model apartments each real one is. On abbhome.az the
 *  admin links them, and each real apartment arrives with its `modelId`: those
 *  links are taken as they are, and nothing is guessed. Without any (the demo,
 *  on today's service) they are paired floor by floor: same
 *  number of rooms, nearest area. Two real apartments of the same size on a
 *  floor (the two 2-room ones) go to the model's in number order: an
 *  assumption until the service can say where each one is. */
export function linkProperties(apartments: Apartment[], properties: AbbProperty[]): Map<string, AbbProperty> {
  const links = new Map<string, AbbProperty>();
  const linked = properties.filter((p) => p.modelId);
  if (linked.length) {
    const ids = new Set(apartments.map((a) => a.id));
    for (const p of linked) if (ids.has(p.modelId!)) links.set(p.modelId!, p);
    return links;
  }
  const floors = new Set(properties.map((p) => Number(p.floorNumber)));
  for (const floor of floors) {
    for (const rooms of new Set(properties.filter((p) => Number(p.floorNumber) === floor).map((p) => p.roomCount))) {
      const theirs = properties.filter((p) => Number(p.floorNumber) === floor && p.roomCount === rooms)
        .sort((a, b) => a.area - b.area || Number(a.propertyNumber) - Number(b.propertyNumber));
      const ours = apartments.filter((a) => a.floor === floor && a.room_count === rooms)
        .sort((a, b) => a.area_m2 - b.area_m2 || a.number.localeCompare(b.number));
      // Each real apartment takes the free model apartment nearest in area.
      const free = [...ours];
      for (const p of theirs) {
        if (!free.length) break;
        let best = 0;
        for (let i = 1; i < free.length; i++) {
          if (Math.abs(free[i].area_m2 - p.area) < Math.abs(free[best].area_m2 - p.area) - 1e-6) best = i;
        }
        links.set(free.splice(best, 1)[0].id, p);
      }
    }
  }
  return links;
}

/** Writes a real apartment's data onto its model apartment; true if anything changed. */
export function applyProperty(apt: Apartment, p: AbbProperty): boolean {
  const status = STATUS[p.status] ?? "sold";
  const number = `${apt.tower}-${p.propertyNumber}`;
  const price = typeof p.price === "number" && p.price > 0 ? p.price : null;
  const changed = apt.status !== status || apt.price !== price || apt.number !== number || apt.area_m2 !== p.area ||
    apt.propertyId !== p.propertyId;
  apt.status = status;
  apt.price = price;
  apt.number = number;
  apt.area_m2 = p.area;
  apt.propertyId = p.propertyId;
  return changed;
}
