"""Photoreal top-down plan renders of a typical floor of tower A (Cycles).

    node blender/plans/export_interiors.mjs          # -> blender/plans/interiors.json
    Blender --background --factory-startup --python blender/plans/render_plans.py -- [options]

Options (all optional):
    --only floor|units|polygons   render just the floor, just the unit images, or
                                  only rewrite polygons.json and check.html
    --types 2A,3B                 unit types to render (default: all nine)
    --width 2400                  floor image width, px
    --unit 1600                   unit image long side, px
    --samples 160                 floor samples (units use 3/4 of it)
    --out renders/plans           output folder

Builds the floor in a fresh scene from interiors.json: walls cut at CUT with
near-black cut tops, honey-oak herringbone through the rooms and terrazzo in
bathrooms (procedural PBR with real joints), modelled furniture with bevelled
and upholstered edges, thin dark window frames, open door leaves, the core
with lift cars and stairs. Light: a warm low sun from the south-west that gets
in only through the windows (an unseen storey above the cut, `unseen()`), plus
an even sky fill from above. Rooms the interior generator leaves bare get
dressed (`dress()`): rugs, corner plants, a hall console. Renders straight
down with an orthographic camera, north up:

    floor.png              whole floor on near-white with a faint soft shadow;
                           floor-alpha.png the same on transparency
    unit-<type>.png        each apartment alone, transparent background
    polygons.json          apartment and room outlines in image pixels
    check.html             floor.png with the outlines over it, to check alignment

Extra options for tuning: --sun 9 --sky 0.85 --elev 30 (sun strength, sky
strength, sun elevation in degrees), --crop x0,y0,x1,y1 (a close-up only).

Everything is in building metres: x east, y north, z up, floor top at z = 0.
"""

import json
import math
import os
import random
import sys
import time

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector
from mathutils import noise as mnoise

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
opts = {}
for i in range(0, len(argv) - 1, 2):
    opts[argv[i].lstrip("-")] = argv[i + 1]
ONLY = opts.get("only", "all")
TYPES = opts["types"].split(",") if "types" in opts else None
FLOOR_W = int(opts.get("width", 2400))
UNIT_LONG = int(opts.get("unit", 1600))
SAMPLES = int(opts.get("samples", 160))
OUT = os.path.abspath(os.path.join(ROOT, opts.get("out", "renders/plans")))
DATA = json.load(open(os.path.join(HERE, "interiors.json")))
os.makedirs(OUT, exist_ok=True)

CUT = 1.3            # section height: walls and anything taller are cut here
CAP = 0.014          # thickness of the dark cut face on top of a wall
BG = (0.98, 0.98, 0.98)      # near-white behind floor.png (display values)
CEIL = 2.75          # the storey height: an unseen ceiling and upper walls let the sun in only by the windows

rng = random.Random(7)

# =============================================================================
# scene
# =============================================================================

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
try:
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    for d in prefs.devices:
        d.use = d.type != "CPU"
    scene.cycles.device = "GPU"
except Exception as err:
    print("PLANS cpu render:", err)
cy = scene.cycles
cy.samples = SAMPLES
cy.use_adaptive_sampling = True
cy.adaptive_threshold = 0.015
cy.use_denoising = True
cy.denoiser = "OPENIMAGEDENOISE"
try:
    cy.denoising_use_gpu = True
except AttributeError:
    pass
cy.max_bounces = 8
cy.diffuse_bounces = 4
cy.glossy_bounces = 3
cy.transmission_bounces = 6
cy.transparent_max_bounces = 8
cy.sample_clamp_indirect = 6.0
cy.caustics_reflective = False
cy.caustics_refractive = False
cy.blur_glossy = 1.0
scene.render.film_transparent = True
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA"
scene.render.image_settings.color_depth = "8"
scene.render.resolution_percentage = 100
scene.view_settings.view_transform = "AgX"
try:
    scene.view_settings.look = "AgX - Medium High Contrast"
except TypeError:
    pass
scene.view_settings.exposure = 0.0

# =============================================================================
# shader-node helpers
# =============================================================================


class NB:
    """Small node builder: math on sockets or constants."""

    def __init__(self, mat):
        self.nt = mat.node_tree
        self.nt.nodes.clear()
        self.out = self.nt.nodes.new("ShaderNodeOutputMaterial")

    def node(self, kind, inputs=None, **props):
        n = self.nt.nodes.new(kind)
        for k, v in props.items():
            setattr(n, k, v)
        for k, v in (inputs or {}).items():
            self.set(n.inputs[k], v)
        return n

    def set(self, sock, v):
        if isinstance(v, bpy.types.NodeSocket):
            self.nt.links.new(v, sock)
        elif isinstance(v, bpy.types.Node):
            self.nt.links.new(v.outputs[0], sock)
        else:
            sock.default_value = v

    def math(self, op, a, b=0.0, c=0.0, clamp=False):
        n = self.nt.nodes.new("ShaderNodeMath")
        n.operation = op
        n.use_clamp = clamp
        for i, v in enumerate((a, b, c)):
            self.set(n.inputs[i], v)
        return n.outputs[0]

    def add(self, a, b): return self.math("ADD", a, b)
    def mul(self, a, b): return self.math("MULTIPLY", a, b)
    def sub(self, a, b): return self.math("SUBTRACT", a, b)
    def div(self, a, b): return self.math("DIVIDE", a, b)
    def floor(self, a): return self.math("FLOOR", a)
    def fract(self, a): return self.math("FRACT", a)
    def min(self, a, b): return self.math("MINIMUM", a, b)
    def max(self, a, b): return self.math("MAXIMUM", a, b)

    def xyz(self, x, y, z=0.0):
        n = self.node("ShaderNodeCombineXYZ")
        for i, v in enumerate((x, y, z)):
            self.set(n.inputs[i], v)
        return n.outputs[0]

    def world_xy(self):
        geo = self.node("ShaderNodeNewGeometry")
        sep = self.node("ShaderNodeSeparateXYZ")
        self.set(sep.inputs[0], geo.outputs["Position"])
        return sep.outputs[0], sep.outputs[1], sep.outputs[2]

    def object_xyz(self):
        tc = self.node("ShaderNodeTexCoord")
        sep = self.node("ShaderNodeSeparateXYZ")
        self.set(sep.inputs[0], tc.outputs["Object"])
        return sep.outputs[0], sep.outputs[1], sep.outputs[2]

    def rand(self, x, y, seed=0.0):
        """A value in 0..1 per integer cell (x, y)."""
        n = self.node("ShaderNodeTexWhiteNoise", noise_dimensions="3D")
        self.set(n.inputs["Vector"], self.xyz(x, y, seed))
        return n.outputs["Value"]

    def noise(self, vec, scale=1.0, detail=4.0, rough=0.55, dims="3D"):
        n = self.node("ShaderNodeTexNoise", noise_dimensions=dims)
        self.set(n.inputs["Vector"], vec)
        n.inputs["Scale"].default_value = scale
        n.inputs["Detail"].default_value = detail
        n.inputs["Roughness"].default_value = rough
        return n.outputs["Fac"]

    def ramp(self, fac, stops):
        n = self.node("ShaderNodeValToRGB")
        cr = n.color_ramp
        while len(cr.elements) > len(stops):
            cr.elements.remove(cr.elements[-1])
        while len(cr.elements) < len(stops):
            cr.elements.new(0.5)
        for e, (p, col) in zip(cr.elements, stops):
            e.position = p
            e.color = (*srgb(col), 1.0)
        self.set(n.inputs[0], fac)
        return n.outputs["Color"]

    def mix_color(self, fac, a, b, blend="MIX"):
        n = self.node("ShaderNodeMix", data_type="RGBA", blend_type=blend)
        self.set(n.inputs[0], fac)
        self.set(n.inputs[6], a)
        self.set(n.inputs[7], b)
        return n.outputs[2]

    def scale_color(self, col, f):
        """col * f (f a socket or number), via a multiply mix."""
        n = self.node("ShaderNodeMix", data_type="RGBA", blend_type="MULTIPLY")
        n.inputs[0].default_value = 1.0
        self.set(n.inputs[6], col)
        self.set(n.inputs[7], self.xyz(f, f, f))
        return n.outputs[2]

    def smooth(self, v, a, b):
        """0 at v <= a rising smoothly to 1 at v >= b."""
        n = self.node("ShaderNodeMapRange", interpolation_type="SMOOTHSTEP")
        self.set(n.inputs["Value"], v)
        n.inputs["From Min"].default_value = a
        n.inputs["From Max"].default_value = b
        return n.outputs["Result"]

    def bump(self, height, strength=0.3, distance=0.002, normal=None):
        n = self.node("ShaderNodeBump")
        n.inputs["Strength"].default_value = strength
        n.inputs["Distance"].default_value = distance
        self.set(n.inputs["Height"], height)
        if normal is not None:
            self.set(n.inputs["Normal"], normal)
        return n.outputs["Normal"]

    def bsdf(self, color, rough=0.5, **kw):
        p = self.node("ShaderNodeBsdfPrincipled")
        self.set(p.inputs["Base Color"], color)
        self.set(p.inputs["Roughness"], rough)
        names = {"metal": "Metallic", "normal": "Normal", "sheen": "Sheen Weight", "sheen_rough": "Sheen Roughness",
                 "coat": "Coat Weight", "coat_rough": "Coat Roughness", "trans": "Transmission Weight",
                 "ior": "IOR", "spec": "Specular IOR Level", "sss": "Subsurface Weight", "alpha": "Alpha"}
        for k, v in kw.items():
            self.set(p.inputs[names[k]], v)
        self.set(self.out.inputs["Surface"], p)
        return p


