"""Exports the web assets to web/:

    building.glb   the visual model with the site, one mesh per material,
                   Draco-compressed, with baked ambient occlusion; tower A
                   only, which the viewer places three times (A, B, C)
    ao.jpg         the baked ambient-occlusion atlas (also embedded in building.glb)
    cells.glb      one box per cell, named by its cell ID, cell data in the glTF extras
    cells.json     the same cell data as plain JSON (floor maps, back office, API seed)
    apartments.json  the default layout of floors 2-14 from data/typical_floor_plan.json
    site.json      trees and parked cars, which the viewer draws as instances

Run headless (after build_building.py):
    Blender --background blender/building.blend --python blender/export_web.py
    (append `-- nobake` to reuse the last web/ao.jpg instead of baking again)
    (append `-- apartments-only` to regenerate just apartments.json from the saved cell grid)

Ambient occlusion is baked, sunlight is not: the browser lights the model with a
live sun, so the contact shadows stay right at any time of day.

Both .glb files share one coordinate frame. glTF is Y-up, so a point at building
coordinates (x east, y north, z up) lands at three.js (x, z, -y). cells.json keeps
plain building coordinates in metres, which is what a 2D floor map wants.
"""

import json
import os
import sys
import bpy
import numpy as np

HERE = os.path.dirname(bpy.data.filepath)
OUT = os.path.join(os.path.dirname(HERE), "web")
PLAN_FILE = os.path.join(os.path.dirname(HERE), "data", "typical_floor_plan.json")

# Materials that get baked occlusion. Thin parts (frames, slats, balusters),
# vegetation and the far-away ground are left out: they would take atlas space
# for no visible gain.
AO_MATERIALS = {"stone", "glass", "wood", "wood_dark", "metal", "fascia", "paving", "curb", "fence"}
AO_SIZE = 2048        # soft occlusion survives low resolution; 4096 cost ~5 MB
AO_PAD = 2            # texels around every face so filtering never reads a neighbour
AO_QUALITY = 82       # JPEG quality of the atlas
AO_DISTANCE = 3.0     # metres an occlusion ray looks for geometry
AO_SAMPLES = 256      # fewer leaves visible grain on flat stone


# The website draws trees, cars and lamps itself, as instances (see site.json).
NOT_EXPORTED = ("Site_trees", "Site_cars", "Site_lamps")

# Surfaces that get texture coordinates in metres, for the viewer's tiling textures.
FLAT_UV = {"ground", "asphalt", "paving", "footpath", "grass", "curb", "context_roof"}
WINDOW_BAY, WINDOW_FLOOR = 3.3, 3.0      # one tile of the viewer's window texture, metres
# Wall colours of the neighbouring buildings (sRGB), one per building.
WALL_COLOURS = [(234, 228, 216), (222, 210, 188), (214, 214, 210), (236, 222, 192),
                (226, 206, 192), (206, 201, 192), (228, 224, 206)]


# Collections whose meshes are merged separately, and the prefix their merged
# objects carry: the viewer cuts a tower open on its own by these names.
GROUPS = {"Building": "A_", "Podium": "P_", "Site": ""}
# Towers B and C are tower A moved along the street, and moved and turned half
# round: the viewer places A's meshes three times from cells.json's `towers`,
# so only A is exported (smaller file, and A alone gets the whole AO atlas).
INSTANCED = ("Building_B", "Building_C")


def merged_by_material(collections):
    """One temporary object per collection group and material holding every mesh
    of the group that uses it ("B_glass"; site materials keep their own name),
    plus for each temporary object the name of the source object of each face."""
    groups = {}
    for coll in collections:
        for obj in coll.all_objects:
            if obj.type == "MESH" and obj.data.materials and not obj.name.startswith(NOT_EXPORTED):
                groups.setdefault(GROUPS[coll.name] + obj.data.materials[0].name, []).append(obj)
    temps, sources = [], {}
    for name, objs in sorted(groups.items()):
        mat_name = objs[0].data.materials[0].name
        verts, faces, owner = [], [], []
        for obj in objs:
            offset = len(verts)
            verts += [tuple(obj.matrix_world @ v.co) for v in obj.data.vertices]
            faces += [tuple(offset + i for i in p.vertices) for p in obj.data.polygons]
            owner += [obj.name] * len(obj.data.polygons)
        mesh = bpy.data.meshes.new(f"web_{name}")
        mesh.from_pydata(verts, [], faces)
        mesh.materials.append(bpy.data.materials[mat_name])
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        temps.append(obj)
        sources[obj.name] = owner
    return temps, sources


