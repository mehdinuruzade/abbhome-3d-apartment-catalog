"""Real-time trees for the catalog viewer, built from scanned Poly Haven trees.

    Blender --background --python blender/export_trees.py

Sources (CC0, in assets/polyhaven/<id>/, see CREDITS.md): island_tree_01 and
tree_small_02 (broadleaf), pine_sapling_small (pine). Their leaves are a million
tiny modelled leaves each, far too many for the browser, so each tree becomes:

- **leaf cards**: a few hundred quads where the scanned leaves are (the leaves'
  centres gathered in a grid, one card per occupied cell), each showing a
  picture of a real cluster of that tree's leaves. The pictures are rendered
  here from the scanned leaves (Cycles, orthographic, albedo only with a little
  ambient occlusion) into one atlas, web/trees_leaves.webp (alpha cut-out);
- **a dark core**: the leaves' convex hull pulled in, so the crown reads full;
- **wood**: trunk and limbs, decimated to a few hundred triangles.

Plus a lighter version of each (`_lod1`) for phones and far trees. Everything at
unit height, base at the origin, written to web/trees.glb (no materials: the
viewer, src/viewer/Trees.tsx, makes its own and draws every tree as instances).
"""
import math
import os
import random

import bmesh
import bpy
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SRC = os.path.join(ROOT, "assets", "polyhaven")
OUT_GLB = os.path.join(ROOT, "web", "trees.glb")
OUT_ATLAS = os.path.join(ROOT, "web", "trees_leaves.webp")
TMP = os.path.join(bpy.app.tempdir or "/tmp", "tree_tiles")

TILE = 256                      # pixels per atlas tile
COLS = 4                        # atlas is COLS x COLS tiles
TILES_PER_SPECIES = 4

# id, object name (None: the only mesh), leaf material keyword, cluster radius
# and grid cell (unit height), card size factor, wood triangles.
SPECIES = [
    dict(name="broad_a", src="island_tree_01", obj=None, leaf="leaves", r=0.085, cell=0.062, card=1.0, wood=700),
    dict(name="broad_b", src="tree_small_02", obj=None, leaf="leaves", r=0.085, cell=0.062, card=1.0, wood=600),
    dict(name="pine", src="pine_sapling_small", obj="pine_sapling_small_a", leaf="twig", r=0.11, cell=0.075, card=1.05, wood=160),
]


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def mesh_arrays(me):
    n_v, n_p, n_l = len(me.vertices), len(me.polygons), len(me.loops)
    co = np.empty(n_v * 3, np.float32); me.vertices.foreach_get("co", co)
    ls = np.empty(n_p, np.int32); me.polygons.foreach_get("loop_start", ls)
    lt = np.empty(n_p, np.int32); me.polygons.foreach_get("loop_total", lt)
    mi = np.empty(n_p, np.int32); me.polygons.foreach_get("material_index", mi)
    ce = np.empty(n_p * 3, np.float32); me.polygons.foreach_get("center", ce)
    vi = np.empty(n_l, np.int32); me.loops.foreach_get("vertex_index", vi)
    uv = np.empty(n_l * 2, np.float32); me.uv_layers.active.data.foreach_get("uv", uv)
    return co.reshape(-1, 3), ls, lt, mi, ce.reshape(-1, 3), vi, uv.reshape(-1, 2)


def submesh(name, arrays, polys):
    """A new mesh of the given polygons (unshared vertices, UVs kept)."""
    co, ls, lt, _, _, vi, uv = arrays
    loops = np.concatenate([np.arange(ls[p], ls[p] + lt[p]) for p in polys])
    me = bpy.data.meshes.new(name)
    me.vertices.add(len(loops))
    me.vertices.foreach_set("co", co[vi[loops]].ravel())
    me.loops.add(len(loops))
    me.loops.foreach_set("vertex_index", np.arange(len(loops), dtype=np.int32))
    me.polygons.add(len(polys))
    starts = np.concatenate([[0], np.cumsum(lt[polys])[:-1]]).astype(np.int32)
    me.polygons.foreach_set("loop_start", starts)
    me.uv_layers.new(name="UVMap")
    me.uv_layers[0].data.foreach_set("uv", uv[loops].ravel())
    me.update()
    return me