def srgb(hexcol):
    """'#rrggbb' -> linear RGB."""
    h = hexcol.lstrip("#")
    out = []
    for i in (0, 2, 4):
        c = int(h[i:i + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return tuple(out)


def rgba(hexcol):
    return (*srgb(hexcol), 1.0)


MATS = {}


def material(name):
    """The named material, built on first use."""
    if name in MATS:
        return MATS[name]
    m = bpy.data.materials.new(name)
    b = NB(m)
    BUILDERS[name.split(":")[0]](b, *name.split(":")[1:])
    MATS[name] = m
    return m


# ----------------------------------------------------------------- floors ---

def tiled(b, x, y, sx, sy, stagger, seed=0.0):
    """Running-bond tiling of sx x sy pieces: per-piece random 0..1, distance to
    the nearest joint in metres, and the piece's local coordinates."""
    rows = b.floor(b.div(y, sy))
    shift = b.mul(b.rand(rows, 0.0, seed + 3.0), stagger)
    xs = b.add(b.div(x, sx), shift)
    cols = b.floor(xs)
    fx = b.sub(xs, cols)
    fy = b.sub(b.div(y, sy), rows)
    dx = b.mul(b.min(fx, b.sub(1.0, fx)), sx)
    dy = b.mul(b.min(fy, b.sub(1.0, fy)), sy)
    return b.rand(cols, rows, seed), b.min(dx, dy), fx, fy


def herringbone(b, x, y, w=0.1, n=6):
    """Herringbone of w x n*w planks at 45 degrees: per-plank random, distance to
    the nearest joint (m), and position along / across the plank (m). The planks
    are H(i) = [i, i+n] x [i, i+1] and V(i) = [i, i+1] x [i+1, i+1+n] in plank
    widths, repeated by (n, -n); a point lies in band j0 or j0 - 1."""
    k = 1 / (math.sqrt(2) * w)
    px = b.mul(b.add(x, y), k)
    py = b.mul(b.sub(y, x), k)
    j0 = b.floor(b.div(b.add(b.sub(px, py), n + 1), 2 * n))

    def candidate(j):
        qx = b.sub(px, b.mul(j, n))
        qy = b.add(py, b.mul(j, n))
        fy, fx = b.floor(qy), b.floor(qx)
        th, tv = b.sub(qx, fy), b.sub(qy, fx)
        in_h = b.mul(b.sub(1.0, b.math("LESS_THAN", th, 0.0)), b.math("LESS_THAN", th, n))
        in_v = b.mul(b.sub(1.0, b.math("LESS_THAN", tv, 1.0)), b.math("LESS_THAN", tv, n + 1))
        def pick(hv, vv): return b.add(b.mul(in_h, hv), b.mul(b.sub(1.0, in_h), vv))
        a = pick(th, b.sub(tv, 1.0))
        c = pick(b.sub(qy, fy), b.sub(qx, fx))
        idx = pick(fy, fx)
        return b.max(in_h, in_v), in_h, a, c, idx, j

    c0 = candidate(j0)
    c1 = candidate(b.sub(j0, 1.0))
    sel = c0[0]
    def choose(i): return b.add(b.mul(sel, c0[i]), b.mul(b.sub(1.0, sel), c1[i]))
    is_h, a, c, idx, j = choose(1), choose(2), choose(3), choose(4), choose(5)
    r = b.rand(b.add(b.mul(j, 7.0), idx), is_h, 2.0)
    d = b.mul(b.min(b.min(a, b.sub(n, a)), b.min(c, b.sub(1.0, c))), w)
    return r, d, b.mul(a, w), b.mul(c, w)


def floor_oak(b, axis="x", pattern="plank"):
    x, y, _ = b.world_xy()
    if axis == "y":
        x, y = y, x
    if pattern == "herring":
        r, d, along, across = herringbone(b, x, y)
    else:
        r, d, fx, fy = tiled(b, x, y, 1.6, 0.19, 1.0, 1.0)
        along, across = x, y
    # grain runs along each plank, shifted per plank so boards differ
    gv = b.xyz(b.add(b.mul(along, 0.9), b.mul(r, 37.0)), b.mul(across, 26.0), b.mul(r, 11.0))
    grain = b.noise(gv, 1.6, 6.0, 0.62)
    fine = b.noise(b.xyz(b.add(b.mul(along, 3.0), b.mul(r, 17.0)), b.mul(across, 240.0), r), 1.0, 2.0, 0.5)
    col = b.ramp(b.add(b.mul(grain, 0.8), b.mul(fine, 0.2)),
                 [(0.0, "#ad8150"), (0.45, "#c79b68"), (0.7, "#d4ab79"), (1.0, "#bd915c")])
    r2 = b.math("POWER", r, 1.6)
    col = b.scale_color(col, b.add(0.8, b.mul(r2, 0.36)))
    joint = b.sub(1.0, b.smooth(d, 0.0008, 0.0035))
    col = b.mix_color(b.mul(joint, 0.7), col, rgba("#5a4430"))
    rough = b.add(0.38, b.mul(b.add(fine, r), 0.12))
    nrm = b.bump(b.add(b.mul(joint, -1.0), b.mul(fine, 0.15)), 0.35, 0.002)
    b.bsdf(col, rough, normal=nrm, coat=0.15, coat_rough=0.25)


def floor_stone(b, size="0.6"):
    s = float(size)
    x, y, _ = b.world_xy()
    r, d, fx, fy = tiled(b, x, y, s * 2, s, 0.5, 5.0)     # 1.2 x 0.6 large format, half bond
    v = b.xyz(b.add(x, b.mul(r, 40.0)), y, b.mul(r, 9.0))
    mott = b.noise(v, 2.2, 8.0, 0.62)
    vein = b.noise(b.xyz(b.mul(x, 0.4), b.mul(y, 1.6), r), 3.0, 10.0, 0.7)
    col = b.ramp(b.add(b.mul(mott, 0.75), b.mul(vein, 0.25)),
                 [(0.25, "#cbc2b4"), (0.5, "#dbd3c6"), (0.75, "#e6e0d5")])
    col = b.scale_color(col, b.add(0.95, b.mul(r, 0.08)))
    joint = b.sub(1.0, b.smooth(d, 0.0012, 0.003))
    col = b.mix_color(b.mul(joint, 0.75), col, rgba("#8f877b"))
    nrm = b.bump(b.mul(joint, -1.0), 0.4, 0.002)
    b.bsdf(col, b.add(0.22, b.mul(mott, 0.15)), normal=nrm)


def floor_ceramic(b):
    x, y, _ = b.world_xy()
    r, d, fx, fy = tiled(b, x, y, 0.6, 0.3, 0.0, 9.0)
    mott = b.noise(b.xyz(x, y, r), 18.0, 3.0, 0.5)
    col = b.ramp(b.add(b.mul(mott, 0.5), b.mul(r, 0.5)), [(0.0, "#b3ab9f"), (1.0, "#c2bbb0")])
    joint = b.sub(1.0, b.smooth(d, 0.0012, 0.0028))
    col = b.mix_color(b.mul(joint, 0.85), col, rgba("#ddd8cf"))
    nrm = b.bump(b.mul(joint, -1.0), 0.5, 0.002)
    b.bsdf(col, b.add(0.12, b.mul(joint, 0.6)), normal=nrm, coat=0.3, coat_rough=0.08)


def floor_deck(b, axis="x"):
    x, y, _ = b.world_xy()
    if axis == "y":
        x, y = y, x
    r, d, fx, fy = tiled(b, x, y, 2.1, 0.145, 0.62, 13.0)
    grain = b.noise(b.xyz(b.add(b.mul(x, 0.8), b.mul(r, 30.0)), b.mul(y, 30.0), r), 2.0, 6.0, 0.6)
    col = b.ramp(grain, [(0.2, "#8a7259"), (0.55, "#a38a6d"), (0.85, "#b39c7f")])
    col = b.scale_color(col, b.add(0.86, b.mul(r, 0.24)))
    joint = b.sub(1.0, b.smooth(d, 0.003, 0.0055))
    col = b.mix_color(joint, col, rgba("#2a241e"))
    nrm = b.bump(b.add(b.mul(joint, -1.0), b.mul(grain, 0.2)), 0.5, 0.003)
    b.bsdf(col, 0.7, normal=nrm)


def floor_concrete(b, tone="#c9c6c0"):
    x, y, _ = b.world_xy()
    v = b.xyz(x, y, 0.0)
    m1 = b.noise(v, 0.8, 6.0, 0.6)
    m2 = b.noise(v, 9.0, 4.0, 0.6)
    col = b.scale_color(b.ramp(b.add(b.mul(m1, 0.7), b.mul(m2, 0.3)),
                               [(0.3, "#aeadaa"), (0.7, "#c4c3bf")]), 1.0)
    r, d, fx, fy = tiled(b, x, y, 1.2, 1.2, 0.0, 21.0)     # saw-cut panels
    joint = b.sub(1.0, b.smooth(d, 0.001, 0.0025))
    col = b.mix_color(b.mul(joint, 0.5), col, rgba("#8f8b84"))
    b.bsdf(col, b.add(0.35, b.mul(m2, 0.2)), normal=b.bump(b.mul(joint, -1.0), 0.3, 0.002))


def floor_terrazzo(b):
    """Light terrazzo in 0.6 m slabs: stone chips in a pale matrix."""
    x, y, _ = b.world_xy()
    v = b.xyz(x, y, 0.0)
    vor = b.node("ShaderNodeTexVoronoi", feature="F1")
    b.set(vor.inputs["Vector"], v)
    vor.inputs["Scale"].default_value = 70.0
    chip = b.smooth(vor.outputs["Distance"], 0.32, 0.22)
    tone = vor.outputs["Color"]
    base = b.scale_color(rgba("#efebe4"), b.add(0.97, b.mul(b.noise(v, 4.0, 3.0, 0.5), 0.05)))
    chipcol = b.mix_color(0.5, tone, rgba("#a49c90"), "MIX")
    sel = b.mul(chip, b.math("GREATER_THAN", b.noise(b.xyz(b.mul(x, 9.0), b.mul(y, 9.0), 0.0), 8.0, 1.0, 0.5), 0.45))
    col = b.mix_color(b.mul(sel, 0.8), base, b.mix_color(0.6, chipcol, rgba("#cfc8bc")))
    r, d, fx, fy = tiled(b, x, y, 0.6, 0.6, 0.0, 41.0)
    joint = b.sub(1.0, b.smooth(d, 0.0008, 0.002))
    col = b.mix_color(b.mul(joint, 0.6), col, rgba("#b9b2a6"))
    b.bsdf(col, 0.25, normal=b.bump(b.mul(joint, -1.0), 0.3, 0.002), coat=0.25, coat_rough=0.1)


def floor_corridor(b):
    """Light speckled concrete."""
    x, y, _ = b.world_xy()
    v = b.xyz(x, y, 0.0)
    m1 = b.noise(v, 0.7, 6.0, 0.6)
    spk = b.math("GREATER_THAN", b.noise(v, 140.0, 2.0, 0.5), 0.66)
    spk2 = b.math("LESS_THAN", b.noise(b.xyz(y, x, 3.0), 160.0, 2.0, 0.5), 0.33)
    col = b.ramp(m1, [(0.3, "#d3d1cc"), (0.7, "#dfddd8")])
    col = b.mix_color(b.mul(spk, 0.5), col, rgba("#8f8b85"))
    col = b.mix_color(b.mul(spk2, 0.6), col, rgba("#f4f3f0"))
    r, d, fx, fy = tiled(b, x, y, 2.4, 2.4, 0.0, 21.0)
    joint = b.sub(1.0, b.smooth(d, 0.001, 0.0025))
    col = b.mix_color(b.mul(joint, 0.35), col, rgba("#9b978f"))
    b.bsdf(col, b.add(0.4, b.mul(m1, 0.15)), normal=b.bump(b.mul(joint, -1.0), 0.3, 0.002))


def glow(b, hexcol="ffd9a8", strength="6"):
    em = b.node("ShaderNodeEmission")
    em.inputs["Color"].default_value = rgba("#" + hexcol)
    em.inputs["Strength"].default_value = float(strength)
    b.set(b.out.inputs["Surface"], em)


def shade(b, hexcol="efe6d6"):
    """A lit lamp shade: fabric with a warm glow coming through."""
    p = b.bsdf(rgba("#" + hexcol), 0.8, sheen=0.4)
    p.inputs["Emission Color"].default_value = rgba("#ffcf8f")
    p.inputs["Emission Strength"].default_value = 1.6


def floor_pavers(b):
    x, y, _ = b.world_xy()
    r, d, fx, fy = tiled(b, x, y, 0.6, 0.6, 0.0, 31.0)
    m = b.noise(b.xyz(x, y, r), 6.0, 5.0, 0.6)
    col = b.ramp(b.add(b.mul(m, 0.6), b.mul(r, 0.4)), [(0.0, "#cdc9c1"), (1.0, "#dedad3")])
    joint = b.sub(1.0, b.smooth(d, 0.0015, 0.0035))
    col = b.mix_color(b.mul(joint, 0.6), col, rgba("#9a958d"))
    b.bsdf(col, 0.85, normal=b.bump(b.mul(joint, -1.0), 0.6, 0.003))


# ----------------------------------------------------------------- solids ---

def plain(b, hexcol, rough="0.5", metal="0", coat="0"):
    b.bsdf(rgba("#" + hexcol), float(rough), metal=float(metal), coat=float(coat), coat_rough=0.05)


def plaster(b):
    x, y, z = b.world_xy()
    n = b.noise(b.xyz(x, y, z), 40.0, 3.0, 0.5)
    b.bsdf(b.scale_color(rgba("#f6f4f0"), b.add(0.97, b.mul(n, 0.04))), 0.92)


def cap(b):
    x, y, _ = b.world_xy()
    n = b.noise(b.xyz(x, y, 0.0), 30.0, 3.0, 0.5)
    b.bsdf(b.scale_color(rgba("#222224"), b.add(0.94, b.mul(n, 0.1))), 0.95)


def glass(b, tint="d7e8ea"):
    b.bsdf(rgba("#" + tint), 0.02, trans=1.0, ior=1.45)


def wood(b, tone="oak"):
    x, y, z = b.object_xyz()
    grain = b.noise(b.xyz(b.mul(x, 1.2), b.mul(y, 30.0), b.mul(z, 30.0)), 1.5, 6.0, 0.62)
    ring = b.noise(b.xyz(b.mul(x, 0.3), b.mul(y, 8.0), b.mul(z, 8.0)), 2.0, 2.0, 0.5)
    stops = {
        "oak": [(0.0, "#a9794e"), (0.5, "#c69768"), (1.0, "#d6ad80")],
        "light": [(0.0, "#c9a57f"), (0.5, "#dcbd98"), (1.0, "#e8cfae")],
        "walnut": [(0.0, "#4a3223"), (0.5, "#654430"), (1.0, "#7b5639")],
        "ash": [(0.0, "#bfb3a2"), (0.5, "#d3c8b8"), (1.0, "#e2d9cb")],
    }[tone]
    col = b.ramp(b.add(b.mul(grain, 0.75), b.mul(ring, 0.25)), stops)
    b.bsdf(col, b.add(0.42, b.mul(grain, 0.15)), normal=b.bump(grain, 0.08, 0.002), coat=0.2, coat_rough=0.3)


def fabric(b, hexcol, sheen="0.6"):
    x, y, z = b.object_xyz()
    v = b.xyz(x, y, z)
    weave = b.noise(v, 260.0, 2.0, 0.5)
    mott = b.noise(v, 5.0, 3.0, 0.5)
    col = b.scale_color(rgba("#" + hexcol), b.add(0.93, b.mul(mott, 0.12)))
    b.bsdf(col, 0.88, sheen=float(sheen), sheen_rough=0.4, normal=b.bump(weave, 0.18, 0.001))


def knit(b, hexcol):
    """A chunky knit throw: ribs along local x."""
    x, y, z = b.object_xyz()
    rib = b.math("SINE", b.mul(y, 140.0))
    n = b.noise(b.xyz(x, y, z), 60.0, 2.0, 0.5)
    h = b.add(b.mul(rib, 0.6), b.mul(n, 0.4))
    col = b.scale_color(rgba("#" + hexcol), b.add(0.9, b.mul(h, 0.08)))
    b.bsdf(col, 0.95, sheen=0.8, sheen_rough=0.5, normal=b.bump(h, 0.45, 0.003))


def rug(b, field="d9cfc0", border="8c7a64"):
    tc = b.node("ShaderNodeTexCoord")
    sep = b.node("ShaderNodeSeparateXYZ")
    b.set(sep.inputs[0], tc.outputs["Generated"])
    gx, gy = sep.outputs[0], sep.outputs[1]
    ex = b.min(gx, b.sub(1.0, gx))
    ey = b.min(gy, b.sub(1.0, gy))
    e = b.min(ex, b.mul(ey, 1.6))
    band = b.mul(b.smooth(e, 0.035, 0.04), b.sub(1.0, b.smooth(e, 0.06, 0.065)))
    x, y, z = b.object_xyz()
    pile = b.noise(b.xyz(x, y, z), 180.0, 3.0, 0.6)
    mott = b.noise(b.xyz(x, y, z), 3.0, 4.0, 0.6)
    col = b.mix_color(band, rgba("#" + field), rgba("#" + border))
    col = b.scale_color(col, b.add(0.9, b.add(b.mul(pile, 0.12), b.mul(mott, 0.06))))
    b.bsdf(col, 0.97, sheen=1.0, sheen_rough=0.6, normal=b.bump(pile, 0.5, 0.002))


def ceramic(b):
    b.bsdf(rgba("#f7f7f5"), 0.12, coat=0.6, coat_rough=0.03, spec=0.6)


def steel(b, rough="0.28"):
    x, y, z = b.object_xyz()
    brush = b.noise(b.xyz(b.mul(x, 2.0), b.mul(y, 400.0), z), 1.0, 2.0, 0.5)
    b.bsdf(rgba("#c9ccce"), b.add(float(rough), b.mul(brush, 0.1)), metal=1.0)


def quartz(b, hexcol="ebe7e0"):
    x, y, z = b.world_xy()
    spk = b.noise(b.xyz(x, y, z), 400.0, 1.0, 0.5)
    vein = b.noise(b.xyz(x, b.mul(y, 0.5), z), 2.0, 12.0, 0.7)
    col = b.scale_color(rgba("#" + hexcol), b.add(0.94, b.add(b.mul(spk, 0.05), b.mul(vein, 0.04))))
    b.bsdf(col, 0.18, coat=0.3, coat_rough=0.05)


def leaf(b, hexcol="2f4a24"):
    x, y, z = b.object_xyz()
    n = b.noise(b.xyz(x, y, z), 6.0, 3.0, 0.5)
    col = b.ramp(n, [(0.2, "#" + hexcol), (0.8, "#4d6b35")])
    b.bsdf(col, 0.45, sss=0.15, coat=0.2, coat_rough=0.2)


def water(b):
    b.bsdf(rgba("#dfeff3"), 0.02, trans=1.0, ior=1.33)


BUILDERS = {
    "oakfloor": floor_oak, "stone": floor_stone, "ceramicfloor": floor_ceramic, "deck": floor_deck,
    "concrete": floor_concrete, "pavers": floor_pavers, "terrazzo": floor_terrazzo, "corridor": floor_corridor,
    "glow": glow, "shade": shade,
    "plain": plain, "plaster": plaster, "cap": cap, "glass": glass, "wood": wood, "fabric": fabric,
    "knit": knit, "rug": rug, "ceramic": ceramic, "steel": steel, "quartz": quartz, "leaf": leaf, "water": water,
}

# =============================================================================
# geometry helpers
# =============================================================================

COLL = {}
current = None   # collection new objects go into


def collection(name):
    if name not in COLL:
        c = bpy.data.collections.new(name)
        scene.collection.children.link(c)
        COLL[name] = c
    return COLL[name]


def link(obj):
    current.objects.link(obj)
    return obj


def mesh_object(name, bm, mat, smooth=False):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    if smooth:
        me.shade_smooth()
    me.materials.append(material(mat) if isinstance(mat, str) else mat)
    return link(bpy.data.objects.new(name, me))


def cube_bm(sx, sy, sz):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(sx, sy, sz), verts=bm.verts)
    return bm


def finish(obj, bevel=0.0, segments=2, soft=False, subsurf=0):
    """Bevel (and for upholstery round off) an object's edges."""
    if bevel > 0:
        m = obj.modifiers.new("bevel", "BEVEL")
        m.width = bevel
        m.segments = segments
        m.limit_method = "ANGLE"
        m.angle_limit = math.radians(40)
        if not soft and not subsurf:
            m.harden_normals = True
        obj.data.shade_smooth()
    if soft or subsurf:
        s = obj.modifiers.new("soft", "SUBSURF")
        s.levels = s.render_levels = subsurf or 2
        obj.data.shade_smooth()
    return obj


def box(mat, x0, y0, z0, x1, y1, z1, bevel=0.0, name="box", **kw):
    """An axis-aligned box in world metres."""
    bm = cube_bm(x1 - x0, y1 - y0, z1 - z0)
    o = mesh_object(name, bm, mat)
    o.location = ((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)
    return finish(o, bevel, **kw)


class Frame:
    """An item's frame (interior.ts): u along its back, v out from the wall, z up."""

    def __init__(self, at, facing):
        fx, fy = {"S": (0, -1), "N": (0, 1), "W": (-1, 0), "E": (1, 0)}[facing]
        self.at = Vector((at[0], at[1], 0.0))
        self.theta = math.atan2(-fx, fy)
        self.rot = Matrix.Rotation(self.theta, 4, "Z")

    def place(self, obj, u, v, z, rot=(0.0, 0.0, 0.0)):
        obj.matrix_world = (Matrix.Translation(self.at) @ self.rot @ Matrix.Translation((u, v, z))
                            @ Euler(rot).to_matrix().to_4x4())
        return obj

    def point(self, u, v):
        p = self.at + self.rot @ Vector((u, v, 0.0))
        return p.x, p.y


def part(fr, mat, u0, v0, z0, u1, v1, z1, bevel=0.006, rot=(0, 0, 0), name="part", **kw):
    """A box u0..u1 x v0..v1 x z0..z1 in the item's frame."""
    bm = cube_bm(abs(u1 - u0), abs(v1 - v0), abs(z1 - z0))
    o = mesh_object(name, bm, mat)
    fr.place(o, (u0 + u1) / 2, (v0 + v1) / 2, (z0 + z1) / 2, rot)
    return finish(o, bevel, **kw)


def soft(fr, mat, u0, v0, z0, u1, v1, z1, r=0.04, rot=(0, 0, 0), puff=0.0, wrinkle=0.0, seed=0, name="soft"):
    """Upholstery: a box with rounded edges, subdivided smooth; `puff` swells
    the top, `wrinkle` folds it (duvets, throws)."""
    sx, sy, sz = abs(u1 - u0), abs(v1 - v0), abs(z1 - z0)
    bm = cube_bm(sx, sy, sz)
    if puff or wrinkle:
        cuts = 12 if wrinkle else 3
        bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=cuts, use_grid_fill=True)
        off = Vector((seed * 1.37, seed * 0.71, 0.0))
        for vtx in bm.verts:
            if vtx.co.z > 0:
                k = (1 - (2 * vtx.co.x / sx) ** 2) * (1 - (2 * vtx.co.y / sy) ** 2)
                vtx.co.z += puff * max(0.0, k)
                if wrinkle:
                    p = Vector((vtx.co.x * 2.2, vtx.co.y * 5.0, 0.0)) + off
                    vtx.co.z += wrinkle * (mnoise.noise(p) + 0.5 * mnoise.noise(p * 2.3))
    o = mesh_object(name, bm, mat)
    fr.place(o, (u0 + u1) / 2, (v0 + v1) / 2, (z0 + z1) / 2, rot)
    return finish(o, min(r, 0.45 * min(sx, sy, sz)), segments=2, soft=True)


def cyl(fr, mat, u, v, z0, z1, r, seg=40, bevel=0.003, name="cyl", r_top=None, **kw):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r, radius2=r if r_top is None else r_top,
                          depth=z1 - z0)
    o = mesh_object(name, bm, mat)
    fr.place(o, u, v, (z0 + z1) / 2)
    return finish(o, bevel, **kw)


