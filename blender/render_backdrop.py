"""The far city of the catalog's 3D scene, rendered once instead of drawn live
(viewer/src/viewer/Surroundings.tsx, `DistantCity`):

    web/backdrop/skyline.webp   the city past RING_OUT to the horizon, a 360°
                                panorama seen from the complex's centre
                                PANO_HEIGHT m up (equirectangular, latitudes
                                LAT_MIN..LAT_MAX), alpha = sky. Packed as two
                                rows: azimuths 0..180° on top, 180..360° below
    web/backdrop/skyline_night.webp  the same at night: lit windows only
    web/backdrop/ground.webp    the ground under the city out to RING_OUT, seen
                                from straight above (yards, parks and their
                                trees, streets, the blocks' shadows), linear
                                light x RADIANCE_SCALE
    web/backdrop/city.json      the blocks between the mapped neighbours and
                                RING_OUT that stay real geometry (the camera
                                looks down on them from above: a painting would
                                look flat), as [x0, y0, x1, y1, height, wall]

The camera is held over the complex (CameraRig in BuildingViewer.tsx), so
everything past RING_OUT is seen from close to where the panorama was taken.
The light is the scene's: the sun from cells.json's site.sun at the viewer's
strength, a pale blue sky, no haze near; colours as in docs/RENDER_STYLE.md.

    Blender --background --factory-startup --python blender/render_backdrop.py [-- quick]

About 3 minutes on a laptop GPU.
"""
import json
import math
import os
import sys

import bpy
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
WEB = os.path.join(ROOT, "web")
OUT = os.path.join(WEB, "backdrop")

CENTRE = (17.3, 13.5)          # the viewer's centre of the complex (Surroundings.tsx)
RING_IN = 235.0                # real blocks from here (the mapped neighbours fill the rest) ...
RING_OUT = 1450.0              # ... to here
PANO_R = 1600.0                # the panorama's cylinder radius in the viewer
PANO_HEIGHT = 100.0            # where it is seen from
LAT_MIN, LAT_MAX = -4.5, 6.75  # degrees
PANO_W = 8192
CITY_OUT = 8500.0              # the painted city's outer edge (then hills)
GROUND_HALF = 1650.0
GROUND_SIZE = 2048
SUN_STRENGTH = 3.4             # as the viewer's directional light
RADIANCE_SCALE = 0.5           # linear light is stored halved (the viewer doubles it)
SUN_ANGLE = 3.5
QUICK = "quick" in sys.argv

WALLS = [(0.86, 0.82, 0.74), (0.80, 0.74, 0.64), (0.78, 0.78, 0.76), (0.87, 0.80, 0.68), (0.83, 0.75, 0.70),
         (0.74, 0.72, 0.68), (0.84, 0.82, 0.75), (0.92, 0.90, 0.86), (0.70, 0.66, 0.60)]


def srgb_to_linear(c):
    c = np.asarray(c, np.float64)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def linear_to_srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(c, 1 / 2.4) - 0.055)


def use_gpu(scene):
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        prefs.compute_device_type = "METAL"
        prefs.get_devices()
        for device in prefs.devices:
            device.use = True
        scene.cycles.device = "GPU"
    except Exception as err:
        print("render on CPU:", err)


# ---------------------------------------------------------------- layout --

def load_site():
    cells = json.load(open(os.path.join(WEB, "cells.json")))
    site = json.load(open(os.path.join(WEB, "site.json")))
    marks = json.load(open(os.path.join(WEB, "landmarks.json")))
    return cells, site, marks


