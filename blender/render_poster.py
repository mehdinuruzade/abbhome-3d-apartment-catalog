"""A high-quality still of the complex for the catalog's start screen (Cycles).

    Blender --background blender/building.blend --python blender/render_poster.py -- out.png [width] [samples]

From the north-east above the courtyard, as in the client's aerial view, in
morning sun. Nothing is saved back to the .blend: the sky, the camera and the
surface detail added to the materials here exist only for this render.
"""

import math
import sys
import bpy
from mathutils import Vector

args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT = args[0] if args else "//poster.png"
WIDTH = int(args[1]) if len(args) > 1 else 2560
SAMPLES = int(args[2]) if len(args) > 2 else 192

TARGET = Vector((48.0, 38.0, 10.0))
FROM = Vector((0.66, 0.60, 0.62)).normalized()      # towards the camera
DISTANCE = 215.0
TO_SUN = Vector((0.80, 0.42, 0.44)).normalized()    # morning sun on the east faces

scene = bpy.context.scene
bpy.context.view_layer.layer_collection.children["Cells"].exclude = True

# --- engine ------------------------------------------------------------------
scene.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
try:
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    for d in prefs.devices:
        d.use = True
    scene.cycles.device = "GPU"
except Exception as err:                                # no GPU: the CPU still renders it
    print("POSTER cpu render:", err)
scene.cycles.samples = SAMPLES
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 6
scene.render.resolution_x, scene.render.resolution_y = WIDTH, round(WIDTH * 9 / 16)
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.filepath = OUT
scene.view_settings.view_transform = "AgX"
try:
    scene.view_settings.look = "AgX - Medium High Contrast"
except TypeError:
    pass
scene.view_settings.exposure = 0.0

# --- sky and sun ---------------------------------------------------------------
world = bpy.data.worlds.new("PosterSky")
world.use_nodes = True
nt = world.node_tree
sky = nt.nodes.new("ShaderNodeTexSky")
sky.sun_elevation = math.asin(TO_SUN.z)
sky.sun_rotation = math.atan2(TO_SUN.x, TO_SUN.y)
if hasattr(sky, "sun_disc"):
    sky.sun_disc = False                                 # the lamp below is the sun
nt.links.new(sky.outputs[0], nt.nodes["Background"].inputs[0])
nt.nodes["Background"].inputs[1].default_value = 0.16     # the sky model is physically bright
scene.world = world
for obj in bpy.data.objects:
    if obj.type == "LIGHT":
        obj.hide_render = True
lamp = bpy.data.lights.new("PosterSun", "SUN")
lamp.energy = 3.1
lamp.angle = math.radians(1.2)
lamp.color = (1.0, 0.93, 0.82)
sun = bpy.data.objects.new("PosterSun", lamp)
scene.collection.objects.link(sun)
sun.rotation_euler = (-TO_SUN).to_track_quat("-Z", "Y").to_euler()

# --- camera --------------------------------------------------------------------
cam_data = bpy.data.cameras.new("Poster")
cam_data.lens = 42
cam_data.clip_end = 3000
cam = bpy.data.objects.new("Poster", cam_data)
scene.collection.objects.link(cam)
cam.location = TARGET + FROM * DISTANCE
cam.rotation_euler = (TARGET - cam.location).to_track_quat("-Z", "Y").to_euler()
scene.camera = cam

# --- surface detail --------------------------------------------------------------
def principled(name):
    mat = bpy.data.materials.get(name)
    if mat is None or mat.node_tree is None:
        return None, None
    return mat, mat.node_tree.nodes.get("Principled BSDF")


