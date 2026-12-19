"""Pre-rendered levels of the catalog (Cycles), each with the polygons a web
page lays over it:

    Blender --background blender/building.blend --python blender/render_levels.py -- masterplan out_dir [width] [samples]
    Blender --background blender/building.blend --python blender/render_levels.py -- location   out_dir [width] [samples]

masterplan: the complex from the air in low warm sun, realistic materials and
trees. masterplan.json gives each tower's outline and each of its floors as
polygons in image pixels.

location: the district as a pale clay model with green parks and grey streets,
the project standing out dark. location.json gives the project's outline and
where each landmark of web/landmarks.json is in the image.

Nothing is saved back to the .blend.
"""

import json
import math
import os
import random
import sys

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
MODE = args[0] if args else "masterplan"
OUT_DIR = args[1] if len(args) > 1 else "//levels"
WIDTH = int(args[2]) if len(args) > 2 else 2560
SAMPLES = int(args[3]) if len(args) > 3 else 256
HERE = os.path.dirname(os.path.abspath(__file__))

scene = bpy.context.scene
bpy.context.view_layer.layer_collection.children["Cells"].exclude = True
TOWERS = json.loads(scene["towers"])
DRESSING = json.loads(scene["dressing"])
with open(os.path.join(HERE, "..", "web", "cells.json")) as f:
    FLOORS = json.load(f)["floors"]
TOP = max(f["z"][1] for f in FLOORS)
BUILDING_COLLECTIONS = ("Building", "Building_B", "Building_C", "Podium")

# --- engine ------------------------------------------------------------------
scene.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
try:
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    for d in prefs.devices:
        d.use = True
    scene.cycles.device = "GPU"
except Exception as err:
    print("LEVELS cpu render:", err)
scene.cycles.samples = SAMPLES
scene.cycles.use_adaptive_sampling = True
scene.cycles.adaptive_threshold = 0.015
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 8
HEIGHT = round(WIDTH * 3 / 4) if MODE == "masterplan" else WIDTH
scene.render.resolution_x, scene.render.resolution_y = WIDTH, HEIGHT
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.view_settings.view_transform = "AgX"
for obj in bpy.data.objects:
    if obj.type == "LIGHT":
        obj.hide_render = True


# Street meshes are strips with round caps laid over each other at one height:
# Cycles draws the overlap black, so the caps are lifted a few millimetres.
for name in ("Context_streets", "Context_paths", "Site_roads"):
    obj = bpy.data.objects.get(name)
    if obj is None:
        continue
    done = set()
    for k, poly in enumerate(p for p in obj.data.polygons if len(p.vertices) > 4):
        for i in poly.vertices:
            if i not in done:                      # each cap at its own height: they overlap each other too
                done.add(i)
                obj.data.vertices[i].co.z += 0.004 + (k % 60) * 0.0006


def sky_and_sun(to_sun, strength, energy, colour, soft_deg):
    world = bpy.data.worlds.new("LevelSky")
    world.use_nodes = True
    nt = world.node_tree
    sky = nt.nodes.new("ShaderNodeTexSky")
    sky.sun_elevation = math.asin(to_sun.z)
    sky.sun_rotation = math.atan2(to_sun.x, to_sun.y)
    if hasattr(sky, "sun_disc"):
        sky.sun_disc = False
    nt.links.new(sky.outputs[0], nt.nodes["Background"].inputs[0])
    nt.nodes["Background"].inputs[1].default_value = strength
    scene.world = world
    lamp = bpy.data.lights.new("LevelSun", "SUN")
    lamp.energy, lamp.angle, lamp.color = energy, math.radians(soft_deg), colour
    sun = bpy.data.objects.new("LevelSun", lamp)
    scene.collection.objects.link(sun)
    sun.rotation_euler = (-to_sun).to_track_quat("-Z", "Y").to_euler()