class Keepout:
    """Where no generated block may stand: on or near a mapped street, a mapped
    neighbour or a landmark's grounds."""

    def __init__(self, site, marks):
        segs = []
        for width, pts in site["roads"]:
            for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
                segs.append((x0, y0, x1, y1, width / 2 + 7))
        self.segs = np.array(segs)
        circles = []
        for h, _, outline in site["blocks"]:
            o = np.array(outline)
            c = o.mean(0)
            circles.append((c[0], c[1], np.hypot(*(o - c).T).max() + 6))
        for l in marks.get("landmarks", []):
            if l["kind"] == "park":
                # Woodland can span a kilometre. A bounding circle around its
                # near-side label would erase unrelated neighbourhoods.
                continue
            pts = (l.get("outline") or []) + (l.get("grounds") or [])
            r = max([15] + [math.hypot(x - l["at"][0], y - l["at"][1]) for x, y in pts])
            circles.append((l["at"][0], l["at"][1], r + 10))
        self.circles = np.array(circles)

    def free(self, x, y, r):
        """Boolean mask: points (x, y) with clearance r are clear."""
        ok = np.ones(len(x), bool)
        for cx, cy, cr in self.circles:
            ok &= np.hypot(x - cx, y - cy) > cr + r
        s = self.segs
        for i in range(0, len(s), 256):
            seg = s[i:i + 256]
            ax, ay, bx, by, w = (seg[:, k][None, :] for k in range(5))
            dx, dy = bx - ax, by - ay
            t = np.clip(((x[:, None] - ax) * dx + (y[:, None] - ay) * dy) / np.maximum(dx * dx + dy * dy, 1e-9), 0, 1)
            d = np.hypot(x[:, None] - (ax + t * dx), y[:, None] - (ay + t * dy))
            ok &= (d > w + r[:, None]).all(1)
        return ok


def terrain(x, y):
    """Ground height: flat to 3 km, then rising towards low hills north and west
    of the city (building frame), as Baku's amphitheatre rises from the bay."""
    r = np.hypot(x - CENTRE[0], y - CENTRE[1])
    a = np.arctan2(y - CENTRE[1], x - CENTRE[0])
    ramp = np.clip((r - 3000) / 7000, 0, 1) ** 1.5
    side = 0.55 + 0.45 * np.cos(a - math.radians(115))
    wobble = 0.75 + 0.25 * np.sin(a * 5 + 1.3) * np.sin(a * 3 - 0.4)
    return ramp * side * wobble * 140