def add_surface_uvs(temps, sources):
    """UV map "uv" (the first, so TEXCOORD_0) for the viewer's textures: metres in
    plan for ground-like surfaces; on the neighbours' walls one unit per window bay
    across and per floor up, with a whole number of bays per wall, and a wall
    colour per building."""
    for obj in temps:
        mat = obj.data.materials[0].name
        if mat not in FLAT_UV and mat != "context":
            continue
        me = obj.data
        layer = me.uv_layers.new(name="uv")
        co = [v.co for v in me.vertices]
        uv = [0.0] * (2 * len(me.loops))
        colour = None
        if mat == "context":
            colour = me.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
        for poly, owner in zip(me.polygons, sources[obj.name]):
            loops = list(poly.loop_indices)
            pts = [co[me.loops[i].vertex_index] for i in loops]
            n = poly.normal
            if mat == "context" and abs(n.z) < 0.5:
                tx, ty = -n.y, n.x                       # along the wall
                along = [p.x * tx + p.y * ty for p in pts]
                s0, length = min(along), max(along) - min(along)
                bays = max(1, round(length / WINDOW_BAY))
                shift = int(owner[-3:]) % 8 if owner[-3:].isdigit() else 0   # vary the pattern per building
                for i, s, p in zip(loops, along, pts):
                    uv[2 * i], uv[2 * i + 1] = shift + (s - s0) / (length or 1) * bays, p.z / WINDOW_FLOOR
            else:
                for i, p in zip(loops, pts):
                    uv[2 * i], uv[2 * i + 1] = p.x, p.y
            if colour is not None:
                idx = int(owner[-3:]) if owner[-3:].isdigit() else 0
                r, g, b = WALL_COLOURS[(idx * 5 + 3) % len(WALL_COLOURS)]
                for i in loops:
                    colour.data[i].color_srgb = (r / 255, g / 255, b / 255, 1.0)
        layer.data.foreach_set("uv", uv)
        if colour is not None:
            me.color_attributes.active_color = colour

# ------------------------------------------------------------------ AO atlas --


def face_extents(objs):
    """Every face of `objs` flattened into its own plane: (obj, loop indices,
    u, v) in metres from the face's lower-left corner."""
    out = []
    for obj in objs:
        me = obj.data
        co = np.empty(len(me.vertices) * 3)
        me.vertices.foreach_get("co", co)
        co = co.reshape(-1, 3)
        n = len(me.polygons)
        normals, start, total = np.empty(n * 3), np.empty(n, np.int64), np.empty(n, np.int64)
        me.polygons.foreach_get("normal", normals)
        me.polygons.foreach_get("loop_start", start)
        me.polygons.foreach_get("loop_total", total)
        loop_vert = np.empty(len(me.loops), np.int64)
        me.loops.foreach_get("vertex_index", loop_vert)
        for nrm, s, t in zip(normals.reshape(-1, 3), start, total):
            pts = co[loop_vert[s:s + t]]
            if nrm[2] < -0.9 and pts[:, 2].max() < 0.1:
                continue                     # faces down onto the ground: never seen
            u_axis = np.cross((0.0, 0.0, 1.0), nrm) if abs(nrm[2]) < 0.9 else np.array((1.0, 0.0, 0.0))
            u_axis /= np.linalg.norm(u_axis)
            v_axis = np.cross(nrm, u_axis)
            u, v = pts @ u_axis, pts @ v_axis
            out.append((obj, np.arange(s, s + t), u - u.min(), v - v.min()))
    return out