def overcast(strength, sun_dir, sun_energy):
    """Bright cloudy daylight: a pale sky with soft clouds lights everything
    evenly, and a weak, very soft sun gives the forms a light and a shade side."""
    world = bpy.data.worlds.new("Overcast")
    world.use_nodes = True
    nt = world.node_tree
    coord = nt.nodes.new("ShaderNodeTexCoord")
    stretch = nt.nodes.new("ShaderNodeMapping")
    stretch.inputs["Scale"].default_value = (1.0, 1.0, 3.2)          # clouds flatten towards the horizon
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 2.4
    noise.inputs["Detail"].default_value = 8.0
    noise.inputs["Roughness"].default_value = 0.62
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position, ramp.color_ramp.elements[1].position = 0.40, 0.64
    ramp.color_ramp.elements[0].color = (0.40, 0.48, 0.62, 1)        # blue-grey gaps
    ramp.color_ramp.elements[1].color = (0.93, 0.94, 0.95, 1)        # cloud
    nt.links.new(coord.outputs["Generated"], stretch.inputs["Vector"])
    nt.links.new(stretch.outputs["Vector"], noise.inputs["Vector"])
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], nt.nodes["Background"].inputs[0])
    nt.nodes["Background"].inputs[1].default_value = strength
    scene.world = world
    lamp = bpy.data.lights.new("SoftSun", "SUN")
    lamp.energy, lamp.angle, lamp.color = sun_energy, math.radians(22), (1.0, 0.96, 0.90)
    sun = bpy.data.objects.new("SoftSun", lamp)
    scene.collection.objects.link(sun)
    sun.rotation_euler = (-sun_dir).to_track_quat("-Z", "Y").to_euler()


def distance_haze(names, colour, near, far, most):
    """Far things fade towards the sky's colour (in the materials, so it costs nothing to render)."""
    for name in names:
        mat, bsdf = bsdf_of(name)
        if bsdf is None:
            continue
        nt = mat.node_tree
        cam = nt.nodes.new("ShaderNodeCameraData")
        fade = nt.nodes.new("ShaderNodeMapRange")
        fade.inputs["From Min"].default_value, fade.inputs["From Max"].default_value = near, far
        fade.inputs["To Min"].default_value, fade.inputs["To Max"].default_value = 0.0, most
        nt.links.new(cam.outputs["View Distance"], fade.inputs["Value"])
        mix = nt.nodes.new("ShaderNodeMixRGB")
        mix.inputs["Color2"].default_value = (*colour, 1)
        links = list(bsdf.inputs["Base Color"].links)
        if links:
            nt.links.new(links[0].from_socket, mix.inputs["Color1"])
        else:
            mix.inputs["Color1"].default_value = bsdf.inputs["Base Color"].default_value
        nt.links.new(fade.outputs[0], mix.inputs["Fac"])
        nt.links.new(mix.outputs[0], bsdf.inputs["Base Color"])


def camera(target, toward, distance, lens=None, ortho=None):
    data = bpy.data.cameras.new("Level")
    data.clip_start, data.clip_end = 1.0, 8000.0
    if ortho:
        data.type, data.ortho_scale = "ORTHO", ortho
    else:
        data.lens = lens
    cam = bpy.data.objects.new("Level", data)
    scene.collection.objects.link(cam)
    cam.location = target + toward.normalized() * distance
    cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam
    bpy.context.view_layer.update()
    return cam


# --- materials -----------------------------------------------------------------
def bsdf_of(name):
    mat = bpy.data.materials.get(name)
    if mat is None or mat.node_tree is None:
        return None, None
    return mat, mat.node_tree.nodes.get("Principled BSDF")


