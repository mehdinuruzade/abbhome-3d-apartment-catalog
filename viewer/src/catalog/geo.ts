import type { Catalog } from "./catalog";

// Building metres to latitude and longitude: the inverse of the transform in
// blender/site_context.py (and blender/landmarks.py), which places OpenStreetMap
// round the building. There, a point's east and north metres from the client's
// pin (site.pin) are turned by north_bearing, and the pin sits at
// (width / 2 − PLOT_OFFSET, depth / 2) in building coordinates.

const PLOT_OFFSET = 7;   // metres: the building's centre is this far along the front from the pin (site_context.PLOT_OFFSET)

/** Metres per degree of latitude and of longitude at `lat` (as site_context._metres_per_degree). */
function metresPerDegree(lat: number): [number, number] {
  const p = (lat * Math.PI) / 180;
  return [111132.92 - 559.82 * Math.cos(2 * p) + 1.175 * Math.cos(4 * p), 111412.84 * Math.cos(p) - 93.5 * Math.cos(3 * p)];
}

export type LatLon = [number, number];

/** A function from building metres [x, y] to [lat, lon]. */
export function geoOf(catalog: Catalog): (p: [number, number]) => LatLon {
  const [lat0, lon0] = catalog.site.pin;
  const b = (catalog.site.north_bearing * Math.PI) / 180;
  const s = Math.sin(b), c = Math.cos(b);
  const px = catalog.building.width / 2 - PLOT_OFFSET, py = catalog.building.depth / 2;
  const [mLat, mLon] = metresPerDegree(lat0);
  return ([x, y]) => {
    const dx = x - px, dy = y - py;
    const east = dx * c + dy * s, north = -dx * s + dy * c;
    return [lat0 + north / mLat, lon0 + east / mLon];
  };
}
