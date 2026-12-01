"""Renders every camera in the "Cameras" collection and builds side-by-side
comparisons against the reference renders.

Run headless:
    Blender --background blender/building.blend --python blender/render_review.py
    (append `-- workbench` for the fast flat-shaded version)

Uses EEVEE with the scene's sun and sky; falls back to Workbench if EEVEE is
unavailable. Output goes to renders/review/:
    <camera>.png            the model from that camera
    compare_<camera>.png    reference (left) next to the model (right), half size
    overlay_<camera>.png    reference and model blended 50/50, full size
"""

import os
import sys
import bpy
import numpy as np

HERE = os.path.dirname(bpy.data.filepath)
ROOT = os.path.dirname(HERE)
OUT = os.path.join(ROOT, "renders", "review")
REFS = os.path.join(ROOT, "references")

# Cameras that have a matching reference render.
REFERENCE_FOR = {
    "CAM_south_elevation": "01_south_elevation.webp",
    "CAM_north_elevation": "05_north_elevation.webp",
    "CAM_southeast": "02_perspective.webp",
    "CAM_northwest": "06_perspective.webp",
}


def setup_workbench(scene):
    scene.render.engine = "BLENDER_WORKBENCH"
    shading = scene.display.shading
    shading.light = "STUDIO"
    shading.color_type = "MATERIAL"
    shading.show_shadows = True
    shading.shadow_intensity = 0.45
    shading.show_cavity = True
    shading.cavity_type = "WORLD"
    scene.display.light_direction = (-0.45, -0.6, 0.65)   # sun from the south-west
    shading.background_type = "VIEWPORT"
    shading.background_color = (0.62, 0.74, 0.88)
    scene.view_settings.view_transform = "Standard"   # show material colours as set
    scene.render.film_transparent = False
    scene.render.image_settings.file_format = "PNG"
    scene.render.resolution_percentage = 100


def setup_eevee(scene):
    """Returns False if this Blender build has no usable EEVEE."""
    for engine in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"):
        try:
            scene.render.engine = engine
            break
        except TypeError:
            continue
    else:
        return False
    eevee = scene.eevee
    eevee.taa_render_samples = 48
    if hasattr(eevee, "use_raytracing"):
        eevee.use_raytracing = True
    if hasattr(eevee, "use_shadows"):
        eevee.use_shadows = True
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.render.film_transparent = False
    scene.render.image_settings.file_format = "PNG"
    scene.render.resolution_percentage = 100
    return True


def pixels(path):
    img = bpy.data.images.load(path, check_existing=False)
    w, h = img.size
    a = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)
    bpy.data.images.remove(img)
    return a


def save(a, path):
    h, w = a.shape[:2]
    img = bpy.data.images.new(os.path.basename(path), w, h, alpha=True)
    img.pixels.foreach_set(a.ravel())
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)


def main():
    os.makedirs(OUT, exist_ok=True)
    scene = bpy.context.scene
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if "workbench" in args or not setup_eevee(scene):
        setup_workbench(scene)
    print("ENGINE", scene.render.engine)
    cams = [o for o in bpy.data.collections["Cameras"].objects if o.type == "CAMERA"]
    for cam in sorted(cams, key=lambda o: o.name):
        scene.camera = cam
        detail = cam.name.startswith("CAM_detail")
        scene.render.resolution_x, scene.render.resolution_y = (1600, 1100) if detail else (1844, 2000)
        path = os.path.join(OUT, f"{cam.name}.png")
        scene.render.filepath = path
        bpy.ops.render.render(write_still=True)

        ref_name = REFERENCE_FOR.get(cam.name)
        if not ref_name:
            continue
        model = pixels(path)
        ref = pixels(os.path.join(REFS, ref_name))
        if ref.shape != model.shape:
            continue
        ref[..., 3] = model[..., 3] = 1.0
        save(np.concatenate([ref[::2, ::2], model[::2, ::2]], axis=1),
             os.path.join(OUT, f"compare_{cam.name}.png"))
        save(0.5 * ref + 0.5 * model, os.path.join(OUT, f"overlay_{cam.name}.png"))


main()