def shelf_pack(widths, heights, size):
    """Positions for rectangles packed in rows, tallest first; None if they don't fit."""
    pos = np.zeros((len(widths), 2), np.int64)
    x = y = row = 0
    for i in np.argsort(-heights, kind="stable"):
        if widths[i] > size:
            return None
        if x + widths[i] > size:
            x, y, row = 0, y + row, 0
        pos[i] = (x, y)
        x += widths[i]
        row = max(row, heights[i])
    return pos if y + row <= size else None


def pack_ao_uvs(objs):
    """Gives each face its own rectangle in one square atlas (UV map "ao"), at the
    highest texel density that still fits. Returns texels per metre."""
    faces = face_extents(objs)
    extent = np.array([(u.max(), v.max()) for _, _, u, v in faces])

    def layout(density):
        w = np.maximum(2, np.ceil(extent[:, 0] * density)).astype(np.int64) + 2 * AO_PAD
        h = np.maximum(2, np.ceil(extent[:, 1] * density)).astype(np.int64) + 2 * AO_PAD
        return shelf_pack(w, h, AO_SIZE)

    lo, hi = 1.0, 200.0
    for _ in range(18):
        mid = (lo + hi) / 2
        lo, hi = (mid, hi) if layout(mid) is not None else (lo, mid)
    density, pos = lo, layout(lo)

    uvs = {obj.name: np.zeros(len(obj.data.loops) * 2) for obj in objs}
    for (obj, loops, u, v), (px, py) in zip(faces, pos):
        arr = uvs[obj.name]
        arr[loops * 2] = (px + AO_PAD + u * density) / AO_SIZE
        arr[loops * 2 + 1] = (py + AO_PAD + v * density) / AO_SIZE
    for obj in objs:
        layer = obj.data.uv_layers.new(name="ao")
        layer.data.foreach_set("uv", uvs[obj.name])
    return density, len(faces)


def use_gpu(scene):
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        prefs.compute_device_type = "METAL"
        prefs.get_devices()
        for device in prefs.devices:
            device.use = True
        scene.cycles.device = "GPU"
    except Exception as err:          # no GPU backend: bake on the CPU
        print("AO bake on CPU:", err)


def bake_ao(objs, path):
    image = bpy.data.images.new("ao_atlas", AO_SIZE, AO_SIZE, alpha=False)
    image.colorspace_settings.name = "Non-Color"
    for obj in objs:
        nodes = obj.data.materials[0].node_tree.nodes
        node = nodes.get("AO") or nodes.new("ShaderNodeTexImage")
        node.name, node.image = "AO", image
        nodes.active = node

    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    use_gpu(scene)
    scene.cycles.samples = AO_SAMPLES
    scene.world.light_settings.distance = AO_DISTANCE
    for obj in bpy.context.view_layer.objects:
        obj.select_set(False)
    for obj in objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.bake(type="AO", uv_layer="ao", margin=AO_PAD, use_clear=True)

    image.filepath_raw = path
    image.file_format = "JPEG"
    image.save(quality=AO_QUALITY)
    # Reload from disk so the glTF exporter embeds the saved JPEG as is.
    bpy.data.images.remove(image)
    image = bpy.data.images.load(path)
    image.colorspace_settings.name = "Non-Color"
    return image


def gltf_output_group():
    """The node group the glTF exporter reads extra outputs (here occlusion) from."""
    group = bpy.data.node_groups.get("glTF Material Output")
    if group is None:
        group = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
        group.interface.new_socket(name="Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    return group


def hook_occlusion(mat, image):
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    tex = nodes.get("AO") or nodes.new("ShaderNodeTexImage")
    tex.name, tex.image = "AO", image
    uv = nodes.new("ShaderNodeUVMap")
    uv.uv_map = "ao"
    split = nodes.new("ShaderNodeSeparateColor")
    out = nodes.new("ShaderNodeGroup")
    out.node_tree = gltf_output_group()
    links.new(uv.outputs["UV"], tex.inputs["Vector"])
    links.new(tex.outputs["Color"], split.inputs["Color"])
    links.new(split.outputs["Red"], out.inputs["Occlusion"])

# ------------------------------------------------------------------- export --


def export(path, objects, **options):
    for obj in bpy.context.view_layer.objects:
        obj.select_set(False)
    for obj in objects:
        obj.select_set(True)
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", use_selection=True,
                              export_yup=True, export_cameras=False, export_lights=False,
                              export_apply=False, **options)


