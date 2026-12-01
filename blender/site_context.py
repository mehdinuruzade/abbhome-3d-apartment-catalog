"""The real surroundings of the plot, from OpenStreetMap data (data/osm/area.json),
converted to building coordinates: metres, x along the front facade (towards the
building's east end), y towards the back, origin at the south-west corner of the
building (see build_building.py). Plain Python, so it also runs outside Blender:

    python3 blender/site_context.py      # prints a summary

The building's front faces Ruhulla Axundov street; the rotation comes from the
street's direction at the pin. The building's centre sits PLOT_OFFSET from the
pin (in building axes): centred exactly on the pin, its west wall would be 3 m
from the mapped 9-storey tower next door, so it moves 7 m east along the street.
"""

import json
import math
import os
import random

PLOT = {"lat": 40.414131, "lon": 49.960717}   # the client's pin, Baku
PLOT_OFFSET = (7.0, 0.0)    # building centre relative to the pin, metres along (front, depth)
FRONT_STREET = "Ruhulla Axundov"
RADIUS = 220                # trees are planted this far from the building, no further
OSM_FILE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "osm", "area.json")

LEVEL_HEIGHT = 3.0
ROAD_WIDTH = {   # metres, by OSM highway type
    "primary": 12, "secondary": 10, "tertiary": 9, "unclassified": 7, "residential": 7,
    "living_street": 6, "service": 4.5, "pedestrian": 4, "footway": 2.2, "path": 1.8,
    "cycleway": 2, "steps": 2,
}
PATHS = {"footway", "path", "pedestrian", "cycleway", "steps"}
GREEN = {"grass", "park", "garden", "meadow", "village_green", "playground", "pitch", "recreation_ground",
         "scrub", "wood", "forest", "tree_row"}


def _metres_per_degree(lat):
    """Metres per degree of latitude and of longitude at `lat`."""
    p = math.radians(lat)
    return (111132.92 - 559.82 * math.cos(2 * p) + 1.175 * math.cos(4 * p),
            111412.84 * math.cos(p) - 93.5 * math.cos(3 * p))


def _bearing(dx, dy):
    """Compass bearing of an east/north vector, degrees."""
    return math.degrees(math.atan2(dx, dy)) % 360