def basin(fr, mat, u0, v0, u1, v1, z0, z1, rim, depth, shape=5.0, flat=0.6, outer=40.0, name="basin"):
    """A block with a smooth bowl sunk in its top (bath, sink, washbasin, shower
    tray): rings of a superellipse (exponent `shape`; large = squarer) from the
    block's outline down into the bowl; `flat` is the bottom's size against the
    opening."""
    N = 64
    a, b_ = (u1 - u0) / 2, (v1 - v0) / 2

    def ring(ha, hb, p, z):
        pts = []
        for k in range(N):
            t = 2 * math.pi * (k + 0.5) / N
            c, s_ = math.cos(t), math.sin(t)
            pts.append((ha * math.copysign(abs(c) ** (2 / p), c), hb * math.copysign(abs(s_) ** (2 / p), s_), z))
        return pts

    zc = (z1 - z0) / 2
    rings = [ring(a * (0.94 if outer < 10 else 1), b_ * (0.94 if outer < 10 else 1), outer, -zc), ring(a, b_, outer, zc), ring(a - rim, b_ - rim, shape, zc)]
    K = 6
    for k in range(1, K + 1):
        t = k / K
        f = 1 - (1 - flat) * (1 - math.cos(t * math.pi / 2)) ** 0.8
        rings.append(ring((a - rim) * f, (b_ - rim) * f, max(2.2, shape * (1 - 0.3 * t)), zc - depth * math.sin(t * math.pi / 2)))
    bm = bmesh.new()
    vs = [[bm.verts.new(p) for p in rg] for rg in rings]
    faces = []
    for i in range(len(vs) - 1):
        for k in range(N):
            f = bm.faces.new((vs[i][k], vs[i][(k + 1) % N], vs[i + 1][(k + 1) % N], vs[i + 1][k]))
            f.smooth = i >= 2 or outer < 10
            faces.append(f)
    bm.faces.new(list(reversed(vs[0])))                      # underside
    bottom = bm.faces.new(vs[-1])
    bottom.smooth = True
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    o = mesh_object(name, bm, mat)
    fr.place(o, (u0 + u1) / 2, (v0 + v1) / 2, (z0 + z1) / 2)
    return o