def cell_data(obj):
    """`rect` is the cell's footprint on the floor plan; `box` is the actual pick
    volume (it stands slightly outside the facade), so a viewer can build the
    boxes from this file alone."""
    co = [obj.matrix_world @ v.co for v in obj.data.vertices]
    lo = [round(min(p[i] for p in co), 3) for i in range(3)]
    hi = [round(max(p[i] for p in co), 3) for i in range(3)]
    return {
        "id": obj["cell_id"], "tower": obj["tower"], "floor": obj["floor"], "label": obj["label"], "kind": obj["kind"],
        "faces": [f for f in obj["faces"].split(",") if f],
        "rect": [round(v, 3) for v in obj["rect"]], "z": [round(v, 3) for v in obj["z"]],
        "box": lo + hi, "area_m2": obj["area_m2"],
    }


ROOM_KINDS = {"Living room": "living", "Living + kitchen": "living", "Bedroom": "bedroom", "Kitchen": "kitchen",
              "Bathroom": "bathroom", "Hallway": "hall", "Balcony": "balcony"}


def towers():
    return json.loads(bpy.context.scene["towers"])


def place(tower, rect):
    """A rectangle of tower A's plan (metres) where tower `tower` stands."""
    x0, y0, x1, y1 = rect
    dx, dy = tower["offset"]
    if tower["turn"]:
        return [round(dx - x1, 3), round(dy - y1, 3), round(dx - x0, 3), round(dy - y0, 3)]
    return [round(x0 + dx, 3), round(y0 + dy, 3), round(x1 + dx, 3), round(y1 + dy, 3)]


TURNED = {"S": "N", "N": "S", "E": "W", "W": "E"}


def grid_lines(cells):
    """The cell grid lines in metres, east-west and north-south, from any one floor's cells."""
    rects = [o["rect"] for o in cells if o["floor"] == 1 and o["tower"] == "A"]
    xs = sorted({round(r[0], 3) for r in rects} | {round(r[2], 3) for r in rects})
    ys = sorted({round(r[1], 3) for r in rects} | {round(r[3], 3) for r in rects})
    return xs, ys


def grid_rect(rect, xs, ys):
    """A plan rectangle in cell-grid units -> building metres. Past the last line
    the last row's (or column's) scale carries on."""
    def metres(g, lines):
        i = min(int(g), len(lines) - 2)
        return round(lines[i] + (g - i) * (lines[i + 1] - lines[i]), 3)
    x0, y0, x1, y1 = rect
    return [metres(x0, xs), metres(y0, ys), metres(x1, xs), metres(y1, ys)]


def plan_rooms(plan, apt, xs, ys):
    """The apartment's rooms with their rectangles converted from cell-grid units
    to building metres. Mirrored types flip their source's rooms east-west."""
    source = apt
    if "mirror_of" in apt:
        source = next(a for a in plan["apartments"] if a["type"] == apt["mirror_of"])
    rooms = []
    layout = source["rooms"]
    if "demo_rooms" in source:
        layout = [[az, en, None, rects] for az, en, rects in source["demo_rooms"]]
        layout.extend(r for r in source["rooms"] if r[1] == "Balcony")
    for az, en, area, rects in layout:
        if source is not apt:
            rects = [[9 - x1, y0, 9 - x0, y1] for x0, y0, x1, y1 in rects]
        rooms.append({
            "name": az, "name_en": en, "kind": ROOM_KINDS[en], "area_m2": area,
            **({"kitchenette": True} if en == "Living + kitchen" else {}),
            "rects": [grid_rect(r, xs, ys) for r in rects],
        })
    # Room estimates for the proposed layout, keeping the listed total and
    # balcony. Allocate in hundredths so the displayed areas add up exactly.
    proposed = [r for r in rooms if r["area_m2"] is None]
    if proposed:
        net = apt["area_m2"] - sum(r["area_m2"] or 0 for r in rooms)
        sizes = [sum((c - a) * (d - b) for a, b, c, d in r["rects"]) for r in proposed]
        total = sum(sizes)
        remaining = round(net * 100)
        for i, room in enumerate(proposed):
            share = remaining if i == len(proposed) - 1 else round(net * 100 * sizes[i] / total)
            room["area_m2"] = share / 100
            remaining -= share
    return rooms