def leaf_render_material(diff_path, alpha_path):
    m = bpy.data.materials.new("leaf_render")
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    diff = nt.nodes.new("ShaderNodeTexImage"); diff.image = bpy.data.images.load(diff_path)
    alpha = nt.nodes.new("ShaderNodeTexImage"); alpha.image = bpy.data.images.load(alpha_path)
    alpha.image.colorspace_settings.name = "Non-Color"
    ao = nt.nodes.new("ShaderNodeAmbientOcclusion"); ao.inputs["Distance"].default_value = 0.05
    shade = nt.nodes.new("ShaderNodeMapRange")
    shade.inputs["To Min"].default_value = 0.6
    nt.links.new(ao.outputs["AO"], shade.inputs["Value"])
    mul = nt.nodes.new("ShaderNodeVectorMath"); mul.operation = "MULTIPLY"
    nt.links.new(diff.outputs["Color"], mul.inputs[0])
    nt.links.new(shade.outputs["Result"], mul.inputs[1])
    em = nt.nodes.new("ShaderNodeEmission")
    nt.links.new(mul.outputs[0], em.inputs["Color"])
    tr = nt.nodes.new("ShaderNodeBsdfTransparent")
    mix = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(alpha.outputs["Color"], mix.inputs["Fac"])
    nt.links.new(tr.outputs[0], mix.inputs[1])
    nt.links.new(em.outputs[0], mix.inputs[2])
    nt.links.new(mix.outputs[0], out.inputs["Surface"])
    return m


def find_texture(folder, *keys):
    for f in sorted(os.listdir(os.path.join(folder, "textures"))) + sorted(os.listdir(folder)):
        if all(k in f for k in keys):
            p = os.path.join(folder, "textures", f)
            return p if os.path.exists(p) else os.path.join(folder, f)
    raise FileNotFoundError(f"{folder}: {keys}")


def render_tiles(spec, arrays, leaf_polys, unit, rng):
    """Pictures of TILES_PER_SPECIES clusters of real leaves, as RGBA arrays."""
    folder = os.path.join(SRC, spec["src"])
    mat = leaf_render_material(find_texture(folder, spec["leaf"], "diff"), find_texture(folder, spec["leaf"], "alpha"))
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 48
    scene.cycles.use_denoising = False
    scene.cycles.transparent_max_bounces = 128
    scene.cycles.max_bounces = 128
    scene.render.film_transparent = True
    scene.render.resolution_x = scene.render.resolution_y = TILE
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    world = bpy.data.worlds.new("w"); scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[1].default_value = 0.0
    centres = arrays[4][leaf_polys]
    lo, hi = centres.min(0), centres.max(0)
    mid = (lo + hi) / 2
    r = spec["r"] * unit
    tiles = []
    for t in range(TILES_PER_SPECIES):
        # A cluster on the outside of the crown, where the leaves are dense.
        for _ in range(200):
            c = centres[rng.randrange(len(centres))]
            out = c - mid
            out[2] *= 0.6
            if np.linalg.norm(out[:2]) > 0.25 * np.linalg.norm((hi - lo)[:2]):
                break
        near = np.where(np.linalg.norm(centres - c, axis=1) < r)[0]
        me = submesh(f"cluster{t}", arrays, leaf_polys[near])
        me.materials.append(mat)
        ob = bpy.data.objects.new(f"cluster{t}", me)
        scene.collection.objects.link(ob)
        cam_data = bpy.data.cameras.new("cam"); cam_data.type = "ORTHO"; cam_data.ortho_scale = 2 * r
        cam = bpy.data.objects.new("cam", cam_data); scene.collection.objects.link(cam)
        d = out / (np.linalg.norm(out) + 1e-9)
        d = d + np.array([0, 0, 0.35])
        d /= np.linalg.norm(d)
        cam.location = tuple(c + d * 4 * r)
        direction = -d
        cam.rotation_euler = _look(direction)
        cam_data.clip_start, cam_data.clip_end = 0.001, 8 * r
        scene.camera = cam
        path = os.path.join(TMP, f"{spec['name']}_{t}.png")
        scene.render.filepath = path
        bpy.ops.render.render(write_still=True)
        img = bpy.data.images.load(path)
        px = np.array(img.pixels[:], np.float32).reshape(TILE, TILE, 4)
        tiles.append(px)
        bpy.data.objects.remove(ob); bpy.data.objects.remove(cam)
        print("tile", spec["name"], t, "leaves", len(near), "cover", float((px[..., 3] > 0.5).mean()))
    return tiles