def surface(name, scale, amount, rough, bump=0.0, tint=None, detail=8.0):
    """A flat colour becomes a surface: two sizes of noise in its colour, its
    roughness varied with them, and a bump."""
    mat, bsdf = bsdf_of(name)
    if bsdf is None:
        return
    nt = mat.node_tree
    for link in list(bsdf.inputs["Base Color"].links):
        nt.links.remove(link)
    base = tint or tuple(bsdf.inputs["Base Color"].default_value)[:3]
    coord = nt.nodes.new("ShaderNodeTexCoord")
    big = nt.nodes.new("ShaderNodeTexNoise")
    big.inputs["Scale"].default_value = scale
    big.inputs["Detail"].default_value = detail
    fine = nt.nodes.new("ShaderNodeTexNoise")
    fine.inputs["Scale"].default_value = scale * 9
    fine.inputs["Detail"].default_value = detail
    for n in (big, fine):
        nt.links.new(coord.outputs["Object"], n.inputs["Vector"])
    mix = nt.nodes.new("ShaderNodeMath")
    mix.operation = "MULTIPLY_ADD"
    mix.inputs[1].default_value, mix.inputs[2].default_value = 0.65, 0.0
    add = nt.nodes.new("ShaderNodeMath")
    add.operation = "MULTIPLY_ADD"
    add.inputs[1].default_value = 0.35
    nt.links.new(big.outputs["Fac"], mix.inputs[0])
    nt.links.new(fine.outputs["Fac"], add.inputs[0])
    nt.links.new(mix.outputs[0], add.inputs[2])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    lo, hi = 1.0 - amount, 1.0 + amount
    ramp.color_ramp.elements[0].position, ramp.color_ramp.elements[1].position = 0.3, 0.7
    ramp.color_ramp.elements[0].color = (base[0] * lo, base[1] * lo, base[2] * lo, 1)
    ramp.color_ramp.elements[1].color = (min(1, base[0] * hi), min(1, base[1] * hi), min(1, base[2] * hi), 1)
    nt.links.new(add.outputs[0], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = rough
    if bump:
        b = nt.nodes.new("ShaderNodeBump")
        b.inputs["Strength"].default_value = bump
        b.inputs["Distance"].default_value = 0.05
        nt.links.new(add.outputs[0], b.inputs["Height"])
        nt.links.new(b.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def neighbour_windows():
    """Rows of windows on the neighbouring blocks' walls: a grid in the
    material, by height and along the wall, off on roofs."""
    mat, bsdf = bsdf_of("context")
    if bsdf is None:
        return
    nt = mat.node_tree
    def math_node(op, a, b=None):
        n = nt.nodes.new("ShaderNodeMath")
        n.operation = op
        for i, v in enumerate((a, b)):
            if v is None:
                continue
            if isinstance(v, (int, float)):
                n.inputs[i].default_value = v
            else:
                nt.links.new(v, n.inputs[i])
        return n.outputs[0]
    geo = nt.nodes.new("ShaderNodeNewGeometry")
    pos = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(geo.outputs["Position"], pos.inputs[0])
    nor = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(geo.outputs["Normal"], nor.inputs[0])
    # Along the wall: the horizontal direction across the normal.
    along = math_node("SUBTRACT", math_node("MULTIPLY", pos.outputs["X"], nor.outputs["Y"]), math_node("MULTIPLY", pos.outputs["Y"], nor.outputs["X"]))
    def band(value, period, lo, hi):
        f = math_node("FRACT", math_node("DIVIDE", value, period))
        return math_node("MULTIPLY", math_node("GREATER_THAN", f, lo), math_node("LESS_THAN", f, hi))
    wall = math_node("LESS_THAN", math_node("ABSOLUTE", nor.outputs["Z"]), 0.5)
    above = math_node("GREATER_THAN", pos.outputs["Z"], 1.0)
    mask = math_node("MULTIPLY", math_node("MULTIPLY", band(along, 3.1, 0.28, 0.72), band(pos.outputs["Z"], 3.0, 0.38, 0.86)),
                     math_node("MULTIPLY", wall, above))
    colour = nt.nodes.new("ShaderNodeMixRGB")
    colour.inputs["Color2"].default_value = (0.035, 0.05, 0.07, 1)
    for link in list(bsdf.inputs["Base Color"].links):
        nt.links.new(link.from_socket, colour.inputs["Color1"])
    nt.links.new(mask, colour.inputs["Fac"])
    nt.links.new(colour.outputs[0], bsdf.inputs["Base Color"])
    rough = math_node("SUBTRACT", 0.85, math_node("MULTIPLY", mask, 0.78))
    nt.links.new(rough, bsdf.inputs["Roughness"])
    # Balcony and floor lines: a slightly darker band at each storey.
    mat2, roof = bsdf_of("context_roof")
    if roof is not None:
        roof.inputs["Roughness"].default_value = 0.8


def realistic_materials():
    for name, scale, amount, rough, bump, tint in [
        ("stone", 0.6, 0.07, 0.62, 0.08, (0.50, 0.46, 0.40)), ("fascia", 2.0, 0.08, 0.5, 0.0, None),
        ("wood", 2.5, 0.14, 0.5, 0.1, None), ("wood_dark", 2.5, 0.14, 0.5, 0.1, None),
        ("grass", 0.5, 0.38, 1.0, 0.8, (0.10, 0.19, 0.05)), ("hedge", 5.0, 0.3, 1.0, 1.0, (0.07, 0.16, 0.04)),
        ("asphalt", 0.25, 0.14, 0.85, 0.15, (0.075, 0.078, 0.085)), ("paving", 0.5, 0.08, 0.8, 0.06, (0.50, 0.48, 0.45)),
        ("footpath", 0.5, 0.08, 0.8, 0.06, (0.46, 0.45, 0.43)), ("curb", 1.0, 0.06, 0.8, 0.0, None),
        ("ground", 0.03, 0.25, 1.0, 0.3, (0.22, 0.27, 0.13)), ("rubber", 1.0, 0.08, 0.95, 0.0, None),
        ("context", 0.2, 0.1, 0.85, 0.03, (0.52, 0.49, 0.44)), ("context_roof", 0.3, 0.12, 0.9, 0.0, (0.30, 0.29, 0.28)),
        ("foliage", 1.2, 0.45, 0.75, 1.0, (0.085, 0.16, 0.045)), ("foliage_dark", 1.2, 0.45, 0.8, 1.0, (0.05, 0.11, 0.04)),
        ("bark", 6.0, 0.25, 0.9, 0.6, None),
    ]:
        surface(name, scale, amount, rough, bump, tint)
    # Stone cladding in panels: joints as a bump over the mottled colour.
    mat, bsdf = bsdf_of("stone")
    if bsdf is not None:
        nt = mat.node_tree
        coord = nt.nodes.new("ShaderNodeTexCoord")
        brick = nt.nodes.new("ShaderNodeTexBrick")
        brick.inputs["Scale"].default_value = 1.0
        brick.inputs["Mortar Size"].default_value = 0.012
        brick.inputs["Brick Width"].default_value = 1.2
        brick.inputs["Row Height"].default_value = 0.6
        brick.inputs["Color1"].default_value = brick.inputs["Color2"].default_value = (1, 1, 1, 1)
        brick.inputs["Mortar"].default_value = (0, 0, 0, 1)
        mapping = nt.nodes.new("ShaderNodeMapping")
        mapping.inputs["Rotation"].default_value = (math.radians(90), 0, 0)     # courses run up the walls
        nt.links.new(coord.outputs["Object"], mapping.inputs["Vector"])
        nt.links.new(mapping.outputs["Vector"], brick.inputs["Vector"])
        joint = nt.nodes.new("ShaderNodeBump")
        joint.inputs["Strength"].default_value = 0.5
        joint.inputs["Distance"].default_value = 0.02
        nt.links.new(brick.outputs["Color"], joint.inputs["Height"])
        for link in list(bsdf.inputs["Normal"].links):
            nt.links.new(link.from_socket, joint.inputs["Normal"])
        nt.links.new(joint.outputs["Normal"], bsdf.inputs["Normal"])
    neighbour_windows()
    # Glazing mirrors the sky, with the rooms dark behind it.
    mat, bsdf = bsdf_of("glass")
    if bsdf is not None:
        bsdf.inputs["Base Color"].default_value = (0.02, 0.03, 0.04, 1)
        bsdf.inputs["Metallic"].default_value = 0.85
        bsdf.inputs["Roughness"].default_value = 0.03
    for name in ("frame", "railing", "metal", "louver"):
        mat, bsdf = bsdf_of(name)
        if bsdf is not None:
            bsdf.inputs["Metallic"].default_value = 0.8
            bsdf.inputs["Roughness"].default_value = 0.38
    for i in range(7):
        mat, bsdf = bsdf_of(f"car_{i}")
        if bsdf is not None:
            bsdf.inputs["Metallic"].default_value = 0.5
            bsdf.inputs["Roughness"].default_value = 0.3
            if "Coat Weight" in bsdf.inputs:
                bsdf.inputs["Coat Weight"].default_value = 1.0
    # Leaves let light through.
    for name in ("foliage", "foliage_dark", "grass", "hedge"):
        mat, bsdf = bsdf_of(name)
        if bsdf is not None and "Subsurface Weight" in bsdf.inputs:
            bsdf.inputs["Subsurface Weight"].default_value = 0.25
            bsdf.inputs["Subsurface Radius"].default_value = (0.3, 0.6, 0.1)


# --- trees, cars and the far ground ------------------------------------------------
def tree_templates(rng):
    """A few trees of unit height: a trunk with limbs, a dark core, and a crown
    of thousands of small leaf cards in clumps, so light breaks up in it as in
    real foliage instead of sliding over a smooth blob."""
    leaf = [bpy.data.materials.get("foliage"), bpy.data.materials.get("foliage_dark")]
    bark = bpy.data.materials.get("bark")
    out = {"round": [], "cone": []}
    for kind in out:
        for variant in range(5):
            clumps = []
            if kind == "round":
                for i in range(rng.randint(7, 10)):
                    a, r = rng.uniform(0, math.tau), rng.uniform(0.0, 0.24)
                    clumps.append(((math.cos(a) * r, math.sin(a) * r, rng.uniform(0.52, 0.86)), rng.uniform(0.13, 0.22), 0.85))
            else:
                for i in range(7):
                    t = i / 6
                    clumps.append(((rng.uniform(-0.02, 0.02), rng.uniform(-0.02, 0.02), 0.26 + 0.66 * t), 0.19 * (1 - 0.8 * t) + 0.02, 1.5))
            verts, faces, mats = [], [], []
            def quad(centre, size, material):
                n = Vector((rng.gauss(0, 1), rng.gauss(0, 1), rng.gauss(0, 1) + 0.6)).normalized()
                u = n.orthogonal().normalized()
                u.rotate(__import__("mathutils").Quaternion(n, rng.uniform(0, math.tau)))
                v = n.cross(u)
                c = Vector(centre)
                k = len(verts)
                verts.extend([c - u * size - v * size, c + u * size - v * size, c + u * size + v * size, c - u * size + v * size])
                faces.append((k, k + 1, k + 2, k + 3))
                mats.append(material)
            for centre, radius, tall in clumps:
                for _ in range(int(1300 * (radius / 0.18) ** 2)):
                    d = Vector((rng.gauss(0, 1), rng.gauss(0, 1), rng.gauss(0, 1))).normalized()
                    r = radius * rng.uniform(0.62, 1.08)
                    p = (centre[0] + d.x * r, centre[1] + d.y * r, centre[2] + d.z * r * tall)
                    # Leaves under the clump and deep inside it are the dark ones.
                    quad(p, rng.uniform(0.009, 0.019), 1 if (d.z < -0.2 or r < radius * 0.75) and rng.random() < 0.8 else 0)
            mesh = bpy.data.meshes.new(f"tree_{kind}_{variant}")
            mesh.from_pydata(verts, [], faces)
            for m in (leaf[0], leaf[1], bark):
                mesh.materials.append(m)
            for poly, m in zip(mesh.polygons, mats):
                poly.material_index = m
            crown = bpy.data.objects.new(mesh.name, mesh)
            scene.collection.objects.link(crown)
            parts = [crown]
            # A dark core so the sky doesn't show through, the trunk, and limbs to the clumps.
            for centre, radius, tall in clumps:
                bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=radius * 0.6, location=centre)
                core = bpy.context.object
                core.scale = (1, 1, tall)
                core.data.materials.append(leaf[1])
                parts.append(core)
            bpy.ops.mesh.primitive_cone_add(vertices=8, radius1=0.03, radius2=0.012, depth=0.62, location=(0, 0, 0.31))
            trunk = bpy.context.object
            trunk.data.materials.append(bark)
            parts.append(trunk)
            bpy.ops.object.select_all(action="DESELECT")
            for part in parts:
                part.select_set(True)
            bpy.context.view_layer.objects.active = crown
            bpy.ops.object.join()
            bpy.ops.object.transform_apply(scale=True)
            for poly in crown.data.polygons:
                if poly.material_index == 2 and len(crown.data.materials) > 2:
                    pass
            crown.location = (0, 0, -1000 - variant)          # the template itself stays out of sight
            crown.hide_render = True
            out[kind].append(crown.data)
    return out


def extend_park_trees(landmarks):
    """Continue the nearby tree belt into the woodland in the location render."""
    sys.path.insert(0, HERE)
    import site_context as sc

    rng = random.Random(154661609)
    for park in landmarks:
        if park["kind"] != "park" or not park.get("grounds"):
            continue
        bounds = park["grounds"]
        xs, ys = zip(*bounds)
        for u in range(math.floor(min(xs)), math.ceil(max(xs)), 13):
            for v in range(math.floor(min(ys)), math.ceil(max(ys)), 13):
                x, y = u + rng.random() * 13, v + rng.random() * 13
                if math.hypot(x - 17.3, y - 13.5) <= sc.RADIUS or not sc.inside(x, y, bounds):
                    continue
                if math.sin(x / 32) + math.cos(y / 43) + rng.random() < -0.83 or rng.random() < 0.12:
                    continue
                if any(sc._distance_to(x, y, p) < p["width"] / 2 + 4 for p in park.get("paths", [])):
                    continue
                DRESSING["trees"].append([x, y, rng.choice(["pine", "pine", "round"]), 1.1])


def plant_trees(rng, reach):
    for obj in bpy.data.objects:
        if obj.name.startswith(("Site_trees", "Context_trees")):
            obj.hide_render = True
    templates = tree_templates(rng)
    centre = Vector((50, 37))
    holder = bpy.data.collections.new("LevelTrees")
    scene.collection.children.link(holder)
    for x, y, kind, size in DRESSING["trees"]:
        if (Vector((x, y)) - centre).length > reach:
            continue
        meshes = templates["cone" if kind in ("cone", "pine", "cypress") else "round"]
        tree = bpy.data.objects.new("tree", rng.choice(meshes))
        height = (9.0 if kind == "round" else 11.0) * size * rng.uniform(0.85, 1.2)
        tree.location = (x, y, 0)
        tree.scale = (height * rng.uniform(0.9, 1.15), height * rng.uniform(0.9, 1.15), height)
        tree.rotation_euler = (0, 0, rng.uniform(0, math.tau))
        holder.objects.link(tree)


def park_cars(rng):
    """Cars in the project's parking bays (kept as data for the website)."""
    glass = bpy.data.materials.get("car_glass")
    for x, y, heading, colour in DRESSING["cars"]:
        if not (-17 < x < 113 and 22 < y < 83):
            continue
        paint = bpy.data.materials.get(f"car_{colour}")
        for size, z, mat in (((4.3, 1.8, 0.72), 0.55, paint), ((2.2, 1.55, 0.5), 1.15, glass)):
            bpy.ops.mesh.primitive_cube_add(size=1, location=(x, y, z), rotation=(0, 0, math.radians(heading)))
            part = bpy.context.object
            part.scale = size
            bevel = part.modifiers.new("soft", "BEVEL")
            bevel.width, bevel.segments = 0.2, 4
            if mat:
                part.data.materials.append(mat)
            for poly in part.data.polygons:
                poly.use_smooth = True


def far_city(rng, inner, outer):
    """Plain blocks beyond the mapped neighbours, so the view doesn't end in bare ground."""
    # Silhouettes only, as from far away: one pale blue-grey, no windows.
    wall = bpy.data.materials.new("far_city")
    wall.use_nodes = True
    wall.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.56, 0.60, 0.67, 1)
    wall.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.9
    roof = wall
    step = 78.0
    n = int(outer / step)
    for i in range(-n, n + 1):
        for j in range(-n, n + 1):
            x, y = 50 + i * step + rng.uniform(-14, 14), 37 + j * step + rng.uniform(-14, 14)
            d = math.hypot(x - 50, y - 37)
            if d < inner or d > outer or rng.random() < 0.3:
                continue
            long, wide = rng.uniform(28, 70), rng.uniform(11, 16)
            height = rng.choice((9, 15, 15, 15, 27, 27, 48))
            bpy.ops.mesh.primitive_cube_add(size=1, location=(x, y, height / 2), rotation=(0, 0, rng.choice((0.52, 0.52 + math.pi / 2))))
            block = bpy.context.object
            block.scale = (long, wide, height)
            block.data.materials.append(wall)
            block.data.materials.append(roof)
            for poly in block.data.polygons:
                if poly.normal.z > 0.5:
                    poly.material_index = 1


