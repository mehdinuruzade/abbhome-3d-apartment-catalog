import type { Apartment, Status } from "./types";

export interface Filters {
  query: string;
  tower: string | null;       // null = any
  rooms: number | null;       // room count, null = any
  floorMin: number;
  floorMax: number;
  areaMin: number;
  areaMax: number;
  status: Status | null;      // null = any
  priceMin: number | null;    // manat, null = no limit; a price filter leaves out "price on request"
  priceMax: number | null;
}

/** The widest filters for this set of apartments, i.e. "show everything". */
export function openFilters(apartments: Apartment[]): Filters {
  const floors = apartments.map((a) => a.floor);
  const areas = apartments.map((a) => a.area_m2);
  return {
    query: "",
    tower: null,
    rooms: null,
    floorMin: Math.min(...floors),
    floorMax: Math.max(...floors),
    areaMin: Math.floor(Math.min(...areas)),
    areaMax: Math.ceil(Math.max(...areas)),
    status: null,
    priceMin: null,
    priceMax: null,
  };
}

export function isFiltering(f: Filters, open: Filters): boolean {
  return (Object.keys(f) as (keyof Filters)[]).some((k) => f[k] !== open[k]);
}

const compact = (value: string) => value.toUpperCase().replace(/[\s\-–—]/g, "");
export function matches(a: Apartment, f: Filters): boolean {
  if (f.query) {
    const q = compact(f.query);
    if (!compact(a.number).includes(q) && !compact(a.type).startsWith(q) && compact(a.id) !== q) return false;
  }
  return (
    (f.tower === null || a.tower === f.tower) &&
    (f.rooms === null || a.room_count === f.rooms) &&
    a.floor >= f.floorMin && a.floor <= f.floorMax &&
    a.area_m2 >= f.areaMin && a.area_m2 <= f.areaMax &&
    (f.status === null || a.status === f.status) &&
    (f.priceMin === null || (a.price !== null && a.price >= f.priceMin)) &&
    (f.priceMax === null || (a.price !== null && a.price <= f.priceMax))
  );
}