def _look(direction):
    from mathutils import Vector
    return Vector(direction).to_track_quat("-Z", "Y").to_euler()


def cards(spec, leaf_centres, unit, tile_ids, rng, keep=1.0, grow=1.0):
    """Leaf cards: one per occupied grid cell of the leaves' centres (unit height)."""
    p = leaf_centres / unit
    cell = spec["cell"]
    keys = np.floor(p / cell).astype(np.int64)
    _, inv, counts = np.unique(keys, axis=0, return_inverse=True, return_counts=True)
    inv = inv.ravel()
    sums = np.zeros((counts.size, 3)); np.add.at(sums, inv, p)
    cents = sums / counts[:, None]
    dense = counts >= max(3, np.percentile(counts, 12))
    cents = cents[dense]
    lo, hi = p.min(0), p.max(0)
    mid = (lo + hi) / 2
    verts, norms, uvs, faces = [], [], [], []
    size = 2 * spec["r"] * spec["card"] * grow
    for c in cents:
        if rng.random() > keep:
            continue
        out = c - mid
        out[2] *= (hi - lo)[0] / max(1e-6, (hi - lo)[2]) * 0.8
        out /= np.linalg.norm(out) + 1e-9
        n = out * 0.9 + np.array([rng.gauss(0, 0.6), rng.gauss(0, 0.6), rng.gauss(0, 0.6) + 0.25])
        n /= np.linalg.norm(n)
        a = np.cross(n, [0, 0, 1]) if abs(n[2]) < 0.95 else np.cross(n, [1, 0, 0])
        a /= np.linalg.norm(a)
        b = np.cross(n, a)
        roll = rng.uniform(0, math.tau)
        u = a * math.cos(roll) + b * math.sin(roll)
        v = np.cross(n, u)
        s = size * rng.uniform(0.85, 1.15) / 2
        tile = tile_ids[rng.randrange(len(tile_ids))]
        tx, ty = tile % COLS, tile // COLS
        flip = rng.random() < 0.5
        normal = out * 0.75 + n * 0.25
        normal /= np.linalg.norm(normal)
        base = len(verts)
        for du, dv in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            verts.append(c + u * du * s + v * dv * s)
            norms.append(normal)
            fu = (du + 1) / 2
            if flip:
                fu = 1 - fu
            uvs.append(((tx + 0.004 + fu * 0.992) / COLS, 1 - (ty + 0.004 + (1 - (dv + 1) / 2) * 0.992) / COLS))
        faces.append((base, base + 1, base + 2, base + 3))
    return verts, norms, uvs, faces


def make_mesh(name, verts, faces, norms=None, uvs=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], faces)
    if uvs is not None:
        layer = me.uv_layers.new(name="UVMap")
        for poly in me.polygons:
            for li in poly.loop_indices:
                layer.data[li].uv = uvs[me.loops[li].vertex_index]
    if norms is not None:
        me.normals_split_custom_set_from_vertices([tuple(n) for n in norms])
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def core(name, leaf_centres, unit, rng, shrink=0.82):
    p = leaf_centres / unit
    idx = rng.sample(range(len(p)), min(1500, len(p)))
    pts = p[idx]
    mid = (pts.min(0) + pts.max(0)) / 2
    mid[2] = np.median(pts[:, 2])
    bm = bmesh.new()
    for q in pts:
        bm.verts.new(tuple(mid + (q - mid) * shrink))
    bmesh.ops.convex_hull(bm, input=bm.verts)
    for v in [v for v in bm.verts if not v.link_faces]:
        bm.verts.remove(v)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    decimate(ob, 70)
    return ob