def haze(density):
    """Air between the camera and the distance: far things fade towards the sky."""
    bpy.ops.mesh.primitive_cube_add(size=1, location=(50, 37, 150))
    box = bpy.context.object
    box.scale = (6000, 6000, 300)
    mat = bpy.data.materials.new("haze")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.remove(nt.nodes["Principled BSDF"])
    vol = nt.nodes.new("ShaderNodeVolumeScatter")
    vol.inputs["Density"].default_value = density
    vol.inputs["Color"].default_value = (0.82, 0.88, 1.0, 1)
    nt.links.new(vol.outputs[0], nt.nodes["Material Output"].inputs["Volume"])
    box.data.materials.append(mat)


def far_ground(material):
    bpy.ops.mesh.primitive_plane_add(size=12000, location=(50, 37, -0.6))
    bpy.context.object.data.materials.append(bpy.data.materials.get(material))


# --- polygons ------------------------------------------------------------------
def to_pixel(cam, p):
    v = world_to_camera_view(scene, cam, Vector(p))
    return (round(v.x * WIDTH, 1), round((1 - v.y) * HEIGHT, 1))


def hull(points):
    pts = sorted(set(points))
    if len(pts) < 3:
        return pts
    def half(seq):
        out = []
        for p in seq:
            while len(out) >= 2 and ((out[-1][0] - out[-2][0]) * (p[1] - out[-2][1])
                                     - (out[-1][1] - out[-2][1]) * (p[0] - out[-2][0])) <= 0:
                out.pop()
            out.append(p)
        return out
    lower, upper = half(pts), half(reversed(pts))
    return lower[:-1] + upper[:-1]


