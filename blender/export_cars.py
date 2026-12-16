"""Real-time cars for the catalog viewer: four body types modelled here.

    Blender --background --python blender/export_cars.py [-- --preview out.png]

Each body is lofted through cross-sections along its length (sill, flanks,
shoulder, glasshouse with tumblehome, roof), smoothed once, its wheel arches cut
out, then given glass, pillars, bumpers, grille, lights, mirrors, plates and
wheels with tyres and rims. One object per type, x forward, z up, on the ground,
centred, with these materials in this order (the viewer, src/viewer/Vehicles.tsx,
replaces them by its own): paint, glass, trim, chrome, tyre, head, tail, plate.

Written to web/cars.glb (about 3,000 triangles a car, Draco-compressed).
"""
import math
import os
import sys

import bmesh
import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(HERE), "web", "cars.glb")
MATS = ["paint", "glass", "trim", "chrome", "tyre", "head", "tail", "plate"]
COLOURS = {"paint": (0.55, 0.05, 0.04, 1), "glass": (0.02, 0.03, 0.04, 1), "trim": (0.03, 0.03, 0.035, 1),
           "chrome": (0.7, 0.7, 0.72, 1), "tyre": (0.02, 0.02, 0.02, 1), "head": (0.9, 0.9, 0.85, 1),
           "tail": (0.5, 0.02, 0.02, 1), "plate": (0.9, 0.9, 0.88, 1)}

# Body types. Stations: (x, sill z, belt z, top z, half-width factor, kind of the
# stretch to the next station). Kinds: hood (no glass), ws (windscreen), side
# (side windows), pillar (a B pillar), rw (rear window), end.
TYPES = {
    "saloon": dict(W=1.82, R=0.32, axles=(1.36, -1.38), roofw=0.74, lamp=0.72, stations=[
        (-2.34, 0.40, 0.66, 0.80, 0.80, "hood"), (-2.24, 0.30, 0.86, 0.95, 0.95, "hood"),
        (-1.95, 0.27, 0.92, 0.99, 1.0, "hood"), (-1.50, 0.27, 0.93, 1.01, 1.0, "rw"),
        (-0.98, 0.27, 0.94, 1.40, 1.0, "side"), (-0.42, 0.27, 0.94, 1.44, 1.0, "pillar"),
        (-0.30, 0.27, 0.94, 1.445, 1.0, "side"), (0.30, 0.27, 0.93, 1.43, 1.0, "ws"),
        (1.05, 0.27, 0.91, 0.95, 1.0, "hood"), (1.70, 0.28, 0.86, 0.88, 0.99, "hood"),
        (2.16, 0.30, 0.78, 0.80, 0.95, "hood"), (2.32, 0.38, 0.62, 0.66, 0.82, "end"),
    ]),
    "hatch": dict(W=1.78, R=0.31, axles=(1.25, -1.26), roofw=0.76, lamp=0.80, stations=[
        (-2.05, 0.40, 0.78, 0.90, 0.85, "rw"), (-1.98, 0.28, 0.90, 1.38, 0.97, "rw"),
        (-1.78, 0.27, 0.92, 1.47, 1.0, "side"), (-0.55, 0.27, 0.93, 1.50, 1.0, "pillar"),
        (-0.43, 0.27, 0.93, 1.50, 1.0, "side"), (0.12, 0.27, 0.92, 1.48, 1.0, "ws"),
        (0.92, 0.27, 0.89, 0.93, 1.0, "hood"), (1.55, 0.28, 0.84, 0.86, 0.99, "hood"),
        (1.92, 0.30, 0.77, 0.79, 0.95, "hood"), (2.06, 0.38, 0.62, 0.66, 0.82, "end"),
    ]),
    "suv": dict(W=1.90, R=0.37, axles=(1.42, -1.42), roofw=0.80, lamp=0.95, stations=[
        (-2.34, 0.50, 0.88, 1.05, 0.86, "rw"), (-2.27, 0.38, 1.05, 1.62, 0.97, "rw"),
        (-2.05, 0.36, 1.08, 1.72, 1.0, "side"), (-0.62, 0.36, 1.09, 1.75, 1.0, "pillar"),
        (-0.48, 0.36, 1.09, 1.75, 1.0, "side"), (0.30, 0.36, 1.08, 1.73, 1.0, "ws"),
        (1.05, 0.36, 1.05, 1.10, 1.0, "hood"), (1.80, 0.37, 1.01, 1.04, 0.99, "hood"),
        (2.22, 0.40, 0.94, 0.97, 0.96, "hood"), (2.36, 0.48, 0.78, 0.82, 0.86, "end"),
    ]),
    "van": dict(W=1.98, R=0.35, axles=(1.72, -1.66), roofw=0.90, lamp=0.92, stations=[
        (-2.62, 0.45, 1.00, 1.98, 0.92, "side"), (-2.55, 0.36, 1.05, 2.10, 0.99, "side"),
        (-1.00, 0.36, 1.06, 2.14, 1.0, "pillar"), (-0.86, 0.36, 1.06, 2.14, 1.0, "side"),
        (0.85, 0.36, 1.06, 2.12, 1.0, "pillar"), (0.98, 0.36, 1.06, 2.10, 1.0, "side"),
        (1.82, 0.36, 1.05, 2.02, 1.0, "ws"), (2.40, 0.36, 1.00, 1.10, 1.0, "hood"),
        (2.62, 0.40, 0.88, 0.95, 0.96, "hood"), (2.70, 0.48, 0.70, 0.76, 0.86, "end"),
    ]),
}


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for name in MATS:
        m = bpy.data.materials.new(name)
        m.diffuse_color = COLOURS[name]
        m.use_nodes = True
        m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = COLOURS[name]
        if name in ("glass", "chrome"):
            m.node_tree.nodes["Principled BSDF"].inputs["Metallic"].default_value = 0.9
            m.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.08


