"""Renders the clickable cells over the model, to check how they sit on the facade.

Run headless (does not save the .blend):
    Blender --background blender/building.blend --python blender/render_cells.py -- 7

Writes renders/review/cells_F07_<camera>.png (that floor only) and
renders/review/cells_all_southeast.png (every facade cell). Cells are coloured
by their default apartment from the floor plan; core cells are grey, cells with
no default apartment (floors 1, 13, 14) pale grey.
"""

import json
import os
import sys
import bpy

HERE = os.path.dirname(bpy.data.filepath)
exec(open(os.path.join(HERE, "render_review.py")).read().split("\ndef main():")[0])

OUT = os.path.join(os.path.dirname(HERE), "renders", "review")
with open(os.path.join(os.path.dirname(HERE), "data", "typical_floor_plan.json")) as fh:
    HUES = {a["type"]: tuple(a["color"]) for a in json.load(fh)["apartments"]}
HUES["core"] = (140, 140, 140)
HUES[""] = (215, 215, 215)


def tint(key):
    name = f"cell_tint_{key or 'none'}"
    mat = bpy.data.materials.get(name)
    if mat:
        return mat
    color = tuple((c / 255) ** 2.2 for c in HUES[key]) + (1.0,)
    mat = bpy.data.materials.new(name)
    if mat.node_tree is None:
        mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Emission Color"].default_value = color
    bsdf.inputs["Emission Strength"].default_value = 0.35
    bsdf.inputs["Alpha"].default_value = 0.6
    mat.surface_render_method = "BLENDED"
    return mat


def show(cells):
    """Puts fresh copies of `cells` in a preview collection. (Toggling hide_render
    on the originals between renders is not picked up reliably in background mode,
    and they are saved as wire, which EEVEE leaves out of renders.)"""
    preview = bpy.data.collections.get("CellsPreview")
    if preview is None:
        preview = bpy.data.collections.new("CellsPreview")
        bpy.context.scene.collection.children.link(preview)
    for obj in list(preview.objects):
        bpy.data.objects.remove(obj)
    for src in cells:
        obj = bpy.data.objects.new(f"preview_{src.name}", src.data.copy())
        obj.data.materials[0] = tint("core" if src["kind"] == "core" else src["default_apartment"])
        preview.objects.link(obj)
    bpy.context.view_layer.update()


def render(cam_name, path):
    scene = bpy.context.scene
    scene.camera = bpy.data.objects[cam_name]
    scene.render.resolution_x, scene.render.resolution_y = 1844, 2000
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def main():
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    floor = int(args[0]) if args else 7
    os.makedirs(OUT, exist_ok=True)
    setup_eevee(bpy.context.scene)
    facade = [o for o in bpy.data.collections["Cells"].all_objects if o["faces"]]
    bpy.context.view_layer.layer_collection.children["Cells"].exclude = True

    show([o for o in facade if o["floor"] == floor])
    for cam in ("CAM_southeast", "CAM_northwest"):
        render(cam, os.path.join(OUT, f"cells_F{floor:02d}_{cam[4:]}.png"))

    show(facade)
    render("CAM_southeast", os.path.join(OUT, "cells_all_southeast.png"))


main()