def layout(keep, rng):
    """Blocks and trees: the near ring (real geometry in the viewer) on 46 m
    plots inside 184 m superblocks, the far city on 60 m plots, thinning and
    lower towards the hills, with a cluster of towers to the west (the city
    centre's direction from Ganjlik)."""
    blocks, trees = [], []

    def ring(inner, outer, cell, near):
        g = np.arange(-outer, outer + cell, cell)
        X, Y = np.meshgrid(g + CENTRE[0] + cell / 2, g + CENTRE[1] + cell / 2)
        X, Y = X.ravel(), Y.ravel()
        R = np.hypot(X - CENTRE[0], Y - CENTRE[1])
        sel = (R > inner) & (R < outer)
        X, Y, R = X[sel], Y[sel], R[sel]
        n = len(X)
        u = rng.random((n, 8))
        # A street every fourth plot: plots touching one are pulled in from it.
        jx = (u[:, 0] - 0.5) * cell * 0.18
        jy = (u[:, 1] - 0.5) * cell * 0.18
        X, Y = X + jx, Y + jy
        density = np.clip(1.15 - (R - inner) / 9000, 0.35, 1) if not near else np.ones(n)
        build = u[:, 2] < 0.7 * density
        park = ~build & (u[:, 3] < 0.75)
        west = np.cos(np.arctan2(Y - CENTRE[1], X - CENTRE[0]) - math.pi) > 0.8
        tall = u[:, 4] < np.where(west & (R > 2500) & (R < 7000), 0.35, 0.07)
        long = 18 + u[:, 5] * (cell - 24)
        short = 11 + u[:, 6] * 6
        turn = u[:, 7] < 0.5
        h = np.where(u[:, 4] < 0.55 / 0.62 * 0.62, 15.5, 27.5) + u[:, 5] * 2
        h = np.where(u[:, 2] < 0.62 * 0.12, 33 + u[:, 6] * 12, h)        # 12-storey blocks
        th = 40 + u[:, 6] * 45
        th = np.where(west & (R > 2500), th + u[:, 5] * 90, th)          # the city centre's towers
        h = np.where(tall, th, h)
        w = np.where(tall, short + 6, np.where(turn, short, long))
        d = np.where(tall, short + 6, np.where(turn, long, short))
        clear = np.hypot(w, d) / 2
        ok = keep.free(X, Y, clear) if near or inner < 1800 else np.ones(n, bool)
        for i in np.nonzero(build & ok)[0]:
            blocks.append((X[i] - w[i] / 2, Y[i] - d[i] / 2, X[i] + w[i] / 2, Y[i] + d[i] / 2, h[i],
                           int(u[i, 0] * 997) % len(WALLS), near))
        # Trees: a park plot full of them, and a few round every block.
        for i in np.nonzero((park & ok) | (build & ok & (u[:, 3] < 0.7)))[0]:
            k = 10 + int(u[i, 5] * 9) if park[i] else 3 + int(u[i, 6] * 4)
            if not near:
                k = max(1, k // 3)            # far off, fewer and bigger crowns read the same
            a = rng.random(k) * 2 * math.pi
            rr = np.sqrt(rng.random(k)) * cell * (0.42 if park[i] else 0.5)
            tx, ty = X[i] + np.cos(a) * rr, Y[i] + np.sin(a) * rr
            if not park[i]:
                inside = (np.abs(tx - X[i]) < w[i] / 2 + 2) & (np.abs(ty - Y[i]) < d[i] / 2 + 2)
                tx, ty = tx[~inside], ty[~inside]
            for x, y in zip(tx, ty):
                trees.append((x, y, (2.6 + rng.random() * 2.4) * (1.0 if near else 1.5)))

    ring(RING_IN, RING_OUT, 46.0, True)
    ring(PANO_R + 40, CITY_OUT, 60.0, False)
    return blocks, trees


# ---------------------------------------------------------------- meshes --

def street_mesh(roads):
    """Roads exist only in the offline ground bake."""
    verts, faces = [], []
    for width, pts in roads:
        for (x, y), (a, b) in zip(pts, pts[1:]):
            length = math.hypot(a-x, b-y)
            if length < 0.1:
                continue
            dx, dy = (a-x)/length, (b-y)/length
            r = width/2
            i = len(verts)
            for u, v in [(-r/2, -r), (length+r/2, -r), (length+r/2, r), (-r/2, r)]:
                verts.append((x+dx*u-dy*v, y+dy*u+dx*v, -0.08))
            faces.append((i, i+1, i+2, i+3))
    mesh = bpy.data.meshes.new("mapped_roads")
    mesh.from_pydata(verts, [], faces)
    mat = bpy.data.materials.new("asphalt_district")
    mat.diffuse_color = (0.16, 0.16, 0.17, 1)
    mesh.materials.append(mat)
    obj = bpy.data.objects.new("mapped_roads", mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def boxes_mesh(name, blocks, mat):
    """One mesh for all blocks: walls with "uv" in window bays (3.3 m) and floors
    (3 m), roofs at uv (0, 0); a wall colour per block (colour attribute)."""
    n = len(blocks)
    verts, faces, uvs, cols = [], [], [], []
    for b, (x0, y0, x1, y1, h, wall, _, *rotation) in enumerate(blocks):
        z0 = float(terrain(np.array([(x0 + x1) / 2]), np.array([(y0 + y1) / 2]))[0]) - 0.5
        z1 = z0 + 0.5 + h
        c = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
        if rotation:
            cx, cy = (x0+x1)/2, (y0+y1)/2
            angle = math.radians(rotation[0])
            co, si = math.cos(angle), math.sin(angle)
            c = [(cx + co*(x-cx) - si*(y-cy), cy + si*(x-cx) + co*(y-cy)) for x,y in c]
        base = len(verts)
        s = 0.0
        for k in range(4):
            (ax, ay), (bx, by) = c[k], c[(k + 1) % 4]
            L = math.hypot(bx - ax, by - ay)
            i = len(verts)
            verts += [(ax, ay, z0), (bx, by, z0), (bx, by, z1), (ax, ay, z1)]
            faces.append((i, i + 1, i + 2, i + 3))
            u0 = (s + b * 7.3) / 3.3
            uvs += [(u0, z0 / 3.0), (u0 + L / 3.3, z0 / 3.0), (u0 + L / 3.3, z1 / 3.0), (u0, z1 / 3.0)]
            s += L
        i = len(verts)
        verts += [(x, y, z1) for x, y in c]
        faces.append((i, i + 1, i + 2, i + 3))
        uvs += [(0.0, 0.0)] * 4
        cols += [WALLS[wall]] * 20
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    uv = me.uv_layers.new(name="uv")
    uv.data.foreach_set("uv", np.array(uvs, np.float32).ravel())
    col = me.color_attributes.new("wall", "FLOAT_COLOR", "CORNER")
    lin = srgb_to_linear(np.array(cols))
    col.data.foreach_set("color", np.concatenate([lin, np.ones((len(lin), 1))], 1).astype(np.float32).ravel())
    me.materials.append(mat)
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    print(name, n, "blocks")
    return obj


def trees_mesh(name, trees, mat):
    ico = bpy.data.meshes.new("ico")
    import bmesh
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=1, radius=1.0)
    bm.to_mesh(ico)
    bm.free()
    iv = np.array([v.co[:] for v in ico.vertices])
    ifc = [tuple(p.vertices) for p in ico.polygons]
    t = np.array(trees)
    z = terrain(t[:, 0], t[:, 1])
    verts = (iv[None, :, :] * np.stack([t[:, 2], t[:, 2], t[:, 2] * 0.85], 1)[:, None, :]
             + np.stack([t[:, 0], t[:, 1], z + t[:, 2] * 1.2], 1)[:, None, :]).reshape(-1, 3)
    faces = [tuple(i * len(iv) + k for k in f) for i in range(len(t)) for f in ifc]
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts.tolist(), [], faces)
    me.materials.append(mat)
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    print(name, len(t), "trees")
    return obj


