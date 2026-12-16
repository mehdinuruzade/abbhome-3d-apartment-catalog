"""Re-save a GLB with Draco-compressed meshes (and WebP textures, if it has any),
keeping object, mesh and material names, UVs and custom properties.

    Blender --background --python blender/compress_glb.py -- in.glb out.glb [pos_bits uv_bits]

The export scripts (export_trees.py, export_cars.py, build_furniture_kit.py)
compress their own output; this is for a file already exported without it.
The viewer decodes Draco with the decoder in web/draco/ (three's, served by
the site itself).
"""
import os
import sys

import bpy

args = sys.argv[sys.argv.index("--") + 1:]
src, out = args[0], args[1]
pos_bits = int(args[2]) if len(args) > 2 else 14
uv_bits = int(args[3]) if len(args) > 3 else 12

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
has_materials = any(len(o.material_slots) for o in bpy.data.objects if o.type == "MESH")
bpy.ops.export_scene.gltf(
    filepath=out, export_format="GLB", export_yup=True, export_apply=False,
    export_texcoords=True, export_normals=True, export_extras=True, export_animations=False,
    export_materials="EXPORT" if has_materials else "NONE", export_image_format="WEBP", export_image_quality=80,
    export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=7,
    export_draco_position_quantization=pos_bits, export_draco_normal_quantization=10,
    export_draco_texcoord_quantization=uv_bits)
print("COMPRESSED", src, os.path.getsize(src), "->", out, os.path.getsize(out))