def load(building_size, site_rects, footprints=(), path=OSM_FILE):
    """Everything around the plot, in building coordinates (tower A's).

    building_size: (width, depth) of tower A in metres.
    site_rects: (x0, y0, x1, y1) rectangles that together make the project's
        own plot; mapped features on it are dropped (the new buildings replace
        them) and streets crossing it are cut back to its edge.
    footprints: (x0, y0, x1, y1) of the new buildings; mapped buildings that
        overlap one are demolished."""
    with open(path) as fh:
        elements = json.load(fh)["elements"]
    m_lat, m_lon = _metres_per_degree(PLOT["lat"])

    def local(pt):            # east, north metres from the pin
        return ((pt["lon"] - PLOT["lon"]) * m_lon, (pt["lat"] - PLOT["lat"]) * m_lat)

    north_bearing = _front_orientation(elements, local)
    w, d = building_size
    px, py = w / 2 - PLOT_OFFSET[0], d / 2 - PLOT_OFFSET[1]     # the pin in building coordinates
    s, c = math.sin(math.radians(north_bearing)), math.cos(math.radians(north_bearing))

    def model(pt):            # building coordinates
        e, n = local(pt)
        return (px + e * c - n * s, py + e * s + n * c)

    def on_site(x, y, margin=0.0):
        return any(x0 - margin <= x <= x1 + margin and y0 - margin <= y <= y1 + margin for x0, y0, x1, y1 in site_rects)

    def near(x, y):
        return math.hypot(x - w / 2, y - d / 2) < RADIUS

    def clashes(pts):          # mapped buildings standing where a new one goes are demolished
        for x0, y0, x1, y1 in [(0, 0, w, d), *footprints]:
            box = [(x0 - 2, y0 - 2), (x1 + 2, y0 - 2), (x1 + 2, y1 + 4), (x0 - 2, y1 + 4)]
            if any(x0 - 2 <= x <= x1 + 2 and y0 - 2 <= y <= y1 + 4 for x, y in pts) or any(inside(x, y, pts) for x, y in box):
                return True
        return False

    out = {"north_bearing": north_bearing, "pin": (px, py), "buildings": [], "roads": [], "areas": [], "trees": []}
    for el in elements:
        tags = el.get("tags", {})
        if el["type"] == "node":
            x, y = model(el)
            if tags.get("natural") == "tree" and not on_site(x, y) and near(x, y):
                out["trees"].append((x, y))
            continue
        rings = _outer_rings(el)
        if "building" in tags or "building:part" in tags:
            for ring in rings:
                pts = _clean([model(p) for p in ring])
                if len(pts) < 3 or on_site(*_centroid(pts)) or clashes(pts):
                    continue
                out["buildings"].append({"outline": _ccw(pts), **_height(tags, _area(pts))})
        elif "highway" in tags and el["type"] == "way":
            kind = tags["highway"]
            if kind not in ROAD_WIDTH or tags.get("area") == "yes":
                continue
            width = float(tags["width"]) if _number(tags.get("width")) else ROAD_WIDTH[kind]
            for pts in _off_site([model(p) for p in el["geometry"]], on_site):
                out["roads"].append({"points": pts, "width": width, "kind": "path" if kind in PATHS else "road",
                                     "name": tags.get("name", "")})
        else:
            kind = tags.get("landuse") or tags.get("leisure") or tags.get("natural") or tags.get("amenity")
            area_kind = "green" if kind in GREEN else "parking" if kind == "parking" else None
            if area_kind is None:
                continue
            for ring in rings:
                pts = _clean([model(p) for p in ring])
                if len(pts) >= 3 and not on_site(*_centroid(pts)):
                    out["areas"].append({"outline": _ccw(pts), "kind": area_kind, "woody": kind in ("wood", "forest", "scrub")})

    out["trees"] += [t for t in _scatter_trees(out["areas"], on_site, (w / 2, d / 2)) if near(*t)]
    # OpenStreetMap has few single trees here, but the streets are tree-lined.
    out["trees"] += [t for t in _street_trees(out["roads"], on_site)
                     if math.hypot(t[0] - w / 2, t[1] - d / 2) < 0.75 * RADIUS]
    # Not under a building.
    out["trees"] = [t for t in out["trees"] if not any(inside(*t, b["outline"]) for b in out["buildings"])]
    # Each tree gets a kind and a size, deterministically.
    rng = random.Random(3)
    kinds = ["round"] * 13 + ["poplar"] * 4 + ["pine"] * 3
    out["trees"] = [(x, y, kinds[rng.randrange(len(kinds))], round(rng.uniform(0.75, 1.3), 2)) for x, y in out["trees"]]

    def clear(x, y, margin=0.0):
        return not on_site(x, y, margin) and not any(inside(x, y, b["outline"]) for b in out["buildings"])

    streets = [r for r in out["roads"] if r["kind"] == "road"]
    out["sidewalks"] = _sidewalks(streets, lambda x, y: clear(x, y) and near(x, y))
    out["cars"] = _parked_cars(streets, out["areas"], lambda x, y: clear(x, y, 3.0) and near(x, y))
    out["lamps"] = _street_lamps(streets, lambda x, y: clear(x, y, 1.0) and near(x, y))
    return out


def _street_lamps(streets, allowed, spacing=22.0):
    """Lamp posts at the outer edge of the sidewalks, alternating sides:
    (x, y, heading of the arm towards the road in degrees from +x)."""
    lamps = []
    for road in streets:
        if road["width"] < 6:
            continue
        off = road["width"] / 2 + SIDEWALK - 0.45
        side, carry = 1, spacing / 2
        for (ax, ay), (bx, by) in zip(road["points"], road["points"][1:]):
            length = math.hypot(bx - ax, by - ay)
            if length < 1e-3:
                continue
            ux, uy = (bx - ax) / length, (by - ay) / length
            s = carry
            while s < length:
                x, y = ax + ux * s - uy * off * side, ay + uy * s + ux * off * side
                if allowed(x, y) and not _near_other_street(x, y, road, streets, 2.0):
                    heading = math.degrees(math.atan2(-ux * side, uy * side))   # back towards the road
                    lamps.append((round(x, 2), round(y, 2), round(heading, 1)))
                side = -side
                s += spacing
            carry = s - length
    return lamps