def core_plan(xs, ys):
    """Lifts, stairs and service rooms in each tower's core on the floors the
    plan covers, in metres."""
    with open(PLAN_FILE) as fh:
        plan = json.load(fh)
    per_tower = {}
    for tower in towers():
        features = []
        for kind, label, rect, *side in plan["core_plan"]["features"]:
            facing = side and (TURNED[side[0]] if tower["turn"] else side[0])
            features.append({"kind": kind, "label": label, "rect": place(tower, grid_rect(rect, xs, ys)),
                             **({"side": facing} if side else {})})
        per_tower[tower["id"]] = features
    return {"floors": plan["floors"], "towers": per_tower}


def write_apartments(path, cells):
    """Seed data for the back office: the plan's apartments on every floor the
    plan file lists, in each tower (the floor plans are the same). IDs use the
    tower and the plan's type codes (B-F07-2A). Numbers are placeholders (tower,
    then floor x 100 + place around the floor, starting at the tower's own
    front-left corner: B-701) until the developer's own numbering is known;
    status and price are left for sales. Room rectangles are in building metres,
    where each tower stands."""
    with open(PLAN_FILE) as fh:
        plan = json.load(fh)
    xs, ys = grid_lines(cells)
    apartments = []
    for tower in towers():
        t = tower["id"]
        for floor in plan["floors"]:
            for apt in sorted(plan["apartments"], key=lambda a: a["order"]):
                rooms = plan_rooms(plan, apt, xs, ys)
                for room in rooms:
                    room["rects"] = [place(tower, r) for r in room["rects"]]
                apartments.append({
                    "id": f"{t}-F{floor:02d}-{apt['type']}", "number": f"{t}-{floor}{apt['order']:02d}",
                    "tower": t, "type": apt["type"], "floor": floor,
                    "cells": [f"{t}-F{floor:02d}-{c}" for c in apt["cells"]],
                    "room_count": apt["room_count"], "bedrooms": sum(r["kind"] == "bedroom" for r in rooms),
                    "area_m2": apt["area_m2"], "area_secondary_m2": apt["area_secondary_m2"],
                    "position": apt["position"], "rooms": rooms,
                    "status": "available", "price": None,
                })
    with open(path, "w") as fh:
        json.dump({"version": 1, "source": plan["source"], "areas": plan["areas"],
                   **({"layout_note": plan["demo_rooms_note"]} if "demo_rooms_note" in plan else {}),
                   "apartments": apartments},
                  fh, indent=1, ensure_ascii=False)
    return len(apartments)