def ring(st, W, roofw):
    """Half a cross-section, bottom centre to top centre, as (y, z) points."""
    x, zb, belt, top, ws, kind = st
    w = W / 2 * ws
    cabin = top - belt > 0.2
    pts = [(0.0, zb), (w * 0.9, zb), (w, zb + 0.13), (w * 1.0, belt - 0.12), (w * 0.985, belt - 0.02)]
    if cabin:
        wr = W / 2 * roofw * ws
        pts += [(w * 0.93, belt + 0.03), (wr, top - 0.07), (wr * 0.9, top - 0.01), (0.0, top)]
    else:
        pts += [(w * 0.95, (belt + top) / 2), (w * 0.9, top - 0.005), (w * 0.62, top), (0.0, top)]
    return pts


# Which segment of the ring (index of its first point) gets which material, by stretch kind.
SEG = {
    "hood": {}, "end": {},
    "side": {4: "glass", 5: "glass", 6: "glass"}, "pillar": {},
    "ws": {6: "glass", 7: "glass"}, "rw": {6: "glass", 7: "glass"},
}


def body(name, spec):
    W, st = spec["W"], spec["stations"]
    bm = bmesh.new()
    rings = []
    for s in st:
        half = ring(s, W, spec["roofw"])
        full = half + [(-y, z) for (y, z) in reversed(half[1:-1])]     # round the loop
        rings.append([bm.verts.new((s[0], y, z)) for (y, z) in full])
    n = len(rings[0])
    nh = len(ring(st[0], W, spec["roofw"]))
    mats = {m: i for i, m in enumerate(MATS)}
    for i in range(len(rings) - 1):
        kind = st[i][5]
        for j in range(n):
            a, b = rings[i][j], rings[i][(j + 1) % n]
            c, d = rings[i + 1][(j + 1) % n], rings[i + 1][j]
            f = bm.faces.new((a, d, c, b))
            # Segment index on the half ring, mirrored for the other side.
            k = j if j < nh - 1 else n - j - 1
            mat = SEG[kind].get(k, "paint")
            if k == 0:
                mat = "trim"                 # underside
            f.material_index = mats[mat]
    for r in (rings[0], rings[-1]):
        f = bm.faces.new(r if r is rings[-1] else list(reversed(r)))
        f.material_index = mats["paint"]
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    for m in MATS:
        me.materials.append(bpy.data.materials[m])
    sub = ob.modifiers.new("s", "SUBSURF")
    sub.levels = 1
    sub.subdivision_type = "CATMULL_CLARK"
    apply(ob, sub)
    # Wheel arches.
    R = spec["R"]
    for ax in spec["axles"]:
        bpy.ops.mesh.primitive_cylinder_add(vertices=20, radius=R + 0.07, depth=W + 0.4,
                                            location=(ax, 0, R + 0.02), rotation=(math.pi / 2, 0, 0))
        cut = bpy.context.active_object
        cut.data.materials.append(bpy.data.materials["trim"])
        mod = ob.modifiers.new("b", "BOOLEAN")
        mod.operation = "DIFFERENCE"
        mod.object = cut
        mod.solver = "EXACT"
        mod.material_mode = "TRANSFER"
        apply(ob, mod)
        bpy.data.objects.remove(cut)
    return ob