SIDEWALK = 2.4          # metres wide, kerb 0.12 m high
CAR_COLOURS = 7         # how many paint colours the viewer offers (see BuildingViewer.tsx)


def _distance_to(x, y, road):
    best = float("inf")
    for (ax, ay), (bx, by) in zip(road["points"], road["points"][1:]):
        dx, dy = bx - ax, by - ay
        t = max(0.0, min(1.0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy or 1)))
        best = min(best, math.hypot(x - ax - t * dx, y - ay - t * dy))
    return best


def _near_other_street(x, y, road, streets, margin):
    return any(o is not road and _distance_to(x, y, o) < o["width"] / 2 + margin for o in streets)


def _sidewalks(streets, allowed, step=2.0):
    """Raised sidewalks along both sides of streets 6 m wide or more, in 2 m pieces;
    pieces at junctions, on the plot or under buildings are left out. Each piece is
    {"quad": counter-clockwise corners, "kerb": the road-side edge, oriented so the
    kerb face looks at the road}."""
    pieces = []
    for road in streets:
        if road["width"] < 6:
            continue
        hw = road["width"] / 2
        for (ax, ay), (bx, by) in zip(road["points"], road["points"][1:]):
            length = math.hypot(bx - ax, by - ay)
            if length < 0.5:
                continue
            ux, uy = (bx - ax) / length, (by - ay) / length
            nx, ny = -uy, ux
            steps = max(1, math.ceil(length / step))
            for k in range(steps):
                s0, s1 = length * k / steps, length * (k + 1) / steps
                for side in (1, -1):
                    def at(s, off):
                        return (ax + ux * s + nx * off * side, ay + uy * s + ny * off * side)
                    mid = at((s0 + s1) / 2, hw + SIDEWALK / 2)
                    if not allowed(*mid) or _near_other_street(*mid, road, streets, 1.2):
                        continue
                    quad = [at(s0, hw), at(s1, hw), at(s1, hw + SIDEWALK), at(s0, hw + SIDEWALK)]
                    kerb = (quad[0], quad[1])
                    if side == -1:
                        quad, kerb = quad[::-1], (quad[1], quad[0])
                    pieces.append({"quad": quad, "kerb": kerb})
    return pieces


def _parked_cars(streets, areas, allowed):
    """Cars parked at the kerb of residential streets and in mapped car parks:
    (x, y, heading in degrees, colour index)."""
    rng = random.Random(5)
    cars = []
    for road in streets:
        if road["width"] < 6:
            continue
        off = road["width"] / 2 - 1.15
        for (ax, ay), (bx, by) in zip(road["points"], road["points"][1:]):
            length = math.hypot(bx - ax, by - ay)
            if length < 6:
                continue
            ux, uy = (bx - ax) / length, (by - ay) / length
            heading = math.degrees(math.atan2(uy, ux))
            s = 3.0
            while s < length - 3.0:
                for side in (1, -1):
                    x, y = ax + ux * s - uy * off * side, ay + uy * s + ux * off * side
                    if rng.random() < 0.36 and allowed(x, y) and not _near_other_street(x, y, road, streets, 6.0):
                        cars.append((round(x, 2), round(y, 2), round(heading + (180 if side < 0 else 0), 1),
                                     rng.randrange(CAR_COLOURS)))
                s += 5.8
    for a in areas:
        if a["kind"] != "parking":
            continue
        xs, ys = [p[0] for p in a["outline"]], [p[1] for p in a["outline"]]
        y = min(ys) + 2.8
        while y < max(ys) - 2.8:
            x = min(xs) + 1.4
            while x < max(xs) - 1.4:
                if inside(x, y, a["outline"]) and allowed(x, y) and rng.random() < 0.55:
                    cars.append((round(x, 2), round(y, 2), 90.0 + rng.choice((0, 180)), rng.randrange(CAR_COLOURS)))
                x += 2.7
            y += 5.6
    return cars