def ground_mesh(mat):
    radii = np.concatenate([[0], np.geomspace(60, 16000, 140)])
    angles = np.linspace(0, 2 * math.pi, 361)[:-1]
    R, A = np.meshgrid(radii, angles, indexing="ij")
    X = CENTRE[0] + R * np.cos(A)
    Y = CENTRE[1] + R * np.sin(A)
    Z = terrain(X, Y) - 0.12
    verts = np.stack([X, Y, Z], -1).reshape(-1, 3)
    na = len(angles)
    faces = []
    for i in range(len(radii) - 1):
        for j in range(na):
            a, b = i * na + j, i * na + (j + 1) % na
            faces.append((a, b, b + na, a + na))
    me = bpy.data.meshes.new("city_ground")
    me.from_pydata(verts.tolist(), [], faces)
    me.materials.append(mat)
    obj = bpy.data.objects.new("city_ground", me)
    bpy.context.scene.collection.objects.link(obj)
    return obj


# ------------------------------------------------------------- materials --

class Nodes:
    def __init__(self, mat):
        mat.use_nodes = True
        self.nt = mat.node_tree
        self.nt.nodes.clear()
        self.out = self.nt.nodes.new("ShaderNodeOutputMaterial")

    def n(self, kind, **inputs):
        node = self.nt.nodes.new(kind)
        for k, v in inputs.items():
            if k.startswith("_"):
                setattr(node, k[1:], v)
            else:
                self.link_or_set(node.inputs[k] if not k.isdigit() else node.inputs[int(k)], v)
        return node

    def link_or_set(self, sock, v):
        if hasattr(v, "is_output") or hasattr(v, "links"):
            self.nt.links.new(v, sock)
        else:
            sock.default_value = v

    def math(self, op, a, b=0.0):
        return self.n("ShaderNodeMath", _operation=op, **{"0": a, "1": b}).outputs[0]


NIGHT = []     # Value nodes: 1 for the night render
HAZE = []      # Value nodes: the panorama's air (0 seen from above)


