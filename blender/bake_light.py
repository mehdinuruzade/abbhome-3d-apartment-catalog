"""Bakes the fixed daylight of the catalog's 3D scene into textures, so the
browser needs no shadow map (see viewer/src/viewer/baked.ts):

    web/light/tower_sun.webp   sun visibility (0 shade .. 1 sun) in the towers'
                               occlusion-atlas layout (the "ao" UV map of
                               building.glb): R tower A (and the podium and the
                               site's baked parts), G tower B, B tower C
    web/light/tower_sky.webp   sky visibility in the same layout and channels:
                               soft occlusion by the towers themselves, the
                               other towers and the neighbours (60 m reach)
    web/light/ground.webp      top-down, round the complex: R sun visibility on
                               the ground (tower, neighbour and tree shadows),
                               G sky visibility (contact darkening at the feet
                               of buildings, under trees)
    web/light/sun_height.png   top-down along the sun: for each ground point,
                               the height (0..HEIGHT_RANGE m) where the sun ray
                               that lands there first meets something. A point
                               below it is in shade: a shadow map baked once,
                               used for everything not baked above (trees,
                               cars, the neighbours' walls, roof plant)
    web/light/light.json       the sun direction and the maps' extents

The scene is rebuilt from the exported files, so the bake always matches what
the browser draws: building.glb (tower A, placed again as B and C as the viewer
does, the podium, the site and the neighbours), trees.glb placed from site.json
exactly as Trees.tsx places them. The sun stands where cells.json's site.sun
puts it; it is a little wide (SUN_ANGLE) for soft shadows, as in the house
render style (docs/RENDER_STYLE.md).

    Blender --background --factory-startup --python blender/bake_light.py [-- atlas ground height] [glb=path]

Takes about two minutes on a laptop GPU. Re-run after the model or site.json changes.
"""
import json
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
WEB = os.path.join(ROOT, "web")
OUT = os.path.join(WEB, "light")

ATLAS = 2048                 # the occlusion atlas of building.glb (export_web.py AO_SIZE)
ATLAS_PAD = 2
SUN_ANGLE = 3.5              # degrees: soft-edged shadows
SKY_REACH = 60.0             # metres an occlusion ray looks for geometry (towers, neighbours)
GROUND_REACH = 9.0           # on the ground: contact darkening, not whole streets
GROUND = {"centre": (48.0, 35.0), "half": 256.0, "size": 2048}      # building metres
HEIGHT = {"centre": (48.0, 35.0), "half": 320.0, "size": 2048}
HEIGHT_RANGE = 64.0          # metres stored in the 8 bits of sun_height.png
QUALITY = 72

# Trees as Trees.tsx places them.
TREE_CENTRE = (17.3, 13.5)
TREE_NEAR = 105
TREE_SHAPE = {"round": (8.6, 1.0), "poplar": (11.5, 0.5), "pine": (9.5, 1.0)}

GROUND_MATS = {"ground", "asphalt", "grass", "footpath", "paving", "curb", "paint", "rubber"}
SEE_THROUGH = {"glass_rail"}


def args():
    a = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    opts = dict(x.split("=", 1) for x in a if "=" in x)
    parts = [x for x in a if "=" not in x] or ["atlas", "ground", "height"]
    return parts, opts


def use_gpu(scene):
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        prefs.compute_device_type = "METAL"
        prefs.get_devices()
        for device in prefs.devices:
            device.use = True
        scene.cycles.device = "GPU"
    except Exception as err:
        print("bake on CPU:", err)


def sun_direction(site):
    """Unit vector towards the sun in building coordinates (x east, y north, z up)."""
    a = math.radians(site["sun"]["bearing"] - site["north_bearing"])
    e = math.radians(site["sun"]["elevation"])
    return np.array([math.sin(a) * math.cos(e), math.cos(a) * math.cos(e), math.sin(e)])


def js_hash(x, y):
    s = math.sin(x * 12.9898 + y * 78.233) * 43758.5453
    return s - math.floor(s)