def _front_orientation(elements, local):
    """Bearing of the building's +y axis (its back), so the front faces the
    nearest segment of the front street, square to it."""
    best = None
    for el in elements:
        if el["type"] != "way" or FRONT_STREET.lower() not in el.get("tags", {}).get("name", "").lower():
            continue
        pts = [local(p) for p in el["geometry"]]
        for (ax, ay), (bx, by) in zip(pts, pts[1:]):
            dx, dy = bx - ax, by - ay
            t = max(0.0, min(1.0, -(ax * dx + ay * dy) / (dx * dx + dy * dy or 1)))
            px, py = ax + t * dx, ay + t * dy
            d = math.hypot(px, py)
            if best is None or d < best[0]:
                best = (d, (dx, dy), (px, py))
    if best is None:
        raise RuntimeError(f"no street named {FRONT_STREET!r} in {OSM_FILE}")
    _, (dx, dy), (px, py) = best
    street = _bearing(dx, dy)
    towards = _bearing(px, py)                   # from the pin to the street
    front = min((street + 90) % 360, (street - 90) % 360,
                key=lambda b: abs((b - towards + 180) % 360 - 180))
    return (front + 180) % 360


def _outer_rings(el):
    if el["type"] == "way":
        geom = el.get("geometry", [])
        return [geom] if len(geom) >= 4 and geom[0] == geom[-1] else []
    return [m["geometry"] for m in el.get("members", [])
            if m.get("role") == "outer" and len(m.get("geometry", [])) >= 4]


def _height(tags, area):
    if _number(tags.get("height")):
        h = float(tags["height"])
        return {"height": h, "levels": max(1, round(h / LEVEL_HEIGHT))}
    if _number(tags.get("building:levels")):
        levels = max(1, round(float(tags["building:levels"])))
    else:
        kind = tags.get("building", "yes")
        if kind in ("garage", "garages", "shed", "kiosk", "roof", "hut"):
            levels = 1
        elif kind in ("house", "detached", "semidetached_house"):
            levels = 2
        else:   # unmapped height: guess from the footprint (the area is mostly 5-storey blocks)
            levels = 1 if area < 90 else 2 if area < 250 else 3 if area < 450 else 5
    return {"height": levels * LEVEL_HEIGHT + 0.6, "levels": levels}


def _number(v):
    try:
        float(v)
        return True
    except (TypeError, ValueError):
        return False


def _clean(pts):
    if len(pts) > 1 and pts[0] == pts[-1]:
        pts = pts[:-1]
    return [p for i, p in enumerate(pts) if i == 0 or math.dist(p, pts[i - 1]) > 0.05]


def _area(pts):
    return 0.5 * sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in zip(pts, pts[1:] + pts[:1]))


def _ccw(pts):
    return pts if _area(pts) > 0 else pts[::-1]


def _centroid(pts):
    return (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))


def inside(x, y, pts):
    hit = False
    for (x0, y0), (x1, y1) in zip(pts, pts[1:] + pts[:1]):
        if (y0 > y) != (y1 > y) and x < x0 + (y - y0) * (x1 - x0) / (y1 - y0):
            hit = not hit
    return hit


def _off_site(pts, on_site, step=1.0):
    """The stretches of a polyline off the plot: segments that may cross it are
    sampled every `step` metres and cut where they enter it."""
    runs, run = [], []
    for (ax, ay), (bx, by) in zip(pts, pts[1:]):
        length = math.hypot(bx - ax, by - ay)
        n = max(1, math.ceil(length / step)) if on_site(ax, ay, 40) or on_site(bx, by, 40) or length > 80 else 1
        for k in range(n):
            x, y = ax + (bx - ax) * k / n, ay + (by - ay) * k / n
            if on_site(x, y):
                if len(run) > 1:
                    runs.append(run)
                run = []
            elif not run or k == 0 or n > 1:
                run.append((x, y))
    if not on_site(*pts[-1]):
        run.append(pts[-1])
    if len(run) > 1:
        runs.append(run)
    # Samples only matter at the cuts: keep a stretch's ends and its mapped corners.
    corners = set(pts)
    return [[p for i, p in enumerate(r) if i in (0, len(r) - 1) or p in corners] for r in runs]