def finish(N, bsdf, emission=None):
    """Night switch and air: by night only `emission`; by day the surface,
    hazed towards the horizon's colour with distance from the camera."""
    night = N.n("ShaderNodeValue")
    night.outputs[0].default_value = 0.0
    NIGHT.append(night)
    haze = N.n("ShaderNodeValue")
    haze.outputs[0].default_value = 0.0
    HAZE.append(haze)
    cam = N.n("ShaderNodeCameraData")
    far = N.n("ShaderNodeMapRange", **{"Value": cam.outputs["View Distance"], "From Min": 1600.0, "From Max": 14000.0,
                                       "To Min": 0.05, "To Max": 0.26})
    amount = N.math("MULTIPLY", far.outputs[0], haze.outputs[0])
    air = N.n("ShaderNodeEmission", Color=(0.62, 0.70, 0.80, 1), Strength=1.0)
    day = N.n("ShaderNodeMixShader", Fac=amount, **{"1": bsdf.outputs[0], "2": air.outputs[0]})
    dark = N.n("ShaderNodeEmission", Color=(0, 0, 0, 1)) if emission is None else emission
    out = N.n("ShaderNodeMixShader", Fac=night.outputs[0], **{"1": day.outputs[0], "2": dark.outputs[0]})
    N.nt.links.new(out.outputs[0], N.out.inputs["Surface"])


def building_material():
    m = bpy.data.materials.new("city_block")
    N = Nodes(m)
    uv = N.n("ShaderNodeUVMap", _uv_map="uv")
    sep = N.n("ShaderNodeSeparateXYZ", Vector=uv.outputs["UV"])
    fx = N.math("FRACT", sep.outputs[0])
    fy = N.math("FRACT", sep.outputs[1])
    inx = N.math("MULTIPLY", N.math("GREATER_THAN", fx, 0.22), N.math("LESS_THAN", fx, 0.78))
    iny = N.math("MULTIPLY", N.math("GREATER_THAN", fy, 0.3), N.math("LESS_THAN", fy, 0.82))
    geo = N.n("ShaderNodeNewGeometry")
    nz = N.n("ShaderNodeSeparateXYZ", Vector=geo.outputs["Normal"])
    wall = N.math("LESS_THAN", N.math("ABSOLUTE", nz.outputs[2]), 0.5)
    ground_floor = N.math("GREATER_THAN", sep.outputs[1], 1.0)
    win = N.math("MULTIPLY", N.math("MULTIPLY", inx, iny), N.math("MULTIPLY", wall, ground_floor))
    attr = N.n("ShaderNodeAttribute", _attribute_name="wall")
    roof = N.n("ShaderNodeMix", _data_type="RGBA", Factor=wall, A=(0.42, 0.42, 0.42, 1), B=attr.outputs["Color"])
    colour = N.n("ShaderNodeMix", _data_type="RGBA", Factor=win, A=roof.outputs[2], B=(0.05, 0.07, 0.09, 1))
    bsdf = N.n("ShaderNodeBsdfPrincipled", **{"Base Color": colour.outputs[2], "Roughness": 0.8})
    # Lit windows at night: about one in eight seen from kilometres away, warm.
    cell = N.n("ShaderNodeVectorMath", _operation="FLOOR", **{"0": uv.outputs["UV"]})
    rnd = N.n("ShaderNodeTexWhiteNoise", _noise_dimensions="3D", Vector=cell.outputs[0])
    lit = N.math("MULTIPLY", win, N.math("GREATER_THAN", rnd.outputs["Value"], 0.87))
    warm = N.n("ShaderNodeMix", _data_type="RGBA", Factor=rnd.outputs["Color"], A=(1.0, 0.62, 0.32, 1),
               B=(1.0, 0.82, 0.58, 1))
    glow = N.n("ShaderNodeEmission", Color=warm.outputs[2], Strength=N.math("MULTIPLY", lit, 1.6))
    finish(N, bsdf, glow)
    return m