def decimate(ob, target):
    for _ in range(4):
        tris = sum(len(p.vertices) - 2 for p in ob.data.polygons)
        if tris <= target * 1.1:
            return
        mod = ob.modifiers.new("d", "DECIMATE")
        mod.ratio = max(0.02, target / tris)
        bpy.context.view_layer.objects.active = ob
        with bpy.context.temp_override(object=ob, active_object=ob):
            bpy.ops.object.modifier_apply(modifier=mod.name)


def wood(spec, src_ob, arrays, leaf_mask, unit, base, target, name, min_size):
    polys = np.where(~leaf_mask)[0]
    # Drop the small loose twigs: keep polygons whose part reaches a minimum size.
    me = submesh(name, arrays, polys)
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    bm = bmesh.new(); bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.002 * unit)
    bm.faces.ensure_lookup_table()
    seen, drop = set(), []
    for f in bm.faces:
        if f.index in seen:
            continue
        stack, part = [f], []
        seen.add(f.index)
        while stack:
            g = stack.pop(); part.append(g)
            for e in g.edges:
                for h in e.link_faces:
                    if h.index not in seen:
                        seen.add(h.index); stack.append(h)
        zs = [v.co.z for g in part for v in g.verts]
        xs = [v.co.x for g in part for v in g.verts]
        ys = [v.co.y for g in part for v in g.verts]
        ext = max(max(zs) - min(zs), max(xs) - min(xs), max(ys) - min(ys))
        if ext < min_size * unit:
            drop.extend(part)
    bmesh.ops.delete(bm, geom=drop, context="FACES")
    bm.to_mesh(me); bm.free()
    for v in me.vertices:
        v.co = (v.co - base) / unit
    me.update()
    # Fuse the bark pieces into one closed surface (twigs thinner than a voxel go),
    # so it can be decimated to a few hundred triangles.
    rm = ob.modifiers.new("r", "REMESH")
    rm.mode = "VOXEL"
    rm.voxel_size = 0.0045 if target > 300 else 0.009
    with bpy.context.temp_override(object=ob, active_object=ob):
        bpy.ops.object.modifier_apply(modifier=rm.name)
    decimate(ob, target)
    for p in me.polygons:
        p.use_smooth = True
    return ob


