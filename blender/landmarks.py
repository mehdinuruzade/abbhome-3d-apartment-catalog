"""Landmarks and street names for the website, from OpenStreetMap (plain Python,
no Blender):

    python3 blender/landmarks.py

reads data/osm/area.json (the streets and buildings round the plot),
data/osm/nominatim/*.json (the named places, looked up in OpenStreetMap's
Nominatim search) and web/cells.json (the building's size), and writes
web/landmarks.json in building metres, placed exactly as site_context.py places
the rest of the map.

Each place is one search, with the answers kept to the area round the plot:

    https://nominatim.openstreetmap.org/search?q=<query>&format=jsonv2
        &polygon_geojson=1&limit=5&viewbox=49.925,40.44,49.995,40.39&bounded=1

saved as data/osm/nominatim/<n>.json in the order of LANDMARKS (queries in
QUERY there). A place found as a point takes the outline of the mapped building
it stands in, and of its grounds (school yard, kindergarten plot), from
area.json. Places it cannot find are listed when the script runs and left off
the map.
"""

import json
import math
import os

import site_context as sc

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "web", "landmarks.json")

# The places to mark: what to look for in a mapped name, the label to show and
# the kind of place (the viewer picks an icon by kind).
LANDMARKS = [
    {"query": "94 saylı məktəb", "kinds": {"school"}, "label": "School No. 94", "label_az": "94 saylı orta məktəb",
     "kind": "school"},
    {"query": "192 saylı uşaq bağçası", "kinds": {"kindergarten"}, "label": "Kindergarten No. 192",
     "label_az": "192 saylı uşaq bağçası", "kind": "kindergarten"},
    {"query": "Aygün Mall", "kinds": {"mall", "retail", "commercial"}, "label": "Aygün Mall", "label_az": "Aygün Mall",
     "kind": "mall"},
    {"query": "Sabunçu Rayon İcra Hakimiyyəti", "kinds": {"townhall", "government", "public", "office"},
     "label": "Sabunchu District Executive Authority", "label_az": "Sabunçu Rayon İcra Hakimiyyəti", "kind": "government"},
]
STREET_REACH = 480      # metres from the building: streets labelled within this


def projection():
    """lat/lon -> building metres, the same transform site_context.load uses."""
    with open(sc.OSM_FILE) as fh:
        elements = json.load(fh)["elements"]
    with open(os.path.join(ROOT, "web", "cells.json")) as fh:
        cells = json.load(fh)
    size = cells["building"]
    m_lat, m_lon = sc._metres_per_degree(sc.PLOT["lat"])

    def local(pt):
        return ((pt["lon"] - sc.PLOT["lon"]) * m_lon, (pt["lat"] - sc.PLOT["lat"]) * m_lat)

    north = sc._front_orientation(elements, local)
    w, d = size["width"], size["depth"]
    px, py = w / 2 - sc.PLOT_OFFSET[0], d / 2 - sc.PLOT_OFFSET[1]
    s, c = math.sin(math.radians(north)), math.cos(math.radians(north))

    def model(pt):
        e, n = local(pt)
        return (round(px + e * c - n * s, 2), round(py + e * s + n * c, 2))
    # The project's land (rectangles), or the tower alone in an older export.
    plot = cells["site"].get("plot") or [[-10, -12, w + 10, d + 12]]
    return model, elements, (w / 2, d / 2), plot


def closed(pts):
    return pts[:-1] if len(pts) > 3 and pts[0] == pts[-1] else pts


def smallest_containing(x, y, ways, want):
    """The smallest mapped way round (x, y) whose tags `want` accepts."""
    hits = [w for w in ways if want(w["tags"]) and sc.inside(x, y, w["pts"])]
    return min(hits, key=lambda w: abs(sc._area(w["pts"])), default=None)


def on_plot(x, y, plot, margin=0.0):
    return any(x0 - margin < x < x1 + margin and y0 - margin < y < y1 + margin for x0, y0, x1, y1 in plot)


def overlap_m2(pts, plot, step=2.0):
    """Roughly how much of polygon `pts` lies on the plot, square metres."""
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    hits, y = 0, min(ys)
    while y < max(ys):
        x = min(xs)
        while x < max(xs):
            hits += on_plot(x, y, plot) and sc.inside(x, y, pts)
            x += step
        y += step
    return hits * step * step