def apply(ob, mod):
    bpy.context.view_layer.objects.active = ob
    with bpy.context.temp_override(object=ob, active_object=ob):
        bpy.ops.object.modifier_apply(modifier=mod.name)


def box(name, mat, x0, y0, z0, x1, y1, z1, bevel=0.0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2))
    ob = bpy.context.active_object
    ob.scale = (x1 - x0, y1 - y0, z1 - z0)
    bpy.ops.object.transform_apply(scale=True)
    if bevel:
        mod = ob.modifiers.new("bv", "BEVEL"); mod.width = bevel; mod.segments = 2
        apply(ob, mod)
    ob.data.materials.append(bpy.data.materials[mat])
    ob.name = name
    return ob


def wheel(x, y, R, side):
    bpy.ops.mesh.primitive_cylinder_add(vertices=18, radius=R, depth=0.22, location=(x, y, R), rotation=(math.pi / 2, 0, 0))
    tyre = bpy.context.active_object
    tyre.data.materials.append(bpy.data.materials["tyre"])
    bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=R * 0.62, depth=0.02,
                                        location=(x, y + side * 0.106, R), rotation=(math.pi / 2, 0, 0))
    rim = bpy.context.active_object
    rim.data.materials.append(bpy.data.materials["chrome"])
    return [tyre, rim]