def mottle(name, scale, amount, rough=None, bump=0.0):
    """Break up a flat colour with noise in object space; optional bump."""
    mat, bsdf = principled(name)
    if bsdf is None:
        return
    nt = mat.node_tree
    base = tuple(bsdf.inputs["Base Color"].default_value)
    coord = nt.nodes.new("ShaderNodeTexCoord")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = scale
    noise.inputs["Detail"].default_value = 6.0
    nt.links.new(coord.outputs["Object"], noise.inputs["Vector"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    lo, hi = 1.0 - amount, 1.0 + amount
    ramp.color_ramp.elements[0].color = (base[0] * lo, base[1] * lo, base[2] * lo, 1)
    ramp.color_ramp.elements[1].color = (min(1, base[0] * hi), min(1, base[1] * hi), min(1, base[2] * hi), 1)
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    if rough is not None:
        bsdf.inputs["Roughness"].default_value = rough
    if bump:
        b = nt.nodes.new("ShaderNodeBump")
        b.inputs["Strength"].default_value = bump
        nt.links.new(noise.outputs["Fac"], b.inputs["Height"])
        nt.links.new(b.outputs["Normal"], bsdf.inputs["Normal"])


for name, scale, amount, rough, bump in [
    ("stone", 0.9, 0.05, 0.7, 0.05), ("wood", 3.0, 0.10, 0.6, 0.05), ("wood_dark", 3.0, 0.10, 0.6, 0.05),
    ("fascia", 3.0, 0.08, 0.6, 0.0), ("grass", 1.6, 0.22, 1.0, 0.4), ("hedge", 6.0, 0.25, 1.0, 0.8),
    ("foliage", 2.2, 0.30, 1.0, 1.0), ("foliage_dark", 2.2, 0.30, 1.0, 1.0), ("asphalt", 0.5, 0.10, 0.9, 0.1),
    ("paving", 0.4, 0.06, 0.85, 0.05), ("footpath", 0.4, 0.06, 0.85, 0.05), ("ground", 0.12, 0.14, 1.0, 0.2),
    ("context", 0.3, 0.07, 0.9, 0.0), ("context_roof", 0.3, 0.10, 0.9, 0.0), ("rubber", 1.0, 0.06, 0.95, 0.0),
]:
    mottle(name, scale, amount, rough, bump)

# The bare ground reads as dry lawn from the air, as in the client's view.
mat, bsdf = principled("ground")
if bsdf is not None:
    ramp = next(n for n in mat.node_tree.nodes if n.type == "VALTORGB")
    ramp.color_ramp.elements[0].color = (0.10, 0.16, 0.06, 1)
    ramp.color_ramp.elements[1].color = (0.22, 0.27, 0.10, 1)

# The neighbours in a warm render tone rather than white.
mat, bsdf = principled("context")
if bsdf is not None:
    ramp = next(n for n in mat.node_tree.nodes if n.type == "VALTORGB")
    ramp.color_ramp.elements[0].color = (0.50, 0.46, 0.38, 1)
    ramp.color_ramp.elements[1].color = (0.62, 0.57, 0.48, 1)

# Glass that mirrors the sky; clear glass on the railings.
mat, bsdf = principled("glass")
if bsdf is not None:
    bsdf.inputs["Base Color"].default_value = (0.03, 0.045, 0.06, 1)
    bsdf.inputs["Metallic"].default_value = 0.9
    bsdf.inputs["Roughness"].default_value = 0.04
for name in ("car_0", "car_1", "car_2", "car_3", "car_4", "car_5", "car_6"):
    mat, bsdf = principled(name)
    if bsdf is not None and "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 1.0

for obj in bpy.data.objects:                         # smooth the lathed trees
    if obj.type == "MESH" and obj.name.startswith("Site_trees"):
        for p in obj.data.polygons:
            p.use_smooth = True

# Cars in the project's parking bays: the build keeps them as data for the
# website (the last entries of the dressing list), so stand simple ones in here.
import json
import random
rng = random.Random(4)
bays = [c for c in json.loads(scene["dressing"])["cars"] if -17 < c[0] < 113 and 22 < c[1] < 83]
for x, y, heading, colour in bays:
    paint = bpy.data.materials.get(f"car_{colour}")
    for size, z, mat in (((4.3, 1.8, 0.75), 0.55, paint), ((2.3, 1.6, 0.55), 1.2, bpy.data.materials.get("car_glass"))):
        bpy.ops.mesh.primitive_cube_add(size=1, location=(x, y, z), rotation=(0, 0, math.radians(heading)))
        part = bpy.context.object
        part.scale = size
        bevel = part.modifiers.new("soft", "BEVEL")
        bevel.width, bevel.segments = 0.18, 3
        if mat:
            part.data.materials.append(mat)
        for poly in part.data.polygons:
            poly.use_smooth = True

bpy.ops.render.render(write_still=True)
print("POSTER", OUT)
