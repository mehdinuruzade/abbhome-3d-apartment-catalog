"""Pack the rendered levels for the website: light WebP images and one data
file, in web/levels/.

    Blender --background --factory-startup --python blender/package_levels.py

Reads renders/levels (location, masterplan) and renders/plans (floor, units);
writes web/levels/*.webp and web/levels/levels.json. Polygon coordinates are
scaled with their images.
"""

import json
import os

import bpy

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
OUT = os.path.join(ROOT, "web", "levels")
os.makedirs(OUT, exist_ok=True)


def webp(src, name, max_width, quality=82):
    """Save `src` as web/levels/<name>.webp no wider than max_width; returns (file, width, height, scale)."""
    img = bpy.data.images.load(os.path.join(ROOT, src))
    w, h = img.size
    k = min(1.0, max_width / w)
    if k < 1.0:
        img.scale(round(w * k), round(h * k))
    scene = bpy.context.scene
    scene.render.image_settings.file_format = "WEBP"
    scene.render.image_settings.color_mode = "RGBA" if img.depth == 32 else "RGB"
    scene.render.image_settings.quality = quality
    scene.view_settings.view_transform = "Standard"          # the pixels as rendered, no second tone curve
    path = os.path.join(OUT, f"{name}.webp")
    img.save_render(path, scene=scene)
    size = (img.size[0], img.size[1])
    bpy.data.images.remove(img)
    return f"{name}.webp", size[0], size[1], k


def scaled(points, k):
    return [[round(x * k, 1), round(y * k, 1)] for x, y in points]


def load(path):
    with open(os.path.join(ROOT, path)) as f:
        return json.load(f)


data = {"note": "Polygons and points are pixels of their image: x right, y down."}

loc = load("renders/levels/location.json")
file, w, h, k = webp("renders/levels/location.png", "location", 1800)
data["location"] = {
    "image": file, "width": w, "height": h,
    "project": scaled(loc["project"]["outline"], k),
    "landmarks": [{**l, "at": scaled([l["at"]], k)[0]} for l in loc["landmarks"]],
}

mp = load("renders/levels/masterplan.json")
file, w, h, k = webp("renders/levels/masterplan.png", "masterplan", 2200)
data["masterplan"] = {
    "image": file, "width": w, "height": h,
    "towers": [{"id": t["id"], "outline": scaled(t["outline"], k), "label": scaled([t["label"]], k)[0],
                "floors": [{"floor": f["floor"], "outline": scaled(f["outline"], k)} for f in t["floors"]]}
               for t in mp["towers"]],
}

plans = load("renders/plans/polygons.json")
file, w, h, k = webp("renders/plans/floor.png", "floor", 2000)
data["floor"] = {
    "image": file, "width": w, "height": h,
    "note": "One plan serves every tower and floor; a tower with turn=true shows it rotated half a turn.",
    "apartments": [{"type": a["type"], "points": scaled(a["points"], k), "label": scaled([a["label_at"]], k)[0]}
                   for a in plans["floor"]["apartments"].values()],
}
data["units"] = {}
for kind, u in plans["units"].items():
    file, w, h, k = webp(f"renders/plans/{u['image']}", f"unit-{kind}", 1400, 86)
    data["units"][kind] = {
        "image": file, "width": w, "height": h,
        "rooms": [{"name": r["name"], "name_en": r["name_en"], "kind": r["kind"], "area_m2": r["area_m2"],
                   "points": scaled(r["points"], k), "label": scaled([r["label_at"]], k)[0]} for r in u["rooms"]],
    }

with open(os.path.join(OUT, "levels.json"), "w") as f:
    json.dump(data, f, ensure_ascii=False)
print("PACKAGED", OUT)