def ground_material(mapped=False):
    """Yards of pale dusty earth and paving, patches of lawn, and streets every
    184 m (the superblocks' grid) past the mapped neighbours."""
    m = bpy.data.materials.new("city_ground")
    N = Nodes(m)
    geo = N.n("ShaderNodeNewGeometry")
    pos = N.n("ShaderNodeSeparateXYZ", Vector=geo.outputs["Position"])
    noise = N.n("ShaderNodeTexNoise", Vector=geo.outputs["Position"], Scale=0.012, Detail=4.0)
    fine = N.n("ShaderNodeTexNoise", Vector=geo.outputs["Position"], Scale=0.3, Detail=2.0)
    green = N.n("ShaderNodeMapRange", Value=noise.outputs["Fac"], **{"From Min": 0.5, "From Max": 0.62})
    yard = N.n("ShaderNodeMix", _data_type="RGBA", Factor=green.outputs[0], A=(0.52, 0.47, 0.38, 1),
               B=(0.25, 0.32, 0.15, 1))
    tone = N.n("ShaderNodeMapRange", Value=fine.outputs["Fac"], **{"To Min": 0.88, "To Max": 1.08})
    yard2 = N.n("ShaderNodeMix", _data_type="RGBA", _blend_type="MULTIPLY", Factor=1.0, A=yard.outputs[2],
                B=tone.outputs[0])

    def street(axis):
        p = N.math("ADD", pos.outputs[axis], 92.0 - CENTRE[axis] + 23.0)
        f = N.math("FRACT", N.math("DIVIDE", p, 184.0))
        return N.math("LESS_THAN", N.math("ABSOLUTE", N.math("SUBTRACT", f, 0.5)), 6.5 / 184)

    r = N.n("ShaderNodeVectorMath", _operation="DISTANCE", **{"0": geo.outputs["Position"]})
    r.inputs[1].default_value = (CENTRE[0], CENTRE[1], 0)
    beyond = N.math("GREATER_THAN", r.outputs["Value"], 1650.0 if mapped else 470.0)
    streets = N.math("MULTIPLY", N.math("MAXIMUM", street(0), street(1)), beyond)
    colour = N.n("ShaderNodeMix", _data_type="RGBA", Factor=streets, A=yard2.outputs[2], B=(0.2, 0.2, 0.21, 1))
    bsdf = N.n("ShaderNodeBsdfPrincipled", **{"Base Color": colour.outputs[2], "Roughness": 1.0})
    finish(N, bsdf)
    return m


def tree_material():
    m = bpy.data.materials.new("city_tree")
    N = Nodes(m)
    geo = N.n("ShaderNodeNewGeometry")
    noise = N.n("ShaderNodeTexNoise", Vector=geo.outputs["Position"], Scale=0.6, Detail=3.0)
    tone = N.n("ShaderNodeMapRange", Value=noise.outputs["Fac"], **{"To Min": 0.7, "To Max": 1.25})
    colour = N.n("ShaderNodeMix", _data_type="RGBA", _blend_type="MULTIPLY", Factor=1.0, A=(0.13, 0.2, 0.07, 1),
                 B=tone.outputs[0])
    bsdf = N.n("ShaderNodeBsdfPrincipled", **{"Base Color": colour.outputs[2], "Roughness": 0.9})
    finish(N, bsdf)
    return m


# ---------------------------------------------------------------- render --

def sun_direction(site):
    a = math.radians(site["sun"]["bearing"] - site["north_bearing"])
    e = math.radians(site["sun"]["elevation"])
    return np.array([math.sin(a) * math.cos(e), math.cos(a) * math.cos(e), math.sin(e)])


def light(scene, site):
    from mathutils import Vector
    data = bpy.data.lights.new("sun", "SUN")
    data.energy = SUN_STRENGTH
    data.angle = math.radians(SUN_ANGLE)
    data.color = srgb_to_linear((1.0, 0.94, 0.855)).tolist()      # #fff0da
    sun = bpy.data.objects.new("sun", data)
    scene.collection.objects.link(sun)
    sun.rotation_euler = Vector(tuple(sun_direction(site))).to_track_quat("Z", "Y").to_euler()
    w = bpy.data.worlds.new("sky")
    w.use_nodes = True
    nt = w.node_tree
    bg = nt.nodes["Background"]
    # A pale blue sky, brighter at the horizon.
    geo = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (0.42, 0.47, 0.55, 1)
    ramp.color_ramp.elements[1].color = (0.22, 0.32, 0.5, 1)
    nt.links.new(geo.outputs["Generated"], sep.inputs[0])
    nt.links.new(sep.outputs["Z"], ramp.inputs[0])
    nt.links.new(ramp.outputs[0], bg.inputs["Color"])
    bg.inputs["Strength"].default_value = 1.0
    scene.world = w
    return sun, w