# ------------------------------------------------------------------ scene --

def plain(name, colour=(0.7, 0.7, 0.7)):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*colour, 1)
    return m


def leaf_material(path):
    """Leaf cards: the atlas's alpha cuts the leaves out (as the viewer's alphaTest)."""
    m = bpy.data.materials.new("bake_leaves")
    m.use_nodes = True
    nt = m.node_tree
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(path)
    cut = nt.nodes.new("ShaderNodeMath")
    cut.operation = "GREATER_THAN"
    cut.inputs[1].default_value = 0.4
    mix = nt.nodes.new("ShaderNodeMixShader")
    clear = nt.nodes.new("ShaderNodeBsdfTransparent")
    out = nt.nodes["Material Output"]
    nt.links.new(tex.outputs["Alpha"], cut.inputs[0])
    nt.links.new(cut.outputs[0], mix.inputs[0])
    nt.links.new(clear.outputs[0], mix.inputs[1])
    nt.links.new(nt.nodes["Principled BSDF"].outputs[0], mix.inputs[2])
    nt.links.new(mix.outputs[0], out.inputs["Surface"])
    return m


def build_scene(glb):
    """building.glb with towers B and C placed, and the trees. Returns
    {tower id: [atlas objects]}, ground objects, all objects."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=glb)
    cells = json.load(open(os.path.join(WEB, "cells.json")))
    site = json.load(open(os.path.join(WEB, "site.json")))
    grey = plain("bake_grey")
    atlas = {"A": [], "B": [], "C": []}
    ground = []
    for obj in list(bpy.data.objects):
        if obj.type != "MESH":
            continue
        mat = obj.data.materials[0].name if obj.data.materials else ""
        mat = mat.split(".")[0]
        has_ao = any(n.type == "TEX_IMAGE" for m in obj.data.materials if m and m.node_tree for n in m.node_tree.nodes)
        obj["mat"] = mat
        if has_ao:
            # The occlusion atlas's UV map: the last one (paving and curb also carry metres in "UVMap").
            ao = obj.data.uv_layers[-1]
            ao.active = True
            ao.active_render = True
            obj["atlas"] = True
        obj.data.materials.clear()
        obj.data.materials.append(grey)
        if mat in SEE_THROUGH:
            obj.visible_shadow = False
        if mat in GROUND_MATS:
            ground.append(obj)
        if has_ao:
            atlas["A"].append(obj)
    # Towers B and C: tower A's meshes moved (and C turned half round), as placeTowers in the viewer.
    tower_a = [o for o in bpy.data.objects if o.name.startswith("A_")]
    for t in cells["towers"]:
        if t["id"] == "A":
            continue
        for src in tower_a:
            o = src.copy()
            o.data = src.data.copy()
            o.name = t["id"] + src.name[1:]
            o.parent = None
            o.matrix_world = (Matrix.Translation((t["offset"][0], t["offset"][1], 0))
                              @ Matrix.Rotation(math.pi if t["turn"] else 0.0, 4, "Z") @ src.matrix_world)
            bpy.context.scene.collection.objects.link(o)
            if src.get("atlas"):
                atlas[t["id"]].append(o)
    trees = place_trees(site["trees"])
    return cells, site, atlas, ground, trees


def place_trees(trees):
    bpy.ops.import_scene.gltf(filepath=os.path.join(WEB, "trees.glb"))
    protos = {o.name: o for o in bpy.data.objects if o.name.split("_")[0] in ("broad", "pine") and o.type == "MESH"}
    leaves = leaf_material(os.path.join(WEB, "trees_leaves.webp"))
    wood = plain("bake_wood", (0.3, 0.25, 0.2))
    for name, o in protos.items():
        o.data.materials.clear()
        o.data.materials.append(leaves if "leaves" in name else wood)
        o.hide_render = True
    placed = []
    for x, y, kind, s in trees:
        height, width = TREE_SHAPE.get(kind, TREE_SHAPE["round"])
        h0, h1 = js_hash(x, y), js_hash(y + 3.1, x - 7.7)
        species = ("broad_a" if h0 < 0.55 else "broad_b") if kind == "round" else "broad_b" if kind == "poplar" else "pine"
        lod = "" if math.hypot(x - TREE_CENTRE[0], y - TREE_CENTRE[1]) <= TREE_NEAR else "_lod1"
        h = height * s * (0.9 + 0.2 * h1)
        w = h * width * (0.92 + 0.16 * h0)
        parts = [f"{species}_leaves{lod}", f"{species}_wood{lod}"] + ([f"{species}_core"] if lod else [])
        for part in parts:
            src = protos.get(part)
            if src is None:
                continue
            o = bpy.data.objects.new(f"tree_{part}", src.data)
            o.location = (x, y, 0)
            o.rotation_euler = (0, 0, h1 * 2 * math.pi)
            o.scale = (w, w, h)
            bpy.context.scene.collection.objects.link(o)
            placed.append(o)
    print("trees", len(trees), "objects", len(placed))
    return placed


def add_sun(sun):
    data = bpy.data.lights.new("sun", "SUN")
    data.energy = 1.0
    data.angle = math.radians(SUN_ANGLE)
    obj = bpy.data.objects.new("sun", data)
    bpy.context.scene.collection.objects.link(obj)
    # A sun lamp shines down its -Z axis: point -Z away from `sun`.
    z = -sun / np.linalg.norm(sun)
    obj.rotation_euler = vec_to_euler(-z)
    return obj


def vec_to_euler(d):
    from mathutils import Vector
    return Vector(tuple(d)).to_track_quat("Z", "Y").to_euler()


def world(scene, strength=1.0):
    w = bpy.data.worlds.new("sky")
    w.use_nodes = True
    w.node_tree.nodes["Background"].inputs["Color"].default_value = (1, 1, 1, 1)
    w.node_tree.nodes["Background"].inputs["Strength"].default_value = strength
    scene.world = w
    return w


# ------------------------------------------------------------------- bake --

def float_image(name, size):
    img = bpy.data.images.new(name, size, size, alpha=False, float_buffer=True)
    img.colorspace_settings.name = "Non-Color"
    return img


def bake_into(objs_by_image, kind, samples, margin):
    """Bakes `kind` for every object into its image (one image per list)."""
    scene = bpy.context.scene
    scene.cycles.samples = samples
    scene.render.bake.margin = margin
    scene.render.bake.margin_type = "EXTEND"
    scene.render.bake.use_clear = True
    for obj in bpy.context.view_layer.objects:
        obj.select_set(False)
    first = None
    for img, objs in objs_by_image:
        m = bpy.data.materials.new(f"bake_{img.name}")
        m.use_nodes = True
        node = m.node_tree.nodes.new("ShaderNodeTexImage")
        node.image = img
        m.node_tree.nodes.active = node
        for o in objs:
            o.data.materials.clear()
            o.data.materials.append(m)
            o.select_set(True)
            first = first or o
    bpy.context.view_layer.objects.active = first
    bpy.ops.object.bake(type=kind)


def pixels(img):
    w, h = img.size
    return np.array(img.pixels[:], np.float32).reshape(h, w, 4)


def save(rgb, path, fmt="WEBP", quality=QUALITY, grey=False):
    """Writes an (h, w, 3) array of 0..1 values as they are (no colour transform), bottom row first."""
    h, w = rgb.shape[:2]
    if os.environ.get("BAKE_RAW"):          # keep the floats, to try other encodings without baking again
        np.save(os.path.join(os.environ["BAKE_RAW"], os.path.basename(path) + ".npy"), rgb.astype(np.float16))
    img = bpy.data.images.new(os.path.basename(path), w, h, alpha=False)
    img.colorspace_settings.name = "Non-Color"
    rgba = np.ones((h, w, 4), np.float32)
    rgba[..., :3] = np.clip(rgb, 0, 1)
    img.pixels = rgba.ravel()
    img.filepath_raw = path
    img.file_format = fmt
    scene = bpy.context.scene
    s = scene.render.image_settings
    s.file_format = fmt
    s.color_mode = "BW" if grey else "RGB"
    s.quality = quality
    if fmt == "PNG":
        s.color_depth = "8"
        s.compression = 100
    # Non-Color: written as stored, whatever the scene's view transform.
    img.save_render(path, scene=scene)
    print("saved", path, round(os.path.getsize(path) / 1024), "kB")


def bake_atlas(atlas, ground):
    """Sun and sky visibility in the occlusion atlas, one image per tower."""
    for o in ground:
        if not o.get("atlas"):
            o.hide_render = True             # the ground does not shut out the sky for walls
    imgs = {t: float_image(f"sun_{t}", ATLAS) for t in atlas}
    bake_into([(imgs[t], atlas[t]) for t in atlas], "SHADOW", 128, ATLAS_PAD)
    sun = {t: pixels(imgs[t])[..., 0] for t in atlas}
    bpy.context.scene.world.light_settings.distance = SKY_REACH
    imgs = {t: float_image(f"sky_{t}", ATLAS) for t in atlas}
    bake_into([(imgs[t], atlas[t]) for t in atlas], "AO", 384, ATLAS_PAD)
    sky = {t: pixels(imgs[t])[..., 0] for t in atlas}
    for o in ground:
        o.hide_render = False
    save(np.stack([sun["A"], sun["B"], sun["C"]], -1), os.path.join(OUT, "tower_sun.webp"))
    save(np.stack([sky["A"], sky["B"], sky["C"]], -1), os.path.join(OUT, "tower_sky.webp"))


def bake_ground(ground):
    """Sun and sky visibility on a plane laid over the ground round the complex."""
    for o in ground:
        o.hide_render = True                  # the plane stands in for them
    cx, cy = GROUND["centre"]
    half = GROUND["half"]
    bpy.ops.mesh.primitive_plane_add(size=2 * half, location=(cx, cy, 0.04))
    plane = bpy.context.object
    img = float_image("ground_sun", GROUND["size"])
    bake_into([(img, [plane])], "SHADOW", 160, 0)
    sun = pixels(img)[..., 0]
    bpy.context.scene.world.light_settings.distance = GROUND_REACH
    img = float_image("ground_sky", GROUND["size"])
    bake_into([(img, [plane])], "AO", 256, 0)
    sky = pixels(img)[..., 0]
    bpy.data.objects.remove(plane)
    for o in ground:
        o.hide_render = False
    save(np.stack([sun, sky, np.zeros_like(sun)], -1), os.path.join(OUT, "ground.webp"))


def bake_height(sun):
    """The height map along the sun: shear the whole scene so sun rays stand
    vertical (x -= z sx/sz, y -= z sy/sz, z kept) and look straight down on it,
    each surface showing its own height."""
    k = sun[:2] / sun[2]
    shear = np.eye(4)
    shear[0, 2], shear[1, 2] = -k[0], -k[1]
    from mathutils import Matrix
    S = Matrix(shear.tolist())
    emit = bpy.data.materials.new("bake_height")
    emit.use_nodes = True
    nt = emit.node_tree
    nt.nodes.remove(nt.nodes["Principled BSDF"])
    geo = nt.nodes.new("ShaderNodeNewGeometry")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    div = nt.nodes.new("ShaderNodeMath")
    div.operation = "DIVIDE"
    div.inputs[1].default_value = HEIGHT_RANGE
    em = nt.nodes.new("ShaderNodeEmission")
    nt.links.new(geo.outputs["Position"], sep.inputs[0])
    nt.links.new(sep.outputs["Z"], div.inputs[0])
    nt.links.new(div.outputs[0], em.inputs["Color"])
    nt.links.new(em.outputs[0], nt.nodes["Material Output"].inputs["Surface"])
    # Leaves keep their cut-out: mix the height with a clear surface by the atlas's alpha.
    leaves = bpy.data.materials.get("bake_leaves")
    if leaves:
        lt = leaves.node_tree
        em2 = lt.nodes.new("ShaderNodeEmission")
        g2, s2, d2 = lt.nodes.new("ShaderNodeNewGeometry"), lt.nodes.new("ShaderNodeSeparateXYZ"), lt.nodes.new("ShaderNodeMath")
        d2.operation = "DIVIDE"
        d2.inputs[1].default_value = HEIGHT_RANGE
        lt.links.new(g2.outputs["Position"], s2.inputs[0])
        lt.links.new(s2.outputs["Z"], d2.inputs[0])
        lt.links.new(d2.outputs[0], em2.inputs["Color"])
        mix = next(n for n in lt.nodes if n.type == "MIX_SHADER")
        lt.links.new(em2.outputs[0], mix.inputs[2])
    for o in bpy.data.objects:
        if o.type != "MESH" or o.hide_render:
            continue
        if o.get("mat") in SEE_THROUGH:
            o.hide_render = True
            continue
        me = o.data.copy()
        me.transform(o.matrix_world)
        me.transform(S)
        # Height back from the sheared x: the shear keeps z, so Position.z is the true height.
        if not me.materials or me.materials[0].name != "bake_leaves":
            me.materials.clear()
            me.materials.append(emit)
        o.data = me
        o.matrix_world = Matrix.Identity(4)
    scene = bpy.context.scene
    for o in list(bpy.data.objects):
        if o.type == "LIGHT":
            bpy.data.objects.remove(o)
    w = scene.world.node_tree.nodes["Background"]
    w.inputs["Strength"].default_value = 0.0
    cam = bpy.data.objects.new("top", bpy.data.cameras.new("top"))
    scene.collection.objects.link(cam)
    cam.data.type = "ORTHO"
    cx, cy = HEIGHT["centre"]
    cam.data.ortho_scale = 2 * HEIGHT["half"]
    cam.data.clip_end = 1000
    cam.location = (cx, cy, 300)
    scene.camera = cam
    scene.render.resolution_x = scene.render.resolution_y = HEIGHT["size"]
    scene.render.resolution_percentage = 100
    scene.cycles.samples = 16
    scene.cycles.use_denoising = False
    scene.cycles.max_bounces = 8
    scene.cycles.transparent_max_bounces = 16
    scene.render.filter_size = 1.0
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0
    scene.view_settings.gamma = 1
    scene.display_settings.display_device = "sRGB"
    path = os.path.join(OUT, "_height.exr")
    scene.render.image_settings.file_format = "OPEN_EXR"
    scene.render.image_settings.color_depth = "32"
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    img = bpy.data.images.load(path)
    h = pixels(img)[..., 0]
    os.remove(path)
    save(np.repeat(h[..., None], 3, -1), os.path.join(OUT, "sun_height.png"), fmt="PNG", grey=True)


def main():
    parts, opts = args()
    os.makedirs(OUT, exist_ok=True)
    glb = opts.get("glb", os.path.join(WEB, "building.glb"))
    cells, site, atlas, ground, trees = build_scene(glb)
    sun = sun_direction(cells["site"])
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    use_gpu(scene)
    world(scene, 0.0)           # SHADOW bakes count the sky as a light too: the sun alone
    add_sun(sun)
    if "atlas" in parts:
        bake_atlas(atlas, ground)
    if "ground" in parts:
        bake_ground(ground)
    if "height" in parts:
        bake_height(sun)            # last: it shears the scene
    meta = {
        "sun": [round(float(v), 5) for v in sun],
        "ground": {"centre": GROUND["centre"], "half": GROUND["half"]},
        "height": {"centre": HEIGHT["centre"], "half": HEIGHT["half"], "range": HEIGHT_RANGE},
        "note": "building metres (x east, y north); maps are top-down, image top = north (+y)",
    }
    json.dump(meta, open(os.path.join(OUT, "light.json"), "w"), indent=1)
    print("BAKED", parts, meta)


main()