def oval(fr, mat, cu, cv, ha, hb, z0, z1, p=2.4, egg=0.0, bevel=0.012, name="oval"):
    """A prism on a superellipse (half sizes ha along u, hb along v), narrowed
    towards +v by `egg` (a toilet's bowl), with rounded top edges."""
    N = 48
    bm = bmesh.new()
    rings = []
    for z in (z0 - (z0 + z1) / 2, z1 - (z0 + z1) / 2):
        rg = []
        for k in range(N):
            t = 2 * math.pi * (k + 0.5) / N
            c, s_ = math.cos(t), math.sin(t)
            y = hb * math.copysign(abs(s_) ** (2 / p), s_)
            x = ha * math.copysign(abs(c) ** (2 / p), c) * (1 - egg * (y / hb + 1) / 2)
            rg.append(bm.verts.new((x, y, z)))
        rings.append(rg)
    for k in range(N):
        bm.faces.new((rings[0][k], rings[0][(k + 1) % N], rings[1][(k + 1) % N], rings[1][k]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    o = mesh_object(name, bm, mat)
    fr.place(o, cu, cv, (z0 + z1) / 2)
    return finish(o, bevel, segments=3)


def foliage(fr, u, v, z, radius, n, leaf_len, leaf_w, seed, mat="leaf", droop=0.25, rise=(0.25, 1.1)):
    """A rosette of curved leaves with a raised midrib, as one mesh."""
    rr = random.Random(seed)
    bm = bmesh.new()
    for i in range(n):
        a = rr.uniform(0, 2 * math.pi)
        tilt = rr.uniform(*rise)
        L = leaf_len * rr.uniform(0.6, 1.0)
        W = leaf_w * rr.uniform(0.7, 1.1)
        base_r = rr.uniform(0.0, radius * 0.35)
        h0 = z + rr.uniform(0.0, 0.25) * leaf_len
        d = Vector((math.cos(a), math.sin(a), 0.0))
        p = Vector((-d.y, d.x, 0.0))
        rows = []
        for k in range(7):
            s = k / 6
            w = W * (math.sin(math.pi * min(s * 1.05, 1.0)) ** 0.7) * 0.5
            c = d * (base_r + L * s * math.cos(tilt)) + Vector((0, 0, h0 + L * s * math.sin(tilt) - droop * L * s * s))
            rows.append([bm.verts.new(c - p * w), bm.verts.new(c + Vector((0, 0, w * 0.35))), bm.verts.new(c + p * w)])
        for k in range(6):
            for j in range(2):
                bm.faces.new((rows[k][j], rows[k][j + 1], rows[k + 1][j + 1], rows[k + 1][j]))
    o = mesh_object("foliage", bm, mat, smooth=True)
    fr.place(o, u, v, 0.0)
    s = o.modifiers.new("soft", "SUBSURF")
    s.levels = s.render_levels = 1
    return o


# =============================================================================
# walls, doors
# =============================================================================

T = {"outer": 0.25, "inner": 0.12, "window": 0.25, "glazing": 0.12, "railing": 0.06}
FRAME = "plain:2a2b2e:0.45:0.3"


def unseen(obj):
    """Only the sun sees it: the storey above the cut (upper walls, lintels,
    ceiling), so sunlight reaches the rooms only through the windows."""
    obj.visible_camera = obj.visible_diffuse = obj.visible_glossy = False
    obj.visible_transmission = obj.visible_volume_scatter = False
    return obj


def no_shadow(obj):
    obj.visible_shadow = False
    return obj


def slab(a, b, t, z0, z1, extend):
    horizontal = abs(a[1] - b[1]) < 1e-3
    if horizontal:
        lo, hi = sorted((a[0], b[0]))
        return (lo - extend, a[1] - t / 2, z0, hi + extend, a[1] + t / 2, z1)
    lo, hi = sorted((a[1], b[1]))
    return (a[0] - t / 2, lo - extend, z0, a[0] + t / 2, hi + extend, z1)


def post(a, b, s, w, depth, z0, z1):
    horizontal = abs(a[1] - b[1]) < 1e-3
    lo = min(a[0], b[0]) if horizontal else min(a[1], b[1])
    if horizontal:
        return (lo + s - w / 2, a[1] - depth / 2, z0, lo + s + w / 2, a[1] + depth / 2, z1)
    return (a[0] - depth / 2, lo + s - w / 2, z0, a[0] + depth / 2, lo + s + w / 2, z1)


def wall(w, h=CUT):
    a, b, kind = w["a"], w["b"], w["kind"]
    t = T[kind]
    length = math.dist(a, b)
    if kind in ("outer", "inner"):
        box("plaster", *slab(a, b, t, 0, h - CAP, t / 2), name="wall")
        box("cap", *slab(a, b, t, h - CAP, h, t / 2), name="cut")
        unseen(box("plaster", *slab(a, b, t, h, CEIL, t / 2), name="upper-wall"))
    elif kind == "window":
        box("plaster", *slab(a, b, t, 0, 0.86, 0), name="sill-wall")
        box("quartz:f4f2ee", *slab(a, b, t + 0.04, 0.86, 0.9, 0), bevel=0.005, name="sill")
        no_shadow(box("glass", *slab(a, b, 0.024, 0.9, h - 0.03, 0), name="pane"))
        no_shadow(box(FRAME, *slab(a, b, 0.06, h - 0.03, h, 0), name="frame"))
        for s in [0.03, length - 0.03] + ([length / 2] if length > 1.4 else []):
            no_shadow(box(FRAME, *post(a, b, s, 0.05, 0.08, 0.9, h), name="mullion"))
        unseen(box("plaster", *slab(a, b, t, 2.35, CEIL, 0), name="lintel"))
    elif kind == "glazing":
        no_shadow(box(FRAME, *slab(a, b, 0.07, 0, 0.03, 0), name="threshold"))
        no_shadow(box("glass", *slab(a, b, 0.024, 0.03, h - 0.03, 0), name="pane"))
        no_shadow(box(FRAME, *slab(a, b, 0.06, h - 0.03, h, 0), name="frame"))
        for s in [0.03, length - 0.03] + ([length / 2] if length > 1.4 else []):
            no_shadow(box(FRAME, *post(a, b, s, 0.05, 0.08, 0.0, h), name="mullion"))
        unseen(box("plaster", *slab(a, b, t, 2.35, CEIL, 0), name="lintel"))
    else:   # balcony railing: glass balustrade with a thin dark handrail
        no_shadow(box("glass:e3eff0", *slab(a, b, 0.02, 0.02, 1.0, 0), name="balustrade"))
        box(FRAME, *slab(a, b, 0.04, 1.0, 1.03, 0.0), bevel=0.008, name="handrail")
        box(FRAME, *slab(a, b, 0.05, 0, 0.03, 0), name="kerb")


def door(d):
    (hx, hy), (sx, sy), width = d["hinge"], d["swing"], d["width"]
    tx, ty = hx + sx * width, hy + sy * width
    th = 0.04
    if sx != 0:
        r = (min(hx, tx), hy - th / 2, max(hx, tx), hy + th / 2)
    else:
        r = (hx - th / 2, min(hy, ty), hx + th / 2, max(hy, ty))
    box("plain:f6f4ef:0.4", r[0], r[1], 0.01, r[2], r[3], CUT - 0.06, bevel=0.006, name="door-leaf")
    unseen(box("plaster", r[0], r[1], CUT, r[2], r[3], 2.1, name="upper-leaf"))
    (ax, ay), (bx, by) = d["a"], d["b"]
    if abs(ay - by) < 1e-3:
        unseen(box("plaster", min(ax, bx), ay - 0.06, 2.1, max(ax, bx), ay + 0.06, CEIL, name="door-head"))
    else:
        unseen(box("plaster", ax - 0.06, min(ay, by), 2.1, ax + 0.06, max(ay, by), CEIL, name="door-head"))
    # a pale threshold strip in the opening
    (ax, ay), (bx, by) = d["a"], d["b"]
    if abs(ay - by) < 1e-3:
        box("wood:light", min(ax, bx), ay - 0.06, 0.0, max(ax, bx), ay + 0.06, 0.017, bevel=0.003, name="threshold")
    else:
        box("wood:light", ax - 0.06, min(ay, by), 0.0, ax + 0.06, max(ay, by), 0.017, bevel=0.003, name="threshold")


# =============================================================================
# furniture
# =============================================================================

SOFA = "fabric:cbbfad"
LINEN = "fabric:f5f3ee:0.4"
DUVET = "fabric:f2f0eb:0.35"
OLIVE = "fabric:7b7a52"
ACCENTS = ["fabric:7b7a52", "fabric:b39572", "fabric:e3d8c6", "fabric:8f8a62", "fabric:a88b67"]
THROWS = ["knit:cdb99b", "knit:bfa98a", "knit:d9ccb6", "knit:a99f80"]
RUGS = [("e6ddcd", "cbbfac"), ("d9d0c2", "b9ad9b"), ("ece5d8", "d3c7b4"), ("cfc6b8", "b3a794")]
CHAIR = "fabric:d6cbb9"


def chair(fr, u, v0, v1, flip, seat_mat=CHAIR):
    """A rounded upholstered dining chair."""
    sgn = -1 if flip else 1
    back = v1 if flip else v0
    oval(fr, seat_mat, u, (v0 + v1) / 2 + sgn * 0.02, 0.23, 0.21, 0.4, 0.48, p=3.2, bevel=0.03, name="seat")
    # a curved back: three soft segments bent round the seat
    for k, du in enumerate((-0.17, 0.0, 0.17)):
        dv = 0.0 if k == 1 else 0.04
        soft(fr, seat_mat, u + du - 0.1, back + sgn * dv - 0.03, 0.45, u + du + 0.1, back + sgn * dv + 0.03, 0.8,
             r=0.03, rot=(0, 0, sgn * (-0.45 if k == 0 else 0.45 if k == 2 else 0.0)), name="chair-back")
    for du in (-0.17, 0.17):
        for dv in (v0 + 0.06, v1 - 0.06):
            cyl(fr, "wood:oak", u + du, dv, 0.0, 0.4, 0.016, seg=12, bevel=0)


def lamp(fr, u, v, z, r=0.13):
    cyl(fr, "plain:c9bda9:0.4", u, v, z, z + 0.16, r * 0.5, r_top=r * 0.35, bevel=0.005)
    no_shadow(cyl(fr, "shade", u, v, z + 0.16, z + 0.36, r, r_top=r * 0.9, seg=40, bevel=0.003, name="shade"))


def books(fr, u, v, z, n, rot=0.0, seed=0):
    rr = random.Random(seed)
    cols = ["e8e2d4", "cdbfa6", "3b3a38", "7b7a52", "b39572", "f2efe8"]
    for i in range(n):
        w, d, h = rr.uniform(0.17, 0.24), rr.uniform(0.22, 0.3), rr.uniform(0.02, 0.035)
        part(fr, "plain:" + rr.choice(cols) + ":0.6", u - w / 2, v - d / 2, z, u + w / 2, v + d / 2, z + h,
             bevel=0.003, rot=(0, 0, rot + rr.uniform(-0.15, 0.15)))
        z += h


def vase(fr, u, v, z, r=0.06, h=0.22, mat="ceramic", stems=True, seed=0):
    cyl(fr, mat, u, v, z, z + h, r, r_top=r * 0.7, bevel=0.004)
    if stems:
        foliage(fr, u, v, z + h * 0.8, r * 1.5, 12, 0.2, 0.04, seed, droop=0.15, rise=(0.5, 1.2))


def pot_plant(fr, u, v, size, seed, big=True):
    """A leafy potted plant: a dense rosette of thin dark leaves in a pot."""
    r = size / 2
    rr = random.Random(seed)
    potmat = rr.choice(["plain:e9e5dd:0.5", "plain:cfc7ba:0.8", "plain:3b3a38:0.6", "plain:b9a58a:0.8"])
    h = 0.34 if big else 0.22
    cyl(fr, potmat, u, v, 0.0, h, r * 0.55, r_top=r * 0.62, bevel=0.01, name="pot")
    cyl(fr, "plain:3a2c22:1.0", u, v, 0.0, h - 0.01, r * 0.58, bevel=0, name="soil")
    if big:
        foliage(fr, u, v, h, r * 0.4, 46, r * 1.15, r * 0.26, seed, droop=0.45, rise=(0.15, 1.0))
        foliage(fr, u, v, h + 0.2, r * 0.3, 28, r * 0.9, r * 0.22, seed + 1, droop=0.35, rise=(0.4, 1.3))
        foliage(fr, u, v, h + 0.45, r * 0.2, 14, r * 0.6, r * 0.2, seed + 2, droop=0.3, rise=(0.6, 1.4))
    else:
        foliage(fr, u, v, h, r * 0.3, 26, r * 1.0, r * 0.25, seed, droop=0.35, rise=(0.2, 1.1))


def rug_at(x0, y0, x1, y1, seed, z=0.0):
    f, bd = RUGS[seed % len(RUGS)]
    return box(f"rug:{f}:{bd}", x0, y0, z, x1, y1, z + 0.018, bevel=0.008, segments=3, name="rug")


def item(it, seed):
    kind, w, d = it["kind"], it["w"], it["d"]
    fr = Frame(it["at"], it["facing"])
    l, r = -w / 2, w / 2
    rr = random.Random(seed)

    if kind == "bed":
        n = 2 if w > 1.2 else 1
        soft(fr, "fabric:d9cfbf", l - 0.05, 0.0, 0.05, r + 0.05, 0.12, 1.1, r=0.05, puff=0.02, name="headboard")
        soft(fr, "fabric:d9cfbf", l, 0.1, 0.06, r, d, 0.32, r=0.04, name="base")
        soft(fr, LINEN, l + 0.02, 0.12, 0.3, r - 0.02, d - 0.02, 0.5, r=0.06, name="mattress")
        soft(fr, DUVET, l - 0.05, 0.66, 0.44, r + 0.05, d + 0.04, 0.6, r=0.07, puff=0.04, wrinkle=0.02,
             seed=seed, name="duvet")
        soft(fr, DUVET, l - 0.04, 0.6, 0.52, r + 0.04, 0.86, 0.63, r=0.05, puff=0.02, wrinkle=0.012,
             seed=seed + 1, name="fold")
        pw = (w - 0.16 - (n - 1) * 0.06) / n
        for k in range(n):   # a sleeping pillow, with a square euro pillow leaning on it
            u0 = l + 0.08 + k * (pw + 0.06)
            soft(fr, "fabric:faf9f6:0.3", u0, 0.14, 0.5, u0 + pw, 0.58, 0.64, r=0.08, puff=0.06,
                 rot=(0.0, 0, rr.uniform(-0.04, 0.04)), name="pillow")
            soft(fr, LINEN, u0 + 0.04, 0.16, 0.58, u0 + pw - 0.04, 0.4, 0.78, r=0.07, puff=0.05,
                 rot=(-0.6, 0, rr.uniform(-0.06, 0.06)), name="euro")
        acc = rr.choice(ACCENTS)
        soft(fr, acc, -0.19, 0.46, 0.62, 0.19, 0.7, 0.72, r=0.05, puff=0.04, rot=(-0.3, 0, rr.uniform(-0.2, 0.2)),
             name="cushion")
        soft(fr, rr.choice(THROWS), l - 0.09, d - 0.62, 0.64, r + 0.09, d - 0.2, 0.7, r=0.025, puff=0.012,
             wrinkle=0.006, seed=seed + 2, name="throw")
    elif kind == "nightstand":
        part(fr, "wood:oak", l, 0.0, 0.0, r, d, 0.5, bevel=0.012)
        lamp(fr, 0.0, d * 0.45, 0.5, 0.13)
        if rr.random() < 0.6:
            books(fr, 0.1, d * 0.62, 0.5, 2, 0.3, seed)
    elif kind in ("wardrobe", "hall_storage"):
        top = CUT - 0.06 if d >= 0.5 else 0.95
        part(fr, "wood:oak", l, 0.0, 0.0, r, d, top, bevel=0.006, name="wardrobe")
        nd = max(2, round(w / 0.5))
        for k in range(1, nd):   # door joints, carried over the top as in plan renders
            uu = l + k * w / nd
            part(fr, "plain:5e4630:0.7", uu - 0.002, 0.03, top - 0.001, uu + 0.002, d + 0.001, top + 0.0015, bevel=0)
        part(fr, "plain:5e4630:0.7", l + 0.01, d - 0.025, top - 0.001, r - 0.01, d - 0.022, top + 0.0015, bevel=0)
        if d < 0.5 and w > 0.8:
            vase(fr, l + 0.25, d / 2, top, 0.07, 0.25, "plain:3b3a38:0.3", seed=seed)
            books(fr, r - 0.3, d / 2, top, 2, 0.1, seed)
    elif kind == "desk":
        part(fr, "wood:oak", l, 0.0, 0.72, r, d, 0.75, bevel=0.006)
        part(fr, "wood:oak", l, 0.0, 0.0, l + 0.035, d, 0.72, bevel=0.004)
        part(fr, "wood:oak", r - 0.035, 0.0, 0.0, r, d, 0.72, bevel=0.004)
        part(fr, "plain:b7b9bc:0.3:0.8", -0.17, 0.2, 0.75, 0.17, 0.44, 0.765, bevel=0.004, rot=(0, 0, 0.05), name="laptop")
        part(fr, "plain:1d1e20:0.2", -0.16, 0.08, 0.765, 0.16, 0.1, 0.98, bevel=0.003, rot=(-0.25, 0, 0.05), name="screen")
        lamp(fr, r - 0.18, 0.15, 0.75, 0.09)
        books(fr, l + 0.2, 0.18, 0.75, 3, 0.1, seed)
    elif kind == "chair":
        chair(fr, 0.0, 0.0, d, True, "fabric:4a4846")
    elif kind in ("sofa", "armchair"):
        seats = max(1, round((w - 0.4) / 0.75))
        sw = (w - 0.36) / seats
        mat = SOFA if kind == "sofa" else OLIVE
        soft(fr, mat, l + 0.02, 0.02, 0.05, r - 0.02, d - 0.02, 0.38, r=0.04, name="plinth")
        soft(fr, mat, l, 0.0, 0.3, r, 0.2, 0.8, r=0.08, name="back")
        soft(fr, mat, l, 0.0, 0.3, l + 0.18, d, 0.64, r=0.08, name="arm")
        soft(fr, mat, r - 0.18, 0.0, 0.3, r, d, 0.64, r=0.08, name="arm")
        for k in range(seats):
            u0 = l + 0.18 + k * sw
            soft(fr, mat, u0 + 0.008, 0.2, 0.36, u0 + sw - 0.008, d - 0.01, 0.54, r=0.07, puff=0.03,
                 wrinkle=0.006, seed=seed + k, name="seat")
            soft(fr, mat, u0 + 0.012, 0.15, 0.5, u0 + sw - 0.012, 0.37, 0.86, r=0.08, puff=0.04,
                 rot=(-0.25, 0, 0), name="backcushion")
        if kind == "sofa":
            accs = [OLIVE, "fabric:b39572", "fabric:e3d8c6"]
            rr.shuffle(accs)
            for i, side in enumerate((-1, 1)):
                cu = side * (w / 2 - 0.42)
                soft(fr, accs[i], cu - 0.21, 0.33, 0.52, cu + 0.21, 0.46, 0.92, r=0.06, puff=0.05,
                     rot=(-0.9, 0, side * rr.uniform(0.15, 0.35)), name="cushion")
            cu = rr.choice((-1, 1)) * (w / 2 - 0.85)
            soft(fr, accs[2], cu - 0.18, 0.33, 0.52, cu + 0.18, 0.45, 0.86, r=0.05, puff=0.04,
                 rot=(-0.9, 0, rr.uniform(-0.3, 0.3)), name="cushion")
            su = rr.choice((-1, 1))   # a throw over one arm
            soft(fr, rr.choice(THROWS), su * (w / 2 - 0.09) - 0.19, -0.02, 0.6, su * (w / 2 - 0.09) + 0.19,
                 d + 0.02, 0.67, r=0.025, puff=0.012, wrinkle=0.008, seed=seed, name="throw")
    elif kind == "coffee_table":
        rad = min(0.42, w / 2)
        cyl(fr, "wood:oak", 0.0, d / 2, 0.36, 0.4, rad, seg=64, bevel=0.012, name="coffee-top")
        cyl(fr, "wood:oak", 0.0, d / 2, 0.0, 0.36, rad * 0.5, seg=40, bevel=0.005, name="coffee-base")
        books(fr, -rad * 0.35, d / 2 + 0.05, 0.4, 2, 0.4, seed)
        vase(fr, rad * 0.42, d / 2 - 0.05, 0.4, 0.055, 0.13, "plain:e9e5dd:0.4", seed=seed)
    elif kind == "rug":
        x0, y0, x1, y1 = rect_of(it)
        rug_at(x0, y0, x1, y1, seed)
    elif kind == "tv_unit":
        part(fr, "wood:oak", l, 0.0, 0.08, r, d, 0.45, bevel=0.008)
        part(fr, "plain:3b3a38:0.6", l + 0.05, 0.03, 0.0, r - 0.05, d - 0.03, 0.08, bevel=0)
        for k in range(1, 4):
            uu = l + k * w / 4
            part(fr, "plain:5e4630:0.7", uu - 0.002, 0.02, 0.449, uu + 0.002, d + 0.001, 0.4515, bevel=0)
        part(fr, "plain:111214:0.15", -0.62, 0.06, 0.6, 0.62, 0.1, 1.22, bevel=0.004, name="tv")
        part(fr, "plain:2f3236:0.4:0.6", -0.15, 0.04, 0.45, 0.15, 0.22, 0.47, bevel=0.003)
        part(fr, "plain:2f3236:0.4:0.6", -0.02, 0.06, 0.47, 0.02, 0.1, 0.6, bevel=0)
        pot_plant(fr, r - 0.2, d * 0.5, 0.26, seed, big=False)
        books(fr, l + 0.3, d * 0.55, 0.45, 3, 0.0, seed)
    elif kind == "dining":
        n = max(1, int(w // 0.6))
        part(fr, "wood:oak", l, 0.55, 0.72, r, d - 0.55, 0.76, bevel=0.012, name="tabletop")
        for (uu, vv) in ((l + 0.08, 0.63), (r - 0.08, 0.63), (l + 0.08, d - 0.63), (r - 0.08, d - 0.63)):
            part(fr, "wood:oak", uu - 0.025, vv - 0.025, 0.0, uu + 0.025, vv + 0.025, 0.72, bevel=0.004)
        for k in range(n):
            uu = l + (k + 0.5) * (w / n)
            chair(fr, uu, 0.04, 0.5, False)
            chair(fr, uu, d - 0.5, d - 0.04, True)
        # a plant centrepiece in a low bowl
        cyl(fr, "plain:e9e5dd:0.4", 0.0, d / 2, 0.76, 0.86, 0.09, r_top=0.11, bevel=0.006, name="bowl")
        foliage(fr, 0.0, d / 2, 0.86, 0.04, 24, 0.2, 0.045, seed, droop=0.25, rise=(0.2, 1.0))
    elif kind == "kitchen":
        front = "plain:ece8e1:0.4"
        stone = "quartz:ebe6dc"
        sink = l + min(1.0, w * 0.32)
        s0, s1 = sink - 0.3, sink + 0.3
        part(fr, "plain:4a4845:0.8", l, 0.0, 0.0, r, d - 0.06, 0.1, bevel=0)
        for (a0, a1) in ((l, s0), (s1, r)):   # cabinets and worktop round the sink's cut-out
            part(fr, front, a0, 0.0, 0.1, a1, d - 0.02, 0.87, bevel=0.004)
            part(fr, stone, a0, 0.0, 0.87, a1, d, 0.905, bevel=0.003, name="worktop")
        part(fr, front, s0, 0.0, 0.1, s1, d - 0.02, 0.68, bevel=0.004)
        part(fr, stone, s0, 0.0, 0.87, s1, 0.06, 0.905, bevel=0, name="worktop")
        part(fr, stone, s0, 0.5, 0.87, s1, d, 0.905, bevel=0, name="worktop")
        basin(fr, "steel:0.18", s0, 0.06, s1, 0.5, 0.69, 0.908, 0.03, 0.18, shape=14, flat=0.92, name="sink")
        cyl(fr, "plain:2a2b2e:0.3:0.6", sink, 0.06, 0.905, 1.05, 0.016, seg=16, bevel=0, name="tap")
        part(fr, "plain:2a2b2e:0.3:0.6", sink - 0.012, 0.06, 1.03, sink + 0.012, 0.25, 1.05, bevel=0.005, name="spout")
        if w >= 1.7:
            hu = r - 0.55
            part(fr, "plain:0e0f10:0.05:0:1", hu - 0.3, 0.06, 0.905, hu + 0.3, 0.58, 0.91, bevel=0.003, name="hob")
            for du, dv, rad in ((-0.14, 0.18, 0.09), (0.14, 0.18, 0.07), (-0.14, 0.44, 0.07), (0.14, 0.44, 0.09)):
                cyl(fr, "plain:5a5c5f:0.4", hu + du, dv, 0.91, 0.911, rad, bevel=0, name="ring")
                cyl(fr, "plain:0e0f10:0.05:0:1", hu + du, dv, 0.91, 0.912, rad - 0.007, bevel=0, name="ring")
        part(fr, "wood:oak", sink + 0.42, 0.12, 0.905, sink + 0.78, 0.38, 0.925, bevel=0.005, name="board")
        if w > 2.2:
            pot_plant(fr, l + 0.17, 0.17, 0.22, seed, big=False)
        cyl(fr, "plain:dcd8d0:0.3", r - 0.15 if w < 1.7 else sink + 0.95, 0.15, 0.905, 1.1, 0.075, bevel=0.01, name="kettle")
    elif kind == "fridge":   # tall oak larder housing the fridge
        part(fr, "wood:oak", l, 0.0, 0.0, r, d, CUT - 0.06, bevel=0.005, name="tall")
        part(fr, "plain:5e4630:0.7", -0.002, 0.03, CUT - 0.061, 0.002, d + 0.001, CUT - 0.0585, bevel=0)
    elif kind == "bath":   # a freestanding oval tub
        basin(fr, "ceramic", l + 0.03, 0.04, r - 0.03, d - 0.01, 0.0, 0.58, 0.06, 0.42, shape=3.0, flat=0.7,
              outer=2.6, name="bath")
        cyl(fr, "steel:0.05", l + 0.16, d / 2, 0.58, 0.62, 0.022, seg=16, bevel=0.004, name="tap")
        part(fr, "steel:0.05", l + 0.14, d / 2 - 0.011, 0.6, l + 0.27, d / 2 + 0.011, 0.62, bevel=0.005, name="spout")
        soft(fr, "fabric:e9e2d5", r - 0.55, d - 0.04, 0.4, r - 0.2, d + 0.04, 0.62, r=0.02, name="towel")
    elif kind == "shower":
        basin(fr, "ceramic", l, 0.0, r, d, 0.0, 0.05, 0.03, 0.02, shape=24, flat=0.97, name="tray")
        part(fr, "steel:0.1", -0.06, d / 2 - 0.06, 0.022, 0.06, d / 2 + 0.06, 0.03, bevel=0.002, name="drain")
        no_shadow(part(fr, "glass:e3eff0", l, d - 0.015, 0.05, r - 0.3, d + 0.0, CUT - 0.03, bevel=0, name="screen"))
        part(fr, FRAME, l, d - 0.02, CUT - 0.03, r - 0.3, d + 0.005, CUT - 0.01, bevel=0)
        cyl(fr, "steel:0.05", 0.0, 0.12, 1.2, 1.22, 0.1, bevel=0.003, name="head")
    elif kind == "toilet":
        part(fr, "ceramic", -0.19, 0.0, 0.0, 0.19, 0.16, 0.8, bevel=0.02, segments=3, name="cistern")
        part(fr, "steel:0.05", -0.06, 0.04, 0.8, 0.06, 0.1, 0.805, bevel=0.003, name="flush")
        oval(fr, "ceramic", 0.0, 0.4, 0.17, 0.24, 0.0, 0.39, p=2.6, egg=0.3, bevel=0.02, name="bowl")
        oval(fr, "ceramic", 0.0, 0.405, 0.172, 0.24, 0.39, 0.42, p=2.6, egg=0.3, bevel=0.012, name="lid")
    elif kind == "basin":
        part(fr, "wood:oak", l, 0.0, 0.45, r, d - 0.02, 0.69, bevel=0.005, name="vanity")
        basin(fr, "ceramic", l, 0.0, r, d, 0.69, 0.86, 0.07, 0.13, shape=3.2, flat=0.5, name="top")
        cyl(fr, "steel:0.05", 0.0, 0.05, 0.86, 1.0, 0.014, seg=16, bevel=0, name="tap")
        part(fr, "steel:0.05", -0.01, 0.05, 0.98, 0.01, 0.18, 1.0, bevel=0.004, name="spout")
        part(fr, "plain:dcd8d0:0.3", r - 0.12, 0.04, 0.86, r - 0.04, 0.12, 0.98, bevel=0.01, name="soap")
        # a warm light strip under the mirror on the wall behind
        no_shadow(part(fr, "glow:ffd29a:8", l - 0.1, 0.0, 1.18, r + 0.1, 0.025, 1.21, bevel=0, name="strip"))
    elif kind == "washer":
        part(fr, "plain:f4f3f0:0.3", l, 0.0, 0.0, r, d, 0.85, bevel=0.015)
        part(fr, "plain:cfd1d3:0.3:0.6", l + 0.03, d - 0.12, 0.85, r - 0.03, d - 0.02, 0.853, bevel=0.002)
        soft(fr, "fabric:e9e2d5", l + 0.08, 0.1, 0.85, r - 0.12, 0.4, 0.93, r=0.02, name="towels")
    elif kind == "bistro":
        cyl(fr, FRAME, 0.0, d / 2, 0.0, 0.7, 0.03, bevel=0)
        cyl(fr, "wood:oak", 0.0, d / 2, 0.7, 0.73, 0.3, bevel=0.006, name="table")
        for side in (-1, 1):
            cu = side * (w / 2 - 0.2)
            oval(fr, "fabric:d6cbb9", cu, d / 2, 0.2, 0.2, 0.4, 0.46, p=2.4, bevel=0.025, name="seat")
        cyl(fr, "plain:e9e5dd:0.4", 0.08, d / 2 + 0.05, 0.73, 0.82, 0.04, bevel=0.003, name="cup")
    elif kind == "plant":
        pot_plant(fr, 0.0, d / 2, min(w, d) * 1.1, seed, big=w > 0.45)


# --------------------------------------------------------------- dressing ---
# interior.ts places the main pieces; these add what makes a room look lived
# in: a rug in every room, plants in free corners, a bench in the hallway.

def rect_of(it, u0=None, v0=0.0, u1=None, v1=None):
    fr = Frame(it["at"], it["facing"])
    u0 = -it["w"] / 2 if u0 is None else u0
    u1 = it["w"] / 2 if u1 is None else u1
    v1 = it["d"] if v1 is None else v1
    (ax, ay), (bx, by) = fr.point(u0, v0), fr.point(u1, v1)
    return (min(ax, bx), min(ay, by), max(ax, bx), max(ay, by))


def overlaps(a, b, m=0.0):
    return a[0] < b[2] + m and b[0] < a[2] + m and a[1] < b[3] + m and b[1] < a[3] + m


def inside(r, R, m=0.0):
    return r[0] >= R[0] + m - 1e-6 and r[1] >= R[1] + m - 1e-6 and r[2] <= R[2] - m + 1e-6 and r[3] <= R[3] - m + 1e-6


def clip(r, R, m):
    return (max(r[0], R[0] + m), max(r[1], R[1] + m), min(r[2], R[2] - m), min(r[3], R[3] - m))


def dress(apt, idx):
    rooms = apt["rooms"]
    items = apt["items"]
    solid = [rect_of(it) for it in items if it["kind"] != "rug"]
    # door openings and the swept squares either side of them stay clear
    clear = []
    for d in apt["doors"]:
        (ax, ay), (bx, by), wd = d["a"], d["b"], d["width"]
        clear.append((min(ax, bx) - wd, min(ay, by) - wd, max(ax, bx) + wd, max(ay, by) + wd))
    windows = []
    for w in apt["walls"]:
        if w["kind"] in ("window", "glazing"):
            (ax, ay), (bx, by) = w["a"], w["b"]
            windows.append((min(ax, bx) - 0.15, min(ay, by) - 0.15, max(ax, bx) + 0.15, max(ay, by) + 0.15))

    def room_of(pt):
        for room in rooms:
            for R in room["rects"]:
                if R[0] <= pt[0] <= R[2] and R[1] <= pt[1] <= R[3]:
                    return room, R
        return None, None

    has_rug = set()
    for it in items:
        if it["kind"] == "rug":
            c = rect_of(it)
            has_rug.add(id(room_of(((c[0] + c[2]) / 2, (c[1] + c[3]) / 2))[0]))
    seed = idx * 1000
    for it in items:
        c = rect_of(it)
        room, R = room_of(((c[0] + c[2]) / 2, (c[1] + c[3]) / 2))
        if room is None:
            continue
        if it["kind"] == "bed" and id(room) not in has_rug:    # a rug under the lower two thirds of the bed
            r = clip(rect_of(it, -it["w"] / 2 - 0.55, 0.75, it["w"] / 2 + 0.55, it["d"] + 0.65), R, 0.08)
            rug_at(*r, seed + 1)
            has_rug.add(id(room))
        if it["kind"] == "dining" and id(room) not in has_rug and room["kind"] == "kitchen":
            r = clip(rect_of(it, -it["w"] / 2 - 0.35, 0.0, it["w"] / 2 + 0.35, it["d"]), R, 0.1)
            rug_at(*r, seed + 2)
            has_rug.add(id(room))
        if it["kind"] == "bath":    # a bath mat beside the tub
            fr = Frame(it["at"], it["facing"])
            mat = rect_of(it, -0.35, it["d"] + 0.05, 0.35, it["d"] + 0.5)
            if inside(mat, R, 0.02) and not any(overlaps(mat, s) for s in solid):
                box("fabric:ece6da", *mat[:2], 0.0, *mat[2:], 0.02, bevel=0.008, name="bathmat")
                solid.append(mat)
    rr = random.Random(seed)
    for room in rooms:
        R = max(room["rects"], key=lambda q: (q[2] - q[0]) * (q[3] - q[1]))
        W, H = R[2] - R[0], R[3] - R[1]
        if room["kind"] == "hall" and min(W, H) >= 1.15 and id(room) not in has_rug:
            # a runner down the hall's long axis
            long_x = W >= H
            L = min((W if long_x else H) - 1.0, 3.2)
            if L > 1.2:
                cx, cy = (R[0] + R[2]) / 2, (R[1] + R[3]) / 2
                hw = 0.4
                r = (cx - L / 2, cy - hw, cx + L / 2, cy + hw) if long_x else (cx - hw, cy - L / 2, cx + hw, cy + L / 2)
                if not any(overlaps(r, s) for s in solid):
                    rug_at(*r, seed + 3)
        if room["kind"] == "hall":
            bench_in(R, room, solid, clear, windows, rr.randrange(999))
        if room["kind"] in ("living", "bedroom", "hall", "kitchen"):
            want = 2 if room["kind"] == "living" else 1
            for (cx, cy) in corners(R, rr):
                if want == 0:
                    break
                s = 0.52
                r = (cx - s / 2, cy - s / 2, cx + s / 2, cy + s / 2)
                if (inside(r, R, 0.08) and not any(overlaps(r, q, 0.05) for q in solid)
                        and not any(overlaps(r, q) for q in clear) and not any(overlaps(r, q) for q in windows)):
                    fr = Frame(((r[0] + r[2]) / 2, r[1]), "N")
                    pot_plant(fr, 0.0, s / 2, s * 1.15, rr.randrange(9999), big=True)
                    solid.append(r)
                    want -= 1


def corners(R, rr):
    m = 0.12 + 0.26
    pts = [(R[0] + m, R[1] + m), (R[2] - m, R[1] + m), (R[0] + m, R[3] - m), (R[2] - m, R[3] - m)]
    rr.shuffle(pts)
    return pts


def bench_in(R, room, solid, clear, windows, seed):
    """A slim console or bench along a solid stretch of the hall's wall."""
    others = [q for q in room["rects"] if q is not R]
    for (w, d) in ((1.1, 0.36), (0.8, 0.32)):
        for side in ("W", "E", "S", "N"):
            vertical = side in "WE"
            lo, hi = (R[1], R[3]) if vertical else (R[0], R[2])
            t = lo + 0.15
            while t + w <= hi - 0.15:
                if side == "W": r = (R[0] + 0.06, t, R[0] + 0.06 + d, t + w)
                elif side == "E": r = (R[2] - 0.06 - d, t, R[2] - 0.06, t + w)
                elif side == "S": r = (t, R[1] + 0.06, t + w, R[1] + 0.06 + d)
                else: r = (t, R[3] - 0.06 - d, t + w, R[3] - 0.06)
                # its back must be against a wall, not open into another part of the hall
                back = {"W": (R[0] - 0.1, t, R[0], t + w), "E": (R[2], t, R[2] + 0.1, t + w),
                        "S": (t, R[1] - 0.1, t + w, R[1]), "N": (t, R[3], t + w, R[3] + 0.1)}[side]
                if (not any(overlaps(r, q, 0.04) for q in solid) and not any(overlaps(r, q) for q in clear)
                        and not any(overlaps(back, q, -0.02) for q in others)):
                    at = ((r[0] + r[2]) / 2, r[1]) if side == "S" else ((r[0] + r[2]) / 2, r[3]) if side == "N" \
                        else (r[0], (r[1] + r[3]) / 2) if side == "W" else (r[2], (r[1] + r[3]) / 2)
                    facing = {"S": "N", "N": "S", "W": "E", "E": "W"}[side]
                    it = {"kind": "console", "at": at, "w": w, "d": d, "facing": facing}
                    fr = Frame(at, facing)
                    part(fr, "wood:oak", -w / 2, 0.0, 0.74, w / 2, d, 0.78, bevel=0.006, name="console")
                    for uu in (-w / 2 + 0.04, w / 2 - 0.04):
                        part(fr, "wood:oak", uu - 0.02, 0.02, 0.0, uu + 0.02, d - 0.02, 0.74, bevel=0.003)
                    vase(fr, -w / 2 + 0.2, d / 2, 0.78, 0.06, 0.24, "plain:cfc7ba:0.6", seed=seed)
                    books(fr, w / 2 - 0.25, d / 2, 0.78, 2, 0.1, seed)
                    cyl(fr, "plain:c9bda9:0.4", 0.05, d / 2, 0.78, 0.8, 0.09, bevel=0.004, name="tray")
                    solid.append(r)
                    return
                t += 0.1


# =============================================================================
# core: lifts, stairs, corridor
# =============================================================================

def core(features):
    def edge(rc, side): return {"S": rc[1], "N": rc[3], "W": rc[0], "E": rc[2]}[side]
    def span(rc, side): return (rc[0], rc[2]) if side in "SN" else (rc[1], rc[3])

    def line(side, at, a, b, kind):
        if b - a < 0.02:
            return
        if side in "SN":
            wall({"a": (a, at), "b": (b, at), "kind": kind})
        else:
            wall({"a": (at, a), "b": (at, b), "kind": kind})

    def inside(f, blk):
        return all((f["rect"][i] >= blk["rect"][i] - 0.05) if i < 2 else (f["rect"][i] <= blk["rect"][i] + 0.05)
                   for i in range(4))

    for blk in [f for f in features if f["kind"] == "block"]:
        x0, y0, x1, y1 = blk["rect"]
        box("corridor", x0, y0, 0.0, x1, y1, 0.012, name="core-floor")
        within = [f for f in features if f is not blk and inside(f, blk)]
        for side in "SNWE":
            at = edge(blk["rect"], side)
            holes = []
            for f in within:
                lo, hi = span(f["rect"], side)
                mid = (lo + hi) / 2
                reach = abs(edge(f["rect"], side) - at)
                if f["kind"] == "lift" and f.get("side") == side and reach < 1.0:
                    w = min(1.1, hi - lo - 0.3)
                    holes.append((mid - w / 2, mid + w / 2, True))
                elif ((f["kind"] == "stairs" and f.get("side") == side and reach < 1.0)
                      or (f["kind"] == "vestibule" and side in "SN" and reach < 0.1)):
                    w = min(1.0, hi - lo - 0.3)
                    holes.append((mid - w / 2, mid + w / 2, False))
            holes.sort()
            frm = span(blk["rect"], side)[0]
            for a, b, lift in holes:
                line(side, at, frm, a, "outer")
                if lift:   # closed lift doors, brushed steel
                    if side in "SN":
                        box("steel", a, at - 0.05, 0.0, b, at + 0.05, CUT - 0.02, bevel=0.004, name="lift-door")
                        box("plain:2d2e31:0.4:0.5", (a + b) / 2 - 0.004, at - 0.051, 0.0, (a + b) / 2 + 0.004,
                            at + 0.051, CUT - 0.019, name="door-gap")
                    else:
                        box("steel", at - 0.05, a, 0.0, at + 0.05, b, CUT - 0.02, bevel=0.004, name="lift-door")
                frm = b
            line(side, at, frm, span(blk["rect"], side)[1], "outer")

    for f in features:
        x0, y0, x1, y1 = f["rect"]

        def ring(skip=None, kind="inner"):
            for side in "SNWE":
                if side != skip:
                    line(side, edge(f["rect"], side), *span(f["rect"], side), kind)

        if f["kind"] == "lift":
            # the car: granite floor, steel cab walls, a handrail
            box("steel:0.35", x0, y0, 0.0, x1, y1, 0.02, name="car-floor")
            ring(f.get("side"))
            ins = 0.07
            for (a, b, c, d) in ((x0 + ins, y0 + ins, x1 - ins, y0 + ins + 0.02),
                                 (x0 + ins, y0 + ins, x0 + ins + 0.02, y1 - 0.12),
                                 (x1 - ins - 0.02, y0 + ins, x1 - ins, y1 - 0.12)):
                box("steel:0.2", a, b, 0.02, c, d, CUT - 0.05, bevel=0.002, name="cab")
            box("steel:0.1", x0 + ins + 0.04, y0 + ins + 0.03, 0.9, x1 - ins - 0.04, y0 + ins + 0.06, 0.93,
                bevel=0.008, name="handrail")
        elif f["kind"] == "shaft":
            box("plain:3a3b3e:0.9", x0, y0, 0.0, x1, y1, CUT - CAP, name="shaft")
        elif f["kind"] == "utility":
            box("concrete", x0, y0, 0.0, x1, y1, 0.012)
            ring()
        elif f["kind"] == "landing":
            box("pavers", x0, y0, -0.25, x1, y1, 0.012, name="landing")
            line("N", y1, x0, x1, "railing")
            line("W", x0, y0, y1, "railing")
            line("E", x1, y0, y1, "railing")
        elif f["kind"] == "stairs":
            ring(f.get("side"))
            xm = (x0 + x1) / 2
            f0, f1 = y0 + 1.4, y1 - 1.1
            n, rise = 21, 0.052
            step = (f1 - f0) / n
            box("plaster", xm - 0.06, f0, 0.0, xm + 0.06, f1, CUT - CAP, name="stair-wall")
            box("cap", xm - 0.06, f0, CUT - CAP, xm + 0.06, f1, CUT)
            for k in range(n):
                box("concrete", x0 + 0.06, f1 - (k + 1) * step, 0.0, xm - 0.06, f1 - k * step, (k + 1) * rise + 0.012,
                    bevel=0.004, name="step")
                box("plain:9d9992:0.7", x0 + 0.1, f1 - (k + 1) * step + 0.005, (k + 1) * rise + 0.012, xm - 0.1,
                    f1 - (k + 1) * step + 0.045, (k + 1) * rise + 0.015, name="nosing")
                box("concrete", xm + 0.06, f0 + k * step, 0.0, x1 - 0.06, f0 + (k + 1) * step, (k + 1) * rise + 0.012,
                    bevel=0.004, name="step")
                box("plain:9d9992:0.7", xm + 0.1, f0 + (k + 1) * step - 0.045, (k + 1) * rise + 0.012, x1 - 0.1,
                    f0 + (k + 1) * step - 0.005, (k + 1) * rise + 0.015, name="nosing")
            for hx in (x0 + 0.1, x1 - 0.1, xm - 0.1, xm + 0.1):
                box(FRAME, hx - 0.02, f0, 0.95, hx + 0.02, f1, 0.99, bevel=0.01, name="handrail")


# =============================================================================
# the floor
# =============================================================================

HERRING = "oakfloor:x:herring"
FLOOR_MAT = {"living": HERRING, "bedroom": HERRING, "hall": HERRING, "kitchen": HERRING,
             "bathroom": "terrazzo", "balcony": "pavers"}


def room_floor(room):
    kind = room["kind"]
    rects = room["rects"]
    # boards run along the room's longest rectangle
    main = max(rects, key=lambda r: (r[2] - r[0]) * (r[3] - r[1]))
    axis = "x" if main[2] - main[0] >= main[3] - main[1] else "y"
    mat = FLOOR_MAT[kind]
    if mat in ("oakfloor", "deck"):
        mat = f"{mat}:{axis}"
    for (x0, y0, x1, y1) in rects:
        box(mat, x0, y0, -0.02, x1, y1, 0.012 if kind != "balcony" else 0.0, name="floor-" + kind)


def apartment(apt, idx):
    global current
    current = collection("apt-" + apt["type"])
    for room in apt["rooms"]:
        room_floor(room)
        for (x0, y0, x1, y1) in room["rects"]:   # the slab under it, reaching under the walls
            box("plain:bdb9b2:0.9", x0 - 0.12, y0 - 0.12, -0.25, x1 + 0.12, y1 + 0.12, -0.021, name="slab")
    for w in apt["walls"]:
        wall(w)
    for d in apt["doors"]:
        door(d)
    for k, it in enumerate(apt["items"]):
        item(it, idx * 100 + k)
    dress(apt, idx)


def build():
    global current
    t0 = time.time()
    for i, apt in enumerate(DATA["apartments"]):
        apartment(apt, i)
    current = collection("core")
    for c in DATA["core"]["cells"]:
        x0, y0, x1, y1 = c["rect"]
        box("corridor", x0, y0, -0.02, x1, y1, 0.008, name="corridor")
        box("plain:bdb9b2:0.9", x0 - 0.12, y0 - 0.12, -0.25, x1 + 0.12, y1 + 0.12, -0.021, name="slab")
    core(DATA["core"]["features"])
    current = collection("upper")
    # the slab of the storey above, over the building's own footprint only
    over = [r for apt in DATA["apartments"] for room in apt["rooms"] for r in room["rects"]]
    over += [c["rect"] for c in DATA["core"]["cells"]]
    over += [f["rect"] for f in DATA["core"]["features"] if f["kind"] == "block"]
    for (x0, y0, x1, y1) in over:
        unseen(box("plaster", x0 - 0.13, y0 - 0.13, CEIL, x1 + 0.13, y1 + 0.13, CEIL + 0.25, name="ceiling"))
    current = collection("stage")
    print(f"PLANS built {len(bpy.data.objects)} objects in {time.time() - t0:.1f}s")


# =============================================================================
# light, camera
# =============================================================================

def lights():
    world = bpy.data.worlds.new("fill")
    scene.world = world
    try:   # the sky is reached only by rays that find it, so the unseen ceiling does not dim it
        world.cycles.sampling_method = "NONE"
    except (AttributeError, TypeError) as err:
        print("PLANS world sampling:", err)
    nt = world.node_tree
    nt.nodes.clear()
    bg = nt.nodes.new("ShaderNodeBackground")
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg.inputs["Color"].default_value = (*srgb("#f3f5f8"), 1)
    bg.inputs["Strength"].default_value = float(opts.get("sky", 0.85))
    nt.links.new(bg.outputs[0], out.inputs[0])
    sun = bpy.data.lights.new("sun", "SUN")
    sun.energy = float(opts.get("sun", 9.0))
    sun.angle = math.radians(2.5)
    sun.color = srgb("#ffd6a3")
    o = bpy.data.objects.new("sun", sun)
    collection("stage").objects.link(o)
    elev = math.radians(float(opts.get("elev", 30)))
    to_sun = Vector((-0.72, -0.69, 0.0)).normalized() * math.cos(elev) + Vector((0, 0, math.sin(elev)))
    o.rotation_euler = (-to_sun).to_track_quat("-Z", "Y").to_euler()


CAM = None


def camera(x0, y0, x1, y1, width_px, height_px):
    global CAM
    if CAM is None:
        cd = bpy.data.cameras.new("plan")
        cd.type = "ORTHO"
        cd.sensor_fit = "HORIZONTAL"
        CAM = bpy.data.objects.new("plan", cd)
        collection("stage").objects.link(CAM)
        scene.camera = CAM
    CAM.data.ortho_scale = x1 - x0
    CAM.data.clip_start, CAM.data.clip_end = 1.0, 100.0
    CAM.location = ((x0 + x1) / 2, (y0 + y1) / 2, 40.0)
    CAM.rotation_euler = (0.0, 0.0, 0.0)
    scene.render.resolution_x, scene.render.resolution_y = width_px, height_px


def view(x0, y0, x1, y1, long_px=None, width_px=None):
    """Pixel-exact view of a box: px = (x - x0) * s, py = (y1 - y) * s."""
    if width_px:
        s = width_px / (x1 - x0)
    else:
        s = long_px / max(x1 - x0, y1 - y0)
    W, H = round((x1 - x0) * s), round((y1 - y0) * s)
    # widen the box to whole pixels, about its centre
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    x0, x1 = cx - W / s / 2, cx + W / s / 2
    y0, y1 = cy - H / s / 2, cy + H / s / 2
    camera(x0, y0, x1, y1, W, H)
    return {"width": W, "height": H, "px_per_m": s, "x0": x0, "y1": y1}


# =============================================================================
# outlines
# =============================================================================

def outline(rects, snap=0.03):
    """The outline of a union of rectangles, counter-clockwise in building metres."""
    def uniq(vals):
        out = []
        for v in sorted(vals):
            if not out or v - out[-1] > snap:
                out.append(v)
        return out

    xs = uniq([r[0] for r in rects] + [r[2] for r in rects])
    ys = uniq([r[1] for r in rects] + [r[3] for r in rects])
    def sx(v): return min(range(len(xs)), key=lambda i: abs(xs[i] - v))
    def sy(v): return min(range(len(ys)), key=lambda i: abs(ys[i] - v))
    filled = set()
    for r in rects:
        for i in range(sx(r[0]), sx(r[2])):
            for j in range(sy(r[1]), sy(r[3])):
                filled.add((i, j))
    edges = {}
    for (i, j) in filled:      # directed so the inside is on the left
        if (i, j - 1) not in filled: edges[(i, j)] = (i + 1, j)
        if (i + 1, j) not in filled: edges[(i + 1, j)] = (i + 1, j + 1)
        if (i, j + 1) not in filled: edges[(i + 1, j + 1)] = (i, j + 1)
        if (i - 1, j) not in filled: edges[(i, j + 1)] = (i, j)
    loops = []
    while edges:
        start = next(iter(edges))
        loop, p = [start], edges.pop(start)
        while p != start and p in edges:
            loop.append(p)
            p = edges.pop(p)
        # drop points in the middle of straight runs
        pts = []
        for k, q in enumerate(loop):
            a, c = loop[k - 1], loop[(k + 1) % len(loop)]
            if not ((a[0] == q[0] == c[0]) or (a[1] == q[1] == c[1])):
                pts.append((xs[q[0]], ys[q[1]]))
        area = sum(pts[k - 1][0] * pts[k][1] - pts[k][0] * pts[k - 1][1] for k in range(len(pts))) / 2
        loops.append((area, pts))
    return max(loops)[1]


def to_px(pts, v):
    s = v["px_per_m"]
    return [[round((x - v["x0"]) * s, 1), round((v["y1"] - y) * s, 1)] for x, y in pts]


def centroid(pts):
    a = cx = cy = 0.0
    for k in range(len(pts)):
        (x0, y0), (x1, y1) = pts[k - 1], pts[k]
        c = x0 * y1 - x1 * y0
        a += c
        cx += (x0 + x1) * c
        cy += (y0 + y1) * c
    return (cx / (3 * a), cy / (3 * a))


# =============================================================================
# render
# =============================================================================

def render(path):
    scene.render.filepath = path
    t0 = time.time()
    bpy.ops.render.render(write_still=True)
    dt = time.time() - t0
    print(f"PLANS rendered {os.path.basename(path)} {scene.render.resolution_x}x{scene.render.resolution_y} in {dt:.1f}s")
    return dt


def blur(a, r):
    """Approximate gaussian blur of a 2-D array: three box passes each way."""
    import numpy as np
    for axis in (0, 1):
        for _ in range(3):
            pad = [(0, 0), (0, 0)]
            pad[axis] = (r + 1, r)
            c = np.cumsum(np.pad(a, pad, mode="edge"), axis=axis)
            hi = np.take(c, range(2 * r + 1, c.shape[axis]), axis=axis)
            lo = np.take(c, range(0, c.shape[axis] - 2 * r - 1), axis=axis)
            a = (hi - lo) / (2 * r + 1)
    return a


def over_background(src, dst, bg=BG):
    """floor.png: the render over near-white, with a faint soft shadow round the building."""
    import numpy as np
    img = bpy.data.images.load(src)
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(h, w, 4)
    a = px[..., 3]
    shadow = np.roll(blur(a, max(4, w // 160)), (-max(2, w // 400), max(2, w // 400)), axis=(0, 1)) * 0.22
    base = np.array(bg, dtype=np.float32)[None, None, :] * (1 - shadow[..., None])
    px[..., :3] = px[..., :3] * a[..., None] + base * (1 - a[..., None])
    px[..., 3] = 1.0
    out = bpy.data.images.new("bg", w, h, alpha=False)
    out.pixels.foreach_set(px.ravel())
    out.filepath_raw = dst
    out.file_format = "PNG"
    out.save()


FLOOR_BOX = None


def floor_box():
    xs, ys = [], []
    for apt in DATA["apartments"]:
        for room in apt["rooms"]:
            for r in room["rects"]:
                xs += [r[0], r[2]]
                ys += [r[1], r[3]]
    for f in DATA["core"]["features"]:
        xs += [f["rect"][0], f["rect"][2]]
        ys += [f["rect"][1], f["rect"][3]]
    m = 0.9
    return (min(xs) - m, min(ys) - m, max(xs) + m, max(ys) + m)


def polygons():
    fb = floor_box()
    v = view(*fb, width_px=FLOOR_W)
    floor = {"image": "floor.png", "image_alpha": "floor-alpha.png", "width": v["width"], "height": v["height"],
             "transform": {"px_per_m": v["px_per_m"], "x0": v["x0"], "y1": v["y1"],
                           "formula": "px = (x - x0) * px_per_m; py = (y1 - y) * px_per_m (building metres, x east, y north)"},
             "apartments": {}}
    units = {}
    for apt in DATA["apartments"]:
        rects = [r for room in apt["rooms"] for r in room["rects"]]
        pts = outline(rects)
        rooms_m = [(room, outline(room["rects"])) for room in apt["rooms"]]
        floor["apartments"][apt["type"]] = {
            "type": apt["type"], "id_pattern": "{tower}-F{floor:02d}-" + apt["type"], "example_id": apt["id"],
            "position": apt["position"], "area_m2": apt["area_m2"],
            "points": to_px(pts, v), "label_at": to_px([centroid(pts)], v)[0],
            "rooms": [{"name": r["name"], "name_en": r["name_en"], "kind": r["kind"], "area_m2": r["area_m2"],
                       "points": to_px(p, v)} for r, p in rooms_m],
        }
        uv = unit_view(apt)
        units[apt["type"]] = {
            "image": f"unit-{apt['type']}.png", "width": uv["width"], "height": uv["height"],
            "transform": {"px_per_m": uv["px_per_m"], "x0": uv["x0"], "y1": uv["y1"]},
            "outline": to_px(pts, uv),
            "rooms": [{"name": r["name"], "name_en": r["name_en"], "kind": r["kind"], "area_m2": r["area_m2"],
                       "points": to_px(p, uv), "label_at": to_px([centroid(p)], uv)[0]} for r, p in rooms_m],
        }
    data = {
        "about": "Outlines over the plan renders in image pixels (origin top left, y down). Apartment outlines are "
                 "the union of their rooms at wall centre lines. Every typical floor (2-14) of every tower has this "
                 "plan; tower C is the same plan turned half round, so for it rotate the image 180 degrees. "
                 "Apartment ids: id_pattern with tower A/B/C and the two-digit floor, e.g. B-F07-2A.",
        "tower": DATA["tower"], "floor_rendered": DATA["floor"],
        "floor": floor, "units": units,
        "by_id_pattern": {"{tower}-F{floor:02d}-" + a["type"]: a["type"] for a in DATA["apartments"]},
    }
    with open(os.path.join(OUT, "polygons.json"), "w") as f:
        json.dump(data, f, indent=1)
    check_page(data)
    return data


def unit_view(apt):
    rects = [r for room in apt["rooms"] for r in room["rects"]]
    m = 0.45
    return view(min(r[0] for r in rects) - m, min(r[1] for r in rects) - m,
                max(r[2] for r in rects) + m, max(r[3] for r in rects) + m, long_px=UNIT_LONG)


def check_page(data):
    html = """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Plan renders: polygon check</title>
<style>
 body { margin: 0; font: 14px system-ui, sans-serif; background: #e9e6e1; color: #222; }
 header { padding: 10px 16px; display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
 button { border: 1px solid #bbb; background: #fff; border-radius: 4px; padding: 4px 10px; cursor: pointer; }
 button.on { background: #222; color: #fff; }
 .stage { position: relative; margin: 0 16px 16px; display: inline-block; }
 .stage img { display: block; max-width: calc(100vw - 32px); height: auto; }
 .stage svg { position: absolute; inset: 0; width: 100%; height: 100%; }
 polygon { fill: rgba(40, 110, 220, 0.0); stroke: rgba(30, 90, 200, 0.85); stroke-width: 2; vector-effect: non-scaling-stroke; cursor: pointer; }
 polygon:hover { fill: rgba(40, 110, 220, 0.28); }
 text { font: 600 26px system-ui, sans-serif; fill: #12306b; paint-order: stroke; stroke: #fff; stroke-width: 5px; pointer-events: none; }
 #info { margin-left: 12px; }
</style></head><body>
<header id="tabs"></header>
<div class="stage"><img id="img"><svg id="svg"></svg></div>
<script>
const DATA = __DATA__;
const tabs = document.getElementById("tabs"), img = document.getElementById("img"), svg = document.getElementById("svg");
const info = document.createElement("span"); info.id = "info";
function show(key) {
  [...tabs.querySelectorAll("button")].forEach((b) => b.classList.toggle("on", b.dataset.k === key));
  const v = key === "floor" ? DATA.floor : DATA.units[key];
  img.src = v.image;
  svg.setAttribute("viewBox", `0 0 ${v.width} ${v.height}`);
  const shapes = key === "floor"
    ? Object.values(v.apartments).map((a) => ({ pts: a.points, label: a.type, at: a.label_at, tip: `${a.type} ${a.area_m2} m2 ${a.position}` }))
    : v.rooms.map((r) => ({ pts: r.points, label: r.name_en, at: r.label_at, tip: `${r.name_en} (${r.name}) ${r.area_m2} m2` }));
  svg.innerHTML = shapes.map((s) => `<polygon points="${s.pts.map((p) => p.join(",")).join(" ")}"><title>${s.tip}</title></polygon>` +
    `<text x="${s.at[0]}" y="${s.at[1]}" text-anchor="middle" style="font-size:${key === "floor" ? 34 : 22}px">${s.label}</text>`).join("");
  svg.querySelectorAll("polygon").forEach((p, i) => p.addEventListener("mouseenter", () => info.textContent = shapes[i].tip));
}
for (const k of ["floor", ...Object.keys(DATA.units)]) {
  const b = document.createElement("button"); b.textContent = k === "floor" ? "Whole floor" : "Unit " + k; b.dataset.k = k;
  b.onclick = () => show(k); tabs.appendChild(b);
}
tabs.appendChild(info);
show("floor");
</script></body></html>
"""
    with open(os.path.join(OUT, "check.html"), "w") as f:
        f.write(html.replace("__DATA__", json.dumps(data)))


def main():
    t_all = time.time()
    data = polygons()
    times = {}
    if ONLY != "polygons":
        build()
        lights()
        if "crop" in opts:      # a close-up for checking detail: --crop x0,y0,x1,y1
            view(*[float(v) for v in opts["crop"].split(",")], long_px=UNIT_LONG)
            times["crop"] = render(os.path.join(OUT, "crop.png"))
        if "crop" not in opts and ONLY in ("all", "floor"):
            for c in COLL.values():
                c.hide_render = False
            view(*floor_box(), width_px=FLOOR_W)
            cy.samples = SAMPLES
            alpha = os.path.join(OUT, "floor-alpha.png")
            times["floor"] = render(alpha)
            over_background(alpha, os.path.join(OUT, "floor.png"))
        if "crop" not in opts and ONLY in ("all", "units"):
            cy.samples = max(16, SAMPLES * 3 // 4)
            for apt in DATA["apartments"]:
                if TYPES and apt["type"] not in TYPES:
                    continue
                for name, c in COLL.items():
                    c.hide_render = not (name == "apt-" + apt["type"] or name in ("stage", "upper"))
                unit_view(apt)
                times[apt["type"]] = render(os.path.join(OUT, f"unit-{apt['type']}.png"))
    print("PLANS times", json.dumps({k: round(v, 1) for k, v in times.items()}),
          f"total {time.time() - t_all:.1f}s")


main()