def render(scene, path):
    scene.render.filepath = path
    scene.render.image_settings.file_format = "OPEN_EXR"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.color_depth = "32"
    bpy.ops.render.render(write_still=True)
    img = bpy.data.images.load(path)
    w, h = img.size
    px = np.array(img.pixels[:], np.float32).reshape(h, w, 4)
    bpy.data.images.remove(img)
    os.remove(path)
    return px


def save(rgba, path, quality=80, alpha=True):
    h, w = rgba.shape[:2]
    img = bpy.data.images.new(os.path.basename(path), w, h, alpha=alpha)
    img.colorspace_settings.name = "Non-Color"
    img.pixels = np.clip(rgba, 0, 1).astype(np.float32).ravel()
    img.filepath_raw = path
    scene = bpy.context.scene
    s = scene.render.image_settings
    s.file_format = "WEBP"
    s.color_mode = "RGBA" if alpha else "RGB"
    s.quality = quality
    img.save_render(path, scene=scene)
    print("saved", path, round(os.path.getsize(path) / 1024), "kB")


def encode(px, alpha=True):
    """Linear light -> stored values (sRGB of light x RADIANCE_SCALE); alpha
    un-premultiplied."""
    a = px[..., 3:4]
    rgb = px[..., :3] / np.maximum(a, 1e-4)
    out = np.concatenate([linear_to_srgb(rgb * RADIANCE_SCALE), a if alpha else np.ones_like(a)], -1)
    return out


def pack(px):
    """8192 x 256 -> 4096 x 512: azimuths 0..180° on top, 180..360° below (rows bottom-up)."""
    w = px.shape[1] // 2
    return np.concatenate([px[:, w:], px[:, :w]], 0)