def main():
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    os.makedirs(OUT, exist_ok=True)
    if "apartments-only" in args:
        with open(os.path.join(OUT, "cells.json")) as fh:
            cells = json.load(fh)["cells"]
        write_apartments(os.path.join(OUT, "apartments.json"), cells)
        return
    data = bpy.data.collections
    layers = bpy.context.view_layer.layer_collection.children

    temps, sources = merged_by_material([data[name] for name in GROUPS])
    for name in (*GROUPS, *INSTANCED, "Cells"):
        layers[name].exclude = True          # only the merged copies remain in the scene
    add_surface_uvs(temps, sources)          # before the AO map, so "uv" is TEXCOORD_0

    baked = [o for o in temps if o.data.materials[0].name in AO_MATERIALS]
    density, n_faces = pack_ao_uvs(baked)
    ao_path = os.path.join(OUT, "ao.jpg")
    if "nobake" in args and os.path.exists(ao_path):
        image = bpy.data.images.load(ao_path)
        image.colorspace_settings.name = "Non-Color"
    else:
        image = bake_ao(baked, ao_path)
    for obj in baked:
        hook_occlusion(obj.data.materials[0], image)

    # Positions at 18 bits: at the default 14, Draco rounds heights on the 700 m
    # ground meshes to ~4 cm, which sank the streets into the soil.
    export(os.path.join(OUT, "building.glb"), temps, export_materials="EXPORT",
           export_image_format="JPEG", export_vertex_color="ACTIVE",
           export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6,
           export_draco_position_quantization=18, export_draco_texcoord_quantization=14)
    triangles = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in temps)
    for obj in temps:
        mesh = obj.data
        bpy.data.objects.remove(obj)
        bpy.data.meshes.remove(mesh)

    layers["Cells"].exclude = False
    cells = sorted(data["Cells"].all_objects, key=lambda o: o.name)
    export(os.path.join(OUT, "cells.glb"), cells, export_materials="NONE", export_extras=True,
           export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6)

    floors = sorted({(o["floor"], *o["z"]) for o in cells})
    manifest = {
        "version": 1,
        "units": "m",
        "coordinates": "building: x east, y north, z up; three.js = (x, z, -y)",
        "grid": "label = column + row on the tower's own plan: columns A-I from its front-left corner, rows 1-8 "
                "from its front (A and B face south, so west to east and south to north; C is turned)",
        "towers": "id, rect [x0, y0, x1, y1], turn (true: tower A's plan given a half turn), offset [dx, dy] "
                  "(x -> x + dx, or dx - x when turned)",
        "fields": {"rect": "[x0, y0, x1, y1] floor-plan footprint",
                   "z": "[bottom, top] of the floor", "box": "[x0, y0, z0, x1, y1, z1] pick volume",
                   "faces": "facades the cell touches (S, N, E, W); empty = interior cell",
                   "kind": "unit (sellable space) or core (lifts, stairs, corridor)",
                   "tower": "A, B or C; a cell's label and floor are its own tower's"},
        "building": dict(zip(("width", "depth", "height"), bpy.context.scene["building_size_m"])),
        "towers": towers(),
        "site": {
            "pin": list(bpy.context.scene["site_pin"]),
            "north_bearing": bpy.context.scene["north_bearing"],
            "sun": dict(zip(("bearing", "elevation"), bpy.context.scene["sun"])),
            "plot": [list(r) for r in bpy.context.scene["plot"]],
            "note": "north_bearing: compass bearing of the building's +y axis (its back). "
                    "A true bearing b points along building angle b - north_bearing. "
                    "plot: [x0, y0, x1, y1] rectangles that together make the project's land.",
        },
        "floors": [{"floor": f, "z": [round(z0, 3), round(z1, 3)],
                    "label": "Ground floor" if f == 1 else f"Floor {f}"} for f, z0, z1 in floors],
        "cells": [cell_data(o) for o in cells],
    }
    manifest["fields"]["core_plan"] = ("what the core holds on the floors listed: kind (block = walled enclosure, "
                                       "lift, stairs, shaft, utility, vestibule, landing), label, rect; side = where "
                                       "lift doors open or stair doors are")
    manifest["core_plan"] = core_plan(*grid_lines(manifest["cells"]))
    with open(os.path.join(OUT, "cells.json"), "w") as fh:
        json.dump(manifest, fh, indent=1)
    n_apartments = write_apartments(os.path.join(OUT, "apartments.json"), cells)
    dressing = json.loads(bpy.context.scene["dressing"])
    with open(os.path.join(OUT, "site.json"), "w") as fh:
        json.dump({"version": 1,
                   "fields": {"trees": "[x, y, kind, scale] in building metres",
                              "cars": "[x, y, heading in degrees from +x, paint index]",
                              "lamps": "[x, y, heading of the arm in degrees from +x]",
                              "roads": "[width, [[x, y], ...]] street centre lines",
                              "blocks": "[height, levels, [[x, y], ...]] neighbouring buildings, outlines counter-clockwise"},
                   **dressing}, fh, separators=(",", ":"))

    sizes = {n: round(os.path.getsize(os.path.join(OUT, n)) / 1e6, 2)
             for n in ("building.glb", "ao.jpg", "cells.glb", "cells.json", "apartments.json", "site.json")}
    print("EXPORT", {"materials": len(temps), "triangles": triangles, "ao_faces": n_faces,
                     "ao_texels_per_m": round(density, 1), "cells": len(cells),
                     "apartments": n_apartments, "MB": sizes})


main()