def build(name, spec):
    st, W, R = spec["stations"], spec["W"], spec["R"]
    parts = [body(name, spec)]
    front, rear = st[-1][0], st[0][0]
    lamp = spec["lamp"]
    # Lights: wide, thin, at the corners; a grille and bumpers in dark plastic.
    for s in (-1, 1):
        parts.append(box("head", "head", front - 0.13, s * W * 0.27 - 0.15, lamp - 0.05, front - 0.035, s * W * 0.27 + 0.15, lamp + 0.04, 0.015))
        parts.append(box("tail", "tail", rear + 0.035, s * W * 0.29 - 0.15, lamp - 0.04, rear + 0.13, s * W * 0.29 + 0.15, lamp + 0.06, 0.015))
        # Mirrors at the foot of the windscreen pillars.
        i = next(k for k, p in enumerate(st) if p[5] == "ws")
        mx, mz = st[i + 1][0] - 0.22, st[i + 1][2] + 0.04
        parts.append(box("mirror", "paint", mx - 0.07, s * (W / 2 + 0.05) - 0.07, mz, mx + 0.07, s * (W / 2 + 0.05) + 0.07, mz + 0.12, 0.02))
    zg = st[-1][1]
    parts.append(box("grille", "trim", front - 0.1, -W * 0.2, lamp - 0.2, front - 0.01, W * 0.2, lamp - 0.03, 0.01))
    parts.append(box("intake", "trim", front - 0.05, -W * 0.3, 0.24, front + 0.005, W * 0.3, 0.33, 0.01))
    parts.append(box("bumper_f", "paint", front - 0.22, -W * 0.4, 0.2, front - 0.02, W * 0.4, zg + 0.04, 0.04))
    parts.append(box("bumper_r", "paint", rear + 0.02, -W * 0.4, 0.22, rear + 0.22, W * 0.4, st[0][1] + 0.05, 0.04))
    parts.append(box("plate_f", "plate", front + 0.0, -0.26, zg - 0.02, front + 0.04, 0.26, zg + 0.09))
    parts.append(box("plate_r", "plate", rear - 0.05, -0.26, st[0][1] + 0.08, rear - 0.01, 0.26, st[0][1] + 0.19))
    for ax in spec["axles"]:
        for s in (-1, 1):
            parts += wheel(ax, s * (W / 2 - 0.16), R, s)
    bpy.ops.object.select_all(action="DESELECT")
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    ob = bpy.context.active_object
    ob.name = name
    # Material slots in MATS order, whatever the join made of them.
    me = ob.data
    remap = [MATS.index(m.name.split(".")[0]) for m in me.materials]
    index = [remap[p.material_index] for p in me.polygons]
    me.materials.clear()
    for m in MATS:
        me.materials.append(bpy.data.materials[m])
    for p, i in zip(me.polygons, index):
        p.material_index = i
    bm = bmesh.new(); bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0005)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.to_mesh(me); bm.free()
    for p in me.polygons:
        p.use_smooth = p.material_index in (0, 1, 4)
    # Sharp edges between materials and at hard creases.
    mod = ob.modifiers.new("ws", "WEIGHTED_NORMAL") if hasattr(bpy.types, "WeightedNormalModifier") else None
    if mod:
        mod.keep_sharp = True
        apply(ob, mod)
    hist = {}
    for p in me.polygons:
        hist[MATS[p.material_index]] = hist.get(MATS[p.material_index], 0) + 1
    print(name, "tris", len(me.polygons), hist)
    return ob


def preview(path):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 32
    scene.render.resolution_x, scene.render.resolution_y = 1400, 700
    world = bpy.data.worlds.new("w"); scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.8, 0.85, 0.95, 1)
    world.node_tree.nodes["Background"].inputs[1].default_value = 1.0
    sun = bpy.data.lights.new("sun", "SUN"); sun.energy = 3
    so = bpy.data.objects.new("sun", sun); so.rotation_euler = (0.8, 0.2, 0.6); scene.collection.objects.link(so)
    cam = bpy.data.cameras.new("c"); cam.lens = 50
    co = bpy.data.objects.new("c", cam); scene.collection.objects.link(co)
    co.location = (9, -15, 6)
    co.rotation_euler = (Vector((4.5, 2.2, 0.8)) - co.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = co
    bpy.ops.mesh.primitive_plane_add(size=60)
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def main():
    reset()
    objs = []
    for i, (name, spec) in enumerate(TYPES.items()):
        ob = build(name, spec)
        objs.append(ob)
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if "--preview" in argv:
        for i, ob in enumerate(objs):
            ob.location = (i % 2 * 6, i // 2 * 3.5, 0)
        preview(argv[argv.index("--preview") + 1])
        return
    bpy.ops.object.select_all(action="DESELECT")
    for ob in objs:
        ob.select_set(True)
    # Draco-compressed (under a fifth of the size); the viewer serves the decoder from web/draco/.
    bpy.ops.export_scene.gltf(filepath=OUT, export_format="GLB", use_selection=True, export_yup=True,
                              export_normals=True, export_texcoords=False, export_materials="EXPORT",
                              export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=7,
                              export_draco_position_quantization=14, export_draco_normal_quantization=10)
    print("wrote", OUT, os.path.getsize(OUT))


main()