def _street_trees(roads, on_site, spacing=13.0, setback=2.5):
    """Trees along both sides of the streets (not paths), skipping the plot and
    any spot that falls on another street."""
    rng = random.Random(11)
    streets = [r for r in roads if r["kind"] == "road"]

    def on_street(x, y):
        for r in streets:
            hw = r["width"] / 2 + 0.8
            for (ax, ay), (bx, by) in zip(r["points"], r["points"][1:]):
                dx, dy = bx - ax, by - ay
                t = max(0.0, min(1.0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy or 1)))
                if math.hypot(x - ax - t * dx, y - ay - t * dy) < hw:
                    return True
        return False

    trees = []
    for r in streets:
        offset = r["width"] / 2 + setback
        carry = rng.uniform(0, spacing)
        for (ax, ay), (bx, by) in zip(r["points"], r["points"][1:]):
            length = math.hypot(bx - ax, by - ay)
            if length < 1e-3:
                continue
            ux, uy = (bx - ax) / length, (by - ay) / length
            s = carry
            while s < length:
                for side in (1, -1):
                    x = ax + ux * s - uy * offset * side
                    y = ay + uy * s + ux * offset * side
                    if not on_site(x, y, 2) and not on_street(x, y) \
                            and rng.random() < 0.8:
                        trees.append((x, y))
                s += spacing
            carry = s - length
    return trees


def _scatter_trees(areas, on_site, centre, spacing=7.0):
    """Trees on mapped green areas, on a jittered grid (deterministic)."""
    rng = random.Random(7)
    cx, cy = centre
    trees = []
    for a in areas:
        if a["kind"] != "green":
            continue
        # Only the part of the area within RADIUS of the plot.
        xs = [min(max(p[0], cx - RADIUS), cx + RADIUS) for p in a["outline"]]
        ys = [min(max(p[1], cy - RADIUS), cy + RADIUS) for p in a["outline"]]
        step = spacing * (0.7 if a["woody"] else 1.0)
        y = min(ys) + step / 2
        while y < max(ys):
            x = min(xs) + step / 2
            while x < max(xs):
                jx, jy = x + rng.uniform(-0.35, 0.35) * step, y + rng.uniform(-0.35, 0.35) * step
                if inside(jx, jy, a["outline"]) and not on_site(jx, jy) \
                        and rng.random() < 0.55:
                    trees.append((jx, jy))
                x += step
            y += step
    return trees


if __name__ == "__main__":
    ctx = load((34.547, 27.019), [(-9.3, -11.9, 47.4, 38.2)])
    print("north bearing (building +y):", round(ctx["north_bearing"], 1), " pin at", [round(v, 1) for v in ctx["pin"]])
    print("buildings:", len(ctx["buildings"]), " roads:", len(ctx["roads"]),
          " areas:", len(ctx["areas"]), " trees:", len(ctx["trees"]),
          " sidewalk pieces:", len(ctx["sidewalks"]), " cars:", len(ctx["cars"]), " lamps:", len(ctx["lamps"]))
    named = sorted({r["name"] for r in ctx["roads"] if r["name"]})
    print("streets:", ", ".join(named))
    near = sorted(ctx["buildings"], key=lambda b: math.dist(_centroid(b["outline"]), (17.3, 13.5)))[:8]
    for b in near:
        cxb, cyb = _centroid(b["outline"])
        print(f"  building at ({cxb:6.1f}, {cyb:6.1f})  {b['levels']} levels, {abs(_area(b['outline'])):6.0f} m2")