def find_landmarks(model, elements, plot):
    ways = [{"tags": e.get("tags", {}), "pts": closed([model(p) for p in e["geometry"]])}
            for e in elements if e["type"] == "way" and e.get("geometry")]
    ways = [w for w in ways if len(w["pts"]) > 2]
    found, missing = [], []
    for n, spec in enumerate(LANDMARKS, 1):
        try:
            with open(os.path.join(ROOT, "data", "osm", "nominatim", f"{n}.json")) as fh:
                answers = json.load(fh)
        except (OSError, ValueError):
            answers = []
        # The first answer of the right kind (the same name is often on a bus stop too).
        best = next((a for a in answers if a.get("type") in spec["kinds"]), None)
        if best is None:
            missing.append(spec["label"])
            continue
        at = model({"lat": float(best["lat"]), "lon": float(best["lon"])})
        outline = grounds = None
        levels = None
        geo = best.get("geojson", {})
        if geo.get("type") == "Polygon":
            outline = closed([model({"lat": la, "lon": lo}) for lo, la in geo["coordinates"][0]])
        else:
            building = smallest_containing(*at, ways, lambda t: "building" in t)
            if building:
                outline = building["pts"]
                levels = sc._number(building["tags"].get("building:levels")) and float(building["tags"]["building:levels"])
        yard = smallest_containing(*at, ways, lambda t: t.get("amenity") in spec["kinds"])
        # Its grounds, unless the mapped plot runs well onto the new complex.
        if yard and overlap_m2(yard["pts"], plot) < 150 and (outline is None or abs(sc._area(yard["pts"])) > 1.5 * abs(sc._area(outline))):
            grounds = yard["pts"]
        if outline:
            at = sc._centroid(outline)
        found.append({
            "label": spec["label"], "label_az": spec["label_az"], "kind": spec["kind"], "name": best.get("name", ""),
            "at": [round(at[0], 2), round(at[1], 2)],
            "outline": [list(p) for p in outline] if outline else None,
            "grounds": [list(p) for p in grounds] if grounds else None,
            "height": round(levels * sc.LEVEL_HEIGHT + 0.6, 1) if levels else None,
            "source": f"osm {best['osm_type']} {best['osm_id']}",
        })
    # The municipal greenery map names this wooded parcel Gülüstan.
    # OSM uses Dağüstu Park. Mark the near grove. The position does not indicate a gate.
    by_id = {e["id"]: e for e in elements if e["type"] == "way"}
    if 154661609 in by_id and 353909119 in by_id:
        park = by_id[154661609]
        grounds = closed([model(p) for p in park["geometry"]])
        track = [model(p) for p in by_id[353909119]["geometry"]]
        with open(os.path.join(ROOT, "data", "osm", "park-service.json")) as fh:
            road = json.load(fh)["elements"][0]
        found.append({
            "label": "Gülüstan Park", "label_az": "Gülüstan parkı", "kind": "park",
            "name": park["tags"]["name"], "alias": "Dağüstü Park",
            "at": [-184, 18], "outline": None, "grounds": grounds, "height": None,
            "paths": [{"width": 2.5, "points": track},
                      {"width": 4.5, "points": [model(p) for p in road["geometry"]]}],
            "source": "osm way 154661609",
        })
    return found, missing


def street_labels(model, elements, centre, plot):
    """One label per named street (two on long ones), at the stretch nearest
    the building, with the street's direction there."""
    cx, cy = centre
    by_name, spellings = {}, {}
    for el in elements:
        t = el.get("tags", {})
        if "highway" not in t or not t.get("name") or t["highway"] in sc.PATHS or "geometry" not in el:
            continue
        # One street under its spellings ("Gənclik küç.", "Gənclik küçəsi").
        key = t["name"].lower().replace("küçəsi", "").replace("küç.", "").replace("küç", "").strip()
        by_name.setdefault(key, []).append([model(p) for p in el["geometry"]])
        spellings.setdefault(key, []).append(t["name"])
    out = []
    for key, lines in by_name.items():
        name = max(set(spellings[key]), key=lambda n: (spellings[key].count(n), len(n)))
        pieces = []                       # (distance from the building, x, y, angle, length)
        for pts in lines:
            for (ax, ay), (bx, by) in zip(pts, pts[1:]):
                length = math.hypot(bx - ax, by - ay)
                mx, my = (ax + bx) / 2, (ay + by) / 2
                dist = math.hypot(mx - cx, my - cy)
                if length > 5 and dist < STREET_REACH and not on_plot(mx, my, plot, 10):
                    pieces.append((dist, mx, my, math.degrees(math.atan2(by - ay, bx - ax)), length))
        if not pieces:
            continue
        pieces.sort()
        # Not right against the building: the first stretch at least 22 m out.
        first = next((p for p in pieces if p[0] > 22), pieces[0])
        labels = [first]
        far = [p for p in pieces if math.hypot(p[1] - first[1], p[2] - first[2]) > 140]
        if sum(p[4] for p in pieces) > 220 and far:
            labels.append(far[0])
        out.append({"name": name, "labels": [[round(x, 1), round(y, 1), round(a % 180, 1)] for _, x, y, a, _ in labels]})
    return out


def main():
    model, elements, centre, plot = projection()
    found, missing = find_landmarks(model, elements, plot)
    streets = street_labels(model, elements, centre, plot)
    with open(OUT, "w") as fh:
        json.dump({
            "version": 1,
            "source": "OpenStreetMap contributors (ODbL), via Nominatim and Overpass",
            "fields": {"landmarks": "label, kind, at [x, y], outline (the building) and grounds (its plot) as "
                                    "[[x, y], ...] or null, height in metres or null",
                       "streets": "name, labels [[x, y, angle of the street in degrees from +x], ...]"},
            "landmarks": found, "streets": streets,
        }, fh, indent=1, ensure_ascii=False)
    print("LANDMARKS", [(f["label"], f["name"], f["at"], f["source"]) for f in found])
    print("MISSING", missing)
    print("STREETS", [(s["name"], len(s["labels"])) for s in streets])


if __name__ == "__main__":
    main()