def main():
    os.makedirs(OUT, exist_ok=True)
    cells, site, marks = load_site()
    scene = bpy.context.scene
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    use_gpu(scene)
    scene.cycles.use_denoising = True
    scene.render.film_transparent = True
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.render.resolution_percentage = 100
    rng = np.random.default_rng(77)
    keep = Keepout(site, marks)
    blocks, trees = layout(keep, rng)
    near = [b for b in blocks if b[6]]
    far = [b for b in blocks if not b[6]]
    district_file = os.path.join(ROOT, "data", "osm", "district.json")
    district = json.load(open(district_file)) if os.path.exists(district_file) else None
    if district and [district["pin"]["lat"], district["pin"]["lon"]] != cells["site"]["pin"]:
        district = None
    if district:
        near = [(*b[:6], True, b[6]) for b in district["blocks"]]
    bmat, gmat, tmat = building_material(), ground_material(bool(district)), tree_material()
    near_obj = boxes_mesh("near_blocks", near, bmat)
    far_obj = boxes_mesh("far_blocks", far, bmat)
    trees_obj = trees_mesh("trees", trees, tmat)
    ground = ground_mesh(gmat)
    sun, world = light(scene, cells["site"])
    # The mapped neighbours and the towers cast their shadows on the painted
    # ground too (building.glb, unseen by the camera).
    bpy.ops.import_scene.gltf(filepath=os.path.join(WEB, "building.glb"))
    glb = [o for o in bpy.data.objects if o.type == "MESH" and o.name not in
           ("near_blocks", "far_blocks", "trees", "city_ground")]
    for o in glb:
        o.visible_camera = False
        if o.data.materials and o.data.materials[0].name.split(".")[0] in ("asphalt", "grass", "footpath", "ground"):
            o.hide_render = True           # the viewer draws those itself

    if district:
        street_mesh(district["roads"])
    json.dump({"version": 2 if district else 1,
               "fields": "[x0,y0,x1,y1,height,wall,optional rotation degrees CCW around centre] building metres",
               "source": district["source"] if district else "generated",
               "walls": ["#%02x%02x%02x" % tuple(round(c * 255) for c in w) for w in WALLS],
               "blocks": [[round(v, 1) for v in b[:5]] + [b[5]] + list(b[7:]) for b in near]},
              open(os.path.join(OUT, "city.json"), "w"), separators=(",", ":"))

    # 1. The ground from straight above: blocks unseen (the viewer draws them), their shadows kept.
    near_obj.visible_camera = False
    cam = bpy.data.objects.new("top", bpy.data.cameras.new("top"))
    scene.collection.objects.link(cam)
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = 2 * GROUND_HALF
    cam.data.clip_end = 5000
    cam.location = (CENTRE[0], CENTRE[1], 2000)
    scene.camera = cam
    scene.render.resolution_x = scene.render.resolution_y = GROUND_SIZE // (4 if QUICK else 1)
    scene.cycles.samples = 16 if QUICK else 48 if district else 96
    scene.render.film_transparent = False
    px = render(scene, os.path.join(OUT, "_ground.exr"))
    save(encode(px, alpha=False), os.path.join(OUT, "ground.webp"), 78, alpha=False)

    if "ground-only" in sys.argv:
        return

    # 2. The panorama: everything inside the cylinder clipped away.
    near_obj.visible_camera = True
    for o in glb:
        o.hide_render = True
    for v in HAZE:
        v.outputs[0].default_value = 1.0
    pano = bpy.data.objects.new("pano", bpy.data.cameras.new("pano"))
    scene.collection.objects.link(pano)
    pano.data.type = "PANO"
    pano.data.panorama_type = "EQUIRECTANGULAR"
    pano.data.latitude_min, pano.data.latitude_max = math.radians(LAT_MIN), math.radians(LAT_MAX)
    pano.data.longitude_min, pano.data.longitude_max = -math.pi, math.pi
    pano.data.clip_start = PANO_R - 5
    pano.data.clip_end = 40000
    pano.location = (CENTRE[0], CENTRE[1], PANO_HEIGHT)
    pano.rotation_euler = (math.pi / 2, 0, -math.pi / 2)      # u = 0.5 looks east (+x), u = 0.25 north
    scene.camera = pano
    scene.render.film_transparent = True
    width = PANO_W // (4 if QUICK else 1)
    scene.render.resolution_x = width
    scene.render.resolution_y = round(width * (LAT_MAX - LAT_MIN) / 360)
    scene.cycles.samples = 16 if QUICK else 128
    px = render(scene, os.path.join(OUT, "_pano.exr"))
    save(pack(encode(px)), os.path.join(OUT, "skyline.webp"), 82)

    # 3. The same at night: only the lit windows.
    for v in NIGHT:
        v.outputs[0].default_value = 1.0
    sun.hide_render = True
    world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.0
    scene.cycles.use_denoising = False
    scene.cycles.samples = 16 if QUICK else 64
    night = render(scene, os.path.join(OUT, "_night.exr"))
    lights = np.concatenate([linear_to_srgb(night[..., :3] * RADIANCE_SCALE), np.ones_like(night[..., :1])], -1)
    save(pack(lights), os.path.join(OUT, "skyline_night.webp"), 70, alpha=False)

    meta = {
        "centre": CENTRE, "radius": PANO_R, "height": PANO_HEIGHT, "lat": [LAT_MIN, LAT_MAX],
        "top": round(PANO_HEIGHT + PANO_R * math.tan(math.radians(LAT_MAX)), 1),
        "ground": {"centre": CENTRE, "half": GROUND_HALF}, "ring": [RING_IN, RING_OUT],
        "radiance_scale": RADIANCE_SCALE,
        "note": "building metres; skyline: u = 0.5 - atan2(dy, dx) / 2pi (east at 0.5, north at 0.25), "
                "v linear in latitude; packed: u < 0.5 in the top half",
    }
    json.dump(meta, open(os.path.join(OUT, "backdrop.json"), "w"), indent=1)
    print("BACKDROP", len(near), "near blocks", len(far), "far blocks", len(trees), "trees")


main()