def box_outline(cam, rect, z0, z1):
    x0, y0, x1, y1 = rect
    return hull([to_pixel(cam, (x, y, z)) for x in (x0, x1) for y in (y0, y1) for z in (z0, z1)])


def write(name, cam, data):
    os.makedirs(bpy.path.abspath(OUT_DIR), exist_ok=True)
    scene.render.filepath = os.path.join(OUT_DIR, f"{name}.png")
    bpy.ops.render.render(write_still=True)
    data = {"image": f"{name}.png", "width": WIDTH, "height": HEIGHT, **data}
    with open(os.path.join(bpy.path.abspath(OUT_DIR), f"{name}.json"), "w") as f:
        json.dump(data, f, indent=1)
    print("LEVELS", scene.render.filepath)


# --- the levels ------------------------------------------------------------------
rng = random.Random(7)

if MODE == "masterplan":
    # The house style, after xrplace.io: bright overcast daylight, a
    # low drone's-eye view with the sky above the roofs, pale stone, reflective
    # glass, full green trees, and the city fading into haze.
    overcast(1.25, Vector((0.55, 0.70, 0.60)).normalized(), 1.4)
    scene.view_settings.look = "None"
    scene.view_settings.exposure = -0.35
    realistic_materials()
    far_ground("ground")
    far_city(rng, 470, 2400)
    distance_haze(("far_city", "context", "context_roof", "ground", "asphalt", "footpath", "curb", "grass", "foliage", "foliage_dark", "bark"),
                  (0.70, 0.74, 0.80), 330.0, 1600.0, 0.92)
    plant_trees(rng, 520)
    park_cars(rng)
    cam = camera(Vector((50.0, 40.0, 30.0)), Vector((0.70, 0.64, 0.24)), 200.0, lens=44)
    towers = []
    for t in TOWERS:
        towers.append({
            "id": t["id"], "outline": box_outline(cam, t["rect"], 0, TOP),
            "label": to_pixel(cam, ((t["rect"][0] + t["rect"][2]) / 2, (t["rect"][1] + t["rect"][3]) / 2, TOP + 4)),
            "floors": [{"floor": f["floor"], "outline": box_outline(cam, t["rect"], f["z"][0], f["z"][1])} for f in FLOORS],
        })
    write("masterplan", cam, {"note": "Polygons are in image pixels, x right, y down.", "towers": towers})