def build(spec, rng, tile_ids):
    reset()
    bpy.ops.import_scene.gltf(filepath=os.path.join(SRC, spec["src"], f"{spec['src']}_1k.gltf"))
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    src = next(o for o in meshes if spec["obj"] is None or o.name == spec["obj"])
    for o in meshes:
        if o is not src:
            bpy.data.objects.remove(o)
    src.data.transform(src.matrix_world)
    src.matrix_world.identity()
    arrays = mesh_arrays(src.data)
    co = arrays[0]
    zmin, zmax = co[:, 2].min(), co[:, 2].max()
    unit = float(zmax - zmin)
    foot = co[co[:, 2] < zmin + 0.03 * unit]
    from mathutils import Vector
    base = Vector((float(np.median(foot[:, 0])), float(np.median(foot[:, 1])), float(zmin)))
    leaf_idx = [i for i, m in enumerate(src.data.materials) if spec["leaf"] in m.name]
    leaf_mask = np.isin(arrays[3], leaf_idx)
    leaf_polys = np.where(leaf_mask)[0]
    tiles = render_tiles(spec, arrays, leaf_polys, unit, rng)
    centres = arrays[4][leaf_polys] - np.array(base)
    keep = []
    for lod, (frac, grow, wood_t, twig) in enumerate([(1.0, 1.0, spec["wood"], 0.14), (0.4, 1.45, max(60, spec["wood"] // 4), 0.35)]):
        suffix = "" if lod == 0 else "_lod1"
        v, n, uv, f = cards(spec, centres, unit, tile_ids, rng, keep=frac, grow=grow)
        keep.append(make_mesh(f"{spec['name']}_leaves{suffix}", v, f, n, uv))
        keep.append(wood(spec, src, arrays, leaf_mask, unit, base, wood_t, f"{spec['name']}_wood{suffix}", twig))
        print(spec["name"], suffix, "cards", len(f))
    keep.append(core(f"{spec['name']}_core", centres, unit, rng))
    bpy.data.objects.remove(src)
    names = [o.name for o in keep]
    path = os.path.join(TMP, f"{spec['name']}.glb")
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", export_materials="NONE", export_yup=True,
                              export_texcoords=True, export_normals=True, use_selection=False, export_apply=True)
    return tiles, path, names


def atlas_image(all_tiles):
    size = TILE * COLS
    atlas = np.zeros((size, size, 4), np.float32)
    for i, px in enumerate(all_tiles):
        tx, ty = i % COLS, i // COLS
        # Fill see-through pixels with the leaves' mean colour so mipmaps don't fringe dark.
        a = px[..., 3:4]
        mean = (px[..., :3] * a).sum((0, 1)) / max(1e-6, a.sum())
        rgb = np.where(a > 0.02, px[..., :3] / np.maximum(a, 1e-6) * (a > 0.02), mean)
        # The scans' albedo is dark and their twigs black: lift each tile to a
        # leafy mid green (values here are sRGB-encoded, as the file stores them).
        opaque = a[..., 0] > 0.5
        luma = rgb[..., 0] * 0.3 + rgb[..., 1] * 0.59 + rgb[..., 2] * 0.11
        gain = np.clip(0.30 / max(1e-3, float(np.median(luma[opaque]))), 1.0, 3.5)
        rgb = np.array([0.15, 0.2, 0.08]) + rgb * gain * 0.85
        rgb = np.clip(rgb, 0, 1)
        # Round the cluster off so no card shows a square edge.
        yy, xx = np.mgrid[0:TILE, 0:TILE]
        d = np.hypot(xx - TILE / 2 + 0.5, yy - TILE / 2 + 0.5) / (TILE / 2)
        px = px.copy()
        px[..., 3] *= np.clip((0.98 - d) / 0.12, 0, 1)
        y0 = size - (ty + 1) * TILE       # Blender images run bottom-up
        atlas[y0:y0 + TILE, tx * TILE:(tx + 1) * TILE, :3] = rgb
        atlas[y0:y0 + TILE, tx * TILE:(tx + 1) * TILE, 3] = px[..., 3]
    img = bpy.data.images.new("trees_leaves", size, size, alpha=True)
    img.pixels = atlas.ravel()
    img.filepath_raw = OUT_ATLAS
    img.file_format = "WEBP"
    scene = bpy.context.scene
    scene.render.image_settings.file_format = "WEBP"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.quality = 88
    img.save_render(OUT_ATLAS, scene=scene)


def main():
    os.makedirs(TMP, exist_ok=True)
    rng = random.Random(7)
    all_tiles, parts = [], []
    for s, spec in enumerate(SPECIES):
        ids = list(range(s * TILES_PER_SPECIES, (s + 1) * TILES_PER_SPECIES))
        tiles, path, names = build(spec, rng, ids)
        all_tiles += tiles
        parts.append(path)
    reset()
    for p in parts:
        bpy.ops.import_scene.gltf(filepath=p)
    # Draco-compressed (about a quarter of the size); the viewer serves the decoder from web/draco/.
    bpy.ops.export_scene.gltf(filepath=OUT_GLB, export_format="GLB", export_materials="NONE", export_yup=True,
                              export_texcoords=True, export_normals=True,
                              export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=7,
                              export_draco_position_quantization=14, export_draco_normal_quantization=10,
                              export_draco_texcoord_quantization=12)
    atlas_image(all_tiles)
    print("wrote", OUT_GLB, os.path.getsize(OUT_GLB), OUT_ATLAS, os.path.getsize(OUT_ATLAS))


main()
