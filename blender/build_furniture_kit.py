"""Furniture kit for the real-time interior: Poly Haven models (CC0, glTF 1k,
in assets/polyhaven/<id>/) joined into one object each, set on the floor
with the footprint centred on the origin, decimated to a few thousand
triangles, textures cut to 512 px (256 for small props), and exported
together as web/furniture.glb (WebP textures, Draco meshes). The viewer (src/viewer/furnitureKit.ts) places
the pieces by the layout's item kind, scaled to the item's footprint.

    Blender --background --python blender/build_furniture_kit.py

Nothing downloaded is executed: the glTF files are only imported as data.
"""
import os
import bpy
from mathutils import Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "assets", "polyhaven")
OUT = os.path.join(ROOT, "web", "furniture.glb")

# id: (max triangles, texture size)
KIT = {
    "modern_arm_chair_01": (6000, 512),
    "modern_coffee_table_01": (3000, 512),
    "dining_chair_02": (4000, 512),
    "side_table_01": (2000, 512),
    "potted_plant_02": (9000, 512),
    "potted_plant_04": (4000, 256),
    "potted_plant_01": (9000, 512),
    "modern_ceiling_lamp_01": (2500, 256),
    "ceramic_vase_01": (1200, 256),
    "ceramic_vase_02": (1200, 256),
    "ceramic_vase_04": (1200, 256),
    "hanging_picture_frame_01": (600, 512),
    "wicker_basket_02": (3000, 256),
    "outdoor_table_chair_set_01": (6000, 512),
    "book_encyclopedia_set_01": (3000, 512),
}

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def tris(obj):
    return sum(len(p.vertices) - 2 for p in obj.data.polygons)


for aid, (limit, tex) in KIT.items():
    folder = os.path.join(SRC, aid)
    gltf = next(f for f in os.listdir(folder) if f.endswith(".gltf"))
    before = {o.name for o in bpy.data.objects}
    bpy.ops.import_scene.gltf(filepath=os.path.join(folder, gltf))
    new = [o for o in bpy.data.objects if o.name not in before]
    new_names = [o.name for o in new]
    meshes = [o for o in new if o.type == "MESH"]
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    # Bake parent transforms into the meshes, then join them into one object.
    bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if len(meshes) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    for name in new_names:
        o = bpy.data.objects.get(name)
        if o is not None and o != obj:
            bpy.data.objects.remove(o, do_unlink=True)
    obj.name = aid
    obj.data.name = aid
    # Footprint centred on the origin, standing on z = 0.
    vs = [v.co for v in obj.data.vertices]
    lo = Vector((min(v.x for v in vs), min(v.y for v in vs), min(v.z for v in vs)))
    hi = Vector((max(v.x for v in vs), max(v.y for v in vs), max(v.z for v in vs)))
    shift = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
    for v in obj.data.vertices:
        v.co -= shift
    n = tris(obj)
    if n > limit:
        mod = obj.modifiers.new("decimate", "DECIMATE")
        mod.ratio = limit / n
        mod.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=mod.name)
    for slot in obj.material_slots:
        m = slot.material
        if not m or not m.use_nodes:
            continue
        for node in m.node_tree.nodes:
            if node.type == "TEX_IMAGE" and node.image and max(node.image.size) > tex:
                node.image.scale(tex, tex)
    d = hi - lo
    print(f"KIT {aid} size {d.x:.3f} {d.y:.3f} {d.z:.3f} tris {n} -> {tris(obj)} mats {[s.material.name for s in obj.material_slots]}")

# WebP holds no one-channel image: grey maps (roughness) become RGB copies.
for m in bpy.data.materials:
    if not m.use_nodes:
        continue
    for node in m.node_tree.nodes:
        img = node.image if node.type == "TEX_IMAGE" else None
        if img is None or img.depth > 8:          # 8 bits a pixel: a grey file
            continue
        rgb = bpy.data.images.new(img.name + "_rgb", *img.size, alpha=False)
        rgb.colorspace_settings.name = img.colorspace_settings.name
        rgb.pixels.foreach_set(list(img.pixels))
        rgb.pack()
        node.image = rgb

bpy.ops.object.select_all(action="SELECT")
# Small downloads: textures as WebP (EXT_texture_webp, read by three's
# GLTFLoader), meshes Draco-compressed (the viewer serves the decoder itself,
# from web/draco/). 14-bit positions are under 0.1 mm on a piece of furniture.
kw = dict(filepath=OUT, export_format="GLB", use_selection=True, export_apply=True,
          export_yup=True, export_texcoords=True, export_normals=True, export_materials="EXPORT",
          export_image_format="WEBP", export_animations=False,
          export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=7,
          export_draco_position_quantization=14, export_draco_normal_quantization=10,
          export_draco_texcoord_quantization=12)
try:
    bpy.ops.export_scene.gltf(**kw, export_image_quality=80)
except TypeError:
    bpy.ops.export_scene.gltf(**kw)
print("KIT wrote", OUT, os.path.getsize(OUT))