elif MODE == "location":
    to_sun = Vector((0.55, -0.45, 0.70)).normalized()
    sky_and_sun(to_sun, 0.0, 3.0, (1.0, 0.98, 0.95), 6.0)
    bg = scene.world.node_tree
    for link in list(bg.nodes["Background"].inputs[0].links):
        bg.links.remove(link)
    bg.nodes["Background"].inputs[0].default_value = (1, 1, 1, 1)        # even white light, no blue cast
    bg.nodes["Background"].inputs[1].default_value = 1.1
    for obj in bpy.data.objects:
        if obj.name.startswith(("Site_cars", "Site_lamps", "Context_lamps", "Context_cars", "Site_people", "Site_bay")):
            obj.hide_render = True
        # Overlapping road strips at the junction by the park can shadow
        # each other. Keep them visible to the camera and receiving shadows.
        if obj.name.startswith(("Context_streets", "Context_paths", "Context_sidewalks", "Context_kerbs", "Site_roads")):
            obj.visible_shadow = False
            obj.visible_diffuse = False
    scene.view_settings.exposure = -0.55
    green = {"grass", "hedge", "foliage", "foliage_dark", "flowers"}
    road = {"asphalt"}
    for mat in bpy.data.materials:
        if mat.node_tree is None:
            continue
        bsdf = mat.node_tree.nodes.get("Principled BSDF")
        if bsdf is None:
            continue
        for link in list(bsdf.inputs["Base Color"].links) + list(bsdf.inputs["Normal"].links):
            mat.node_tree.links.remove(link)
        colour = (0.33, 0.52, 0.22) if mat.name in green else (0.56, 0.57, 0.60) if mat.name in road \
            else (0.80, 0.80, 0.78) if mat.name in ("footpath", "paving", "curb", "ground") else (0.88, 0.88, 0.86)
        bsdf.inputs["Base Color"].default_value = (*colour, 1)
        bsdf.inputs["Roughness"].default_value = 0.9
        bsdf.inputs["Metallic"].default_value = 0.0
    project = bpy.data.materials.new("project")
    project.use_nodes = True
    pb = project.node_tree.nodes["Principled BSDF"]
    pb.inputs["Base Color"].default_value = (0.05, 0.08, 0.16, 1)
    pb.inputs["Roughness"].default_value = 0.45
    for name in BUILDING_COLLECTIONS:
        for obj in bpy.data.collections[name].all_objects:
            if obj.type == "MESH":
                for slot in obj.material_slots:
                    slot.material = project
    far_ground("ground")
    with open(os.path.join(HERE, "..", "web", "landmarks.json")) as f:
        landmarks = json.load(f)["landmarks"]
    extend_park_trees(landmarks)
    plant_trees(rng, 700)
    cam = camera(Vector((50.0, 45.0, 0.0)), Vector((0.42, 0.55, 0.72)), 2000.0, ortho=640.0)
    plot = [to_pixel(cam, (x, y, 0)) for r in json.loads(json.dumps([list(p) for p in scene["plot"]]))
            for x, y in ((r[0], r[1]), (r[2], r[1]), (r[2], r[3]), (r[0], r[3]))]
    write("location", cam, {
        "note": "Positions are in image pixels, x right, y down.",
        "project": {"outline": hull(plot), "towers": [{"id": t["id"], "outline": box_outline(cam, t["rect"], 0, TOP)} for t in TOWERS]},
        "landmarks": [{"label": l["label"], "label_az": l.get("label_az"), "kind": l["kind"],
                       "at": to_pixel(cam, (l["at"][0], l["at"][1], l.get("height") or 12))} for l in landmarks],
    })
