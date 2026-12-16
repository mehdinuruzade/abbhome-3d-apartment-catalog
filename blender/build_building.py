"""Residential tower model, generated from the parameters below.

Run headless:
    Blender --background blender/building.blend --python blender/build_building.py
or paste into Blender's Text Editor and press Run Script.

Re-running is safe: everything in the generated collections is deleted and rebuilt.

Coordinates (metres): x runs west -> east (0 = west face), y runs south -> north
(0 = south face), z is up (0 = ground). The south face is the "front" render
(references/01_south_elevation.webp); Blender's Front view looks at it.

All dimensions were measured from the two straight-on renders at 105 px per
floor, and are written in units of a 3.2 m floor. The typical floor plan
(data/typical_floor_plan.json) shows 22 risers of 15 cm, i.e. 3.3 m floors, so
SCALE stretches every output to real metres. Depth (north-south) and the
side-slot positions come from solving the cameras of the two perspective renders
(02 and 06) against their rooflines: 12 corner points fit to ~2 px RMS. Bay
positions on the east and west faces are read from references 03 and 07.
"""

import importlib
import json
import math
import os
import random
import sys
import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(bpy.data.filepath))
import site_context                    # noqa: E402  (the real surroundings, from OpenStreetMap)
importlib.reload(site_context)         # pick up edits when re-run inside one Blender session

# ---------------------------------------------------------------- dimensions --

SCALE = 3.3 / 3.2     # measured units -> metres (floor plan: 22 risers x 15 cm)

WIDTH = 33.5          # east-west, measured
DEPTH = 26.2          # north-south, from the camera solve

GROUND_H = 5.6        # ground floor (shops), floor-to-floor
FLOOR_H = 3.2         # residential floors
TOP_FLOOR = 14        # ground floor is floor 1

BAND_H = 0.6          # beige slab band at the top of each floor
GLASS_INSET = 0.35    # window plane behind the face of the piers
LOGGIA_DEPTH = 1.45   # back wall of recessed balconies
TERRACE_INSET = 1.5   # floor-2 glazing behind its terrace
GROUND_INSET = 1.2    # ground-floor shopfront wall behind the columns
CROWN_INSET = 1.6     # back wall of the loggias behind the two-storey crown frame
MASS_INSET = 1.5      # solid interior behind every recess
FRAME_W = 0.06        # window and door frame profile

FASCIA = (4.1, 5.0)         # brown band over the shopfronts
CROWN_BEAM = (48.9, 50.0)   # frame head beam on top of the crown
SLOT_TOP = 48.6             # recessed dark slots between the blocks
SLOT_INSET = 1.2
NORTH_CORE_TOP = 52.2       # dark wood-clad volume in the middle of the north face
BALCONY_DEPTH = 1.3


def floor_base(n):
    return 0.0 if n == 1 else GROUND_H + (n - 2) * FLOOR_H


def floor_top(n):
    return floor_base(n + 1)


TYPICAL_BOTTOM = floor_base(2)     # 5.6
CROWN_BOTTOM = floor_base(13)      # 40.8, the two-storey crown starts here
ROOF = floor_top(TOP_FLOOR)        # 47.2

# --------------------------------------------------------------- plan blocks --
# Four corner blocks around a cross of recessed slots, plus a projecting volume
# in the middle of the north face. Faces: S/N run along x, W/E run along y.

SLOT_S = (18.3, 21.1)      # x extent of the slot in the south face
SLOT_EW = (15.0, 17.9)     # y extent of the slots in the east and west faces (camera solve)

BLOCKS = {
    "SW": {"x": (0.0, SLOT_S[0]), "y": (0.0, SLOT_EW[0]), "faces": ("S", "W"), "crown": "frame"},
    "SE": {"x": (SLOT_S[1], WIDTH), "y": (0.0, SLOT_EW[0]), "faces": ("S", "E"), "crown": "frame"},
    "NW": {"x": (0.0, 12.45), "y": (SLOT_EW[1], DEPTH), "faces": ("N", "W"), "crown": "glass"},
    "NE": {"x": (21.2, WIDTH), "y": (SLOT_EW[1], DEPTH), "faces": ("N", "E"), "crown": "frame"},
}
NORTH_CORE = {"x": (12.45, 21.4), "y": (SLOT_EW[1], DEPTH + 0.6)}

# ------------------------------------------------------------ facade layouts --
# Every face of floors 2-12, left to right along its axis (x for S/N, y for W/E),
# as (start, end, type, options). Types:
#   pier    beige panel between bays
#   window  floor-to-ceiling window; "mullion" = position of the vertical bar
#   wood    narrow wood-clad strip
#   loggia  recessed balcony with railing and a door; "louver" = (start, end) of
#           the horizontal-slat screen inside the bay (the whole bay = corner screen)
# "slab": True gives a window bay the dark balcony slab of its neighbour.

FACADES = {
    ("SW", "S"): [
        (0.0, 0.88, "pier"), (0.88, 2.0, "loggia", {}),
        (2.0, 3.95, "window", {"mullion": 2.92, "slab": True}),
        (3.95, 5.9, "pier"), (5.9, 8.78, "loggia", {"louver": (5.9, 7.11)}),
        (8.78, 9.27, "pier"), (9.27, 10.85, "window", {"mullion": 9.9}),
        (10.85, 12.8, "pier"), (12.8, 14.32, "window", {"mullion": 13.4}),
        (14.32, 15.08, "wood"), (15.08, 17.81, "window", {"mullion": 15.68}),
        (17.81, 18.3, "pier"),
    ],
    ("SE", "S"): [
        (21.1, 22.16, "pier"), (22.16, 23.83, "window", {"mullion": 22.77}),
        (23.83, 24.74, "pier"), (24.74, 27.63, "loggia", {"louver": (26.41, 27.63)}),
        (27.63, 28.39, "pier"), (28.39, 31.06, "window", {"mullion": 29.0}),
        (31.06, 31.82, "pier"), (31.82, 33.04, "loggia", {"louver": (31.82, 33.04)}),
        (33.04, 33.5, "pier"),
    ],
    ("NE", "N"): [
        (21.2, 22.15, "pier"), (22.15, 23.76, "window", {"mullion": 22.99}),
        (23.76, 24.22, "pier"), (24.22, 27.0, "window", {"mullion": 26.23}),
        (27.0, 28.55, "pier"), (28.55, 31.34, "window", {"mullion": 30.66}),
        (31.34, 31.8, "pier"), (31.8, 33.04, "loggia", {"louver": (31.8, 33.04)}),
        (33.04, 33.5, "pier"),
    ],
    ("NW", "N"): [
        (0.0, 0.51, "pier"), (0.51, 1.65, "loggia", {"louver": (0.51, 1.65)}),
        (1.65, 2.27, "pier"), (2.27, 4.96, "window", {"mullion": 2.9}),
        (4.96, 5.52, "pier"), (5.52, 8.14, "window", {"mullion": 6.1}),
        (8.14, 9.47, "pier"), (9.47, 11.08, "window", {"mullion": 10.3}),
        (11.08, 12.45, "pier"),
    ],
    ("SW", "W"): [
        (0.0, 1.22, "pier"), (1.22, 5.94, "loggia", {"louver": (4.9, 5.94)}),
        (5.94, 6.47, "pier"), (6.47, 7.97, "window", {"mullion": 7.4}),
        (7.97, 10.47, "pier"), (10.47, 12.09, "window", {"mullion": 11.0}),
        (12.09, 12.81, "wood"), (12.81, 14.47, "window", {"mullion": 13.4}),
        (14.47, 15.0, "pier"),
    ],
    ("NW", "W"): [
        (17.9, 18.68, "pier"), (18.68, 20.5, "window", {"mullion": 19.3}),
        (20.5, 21.18, "pier"), (21.18, 25.73, "loggia", {"louver": (21.18, 22.5)}),
        (25.73, 26.2, "pier"),
    ],
    ("SE", "E"): [
        (0.0, 0.3, "pier"), (0.3, 6.05, "loggia", {"louver": (4.87, 6.05)}),
        (6.05, 6.55, "pier"), (6.55, 9.14, "window", {"mullion": 8.5}),
        (9.14, 9.68, "pier"), (9.68, 11.27, "window", {"mullion": 10.3}),
        (11.27, 12.98, "pier"), (12.98, 14.51, "window", {"mullion": 13.6}),
        (14.51, 15.0, "pier"),
    ],
    ("NE", "E"): [
        (17.9, 18.89, "pier"), (18.89, 20.66, "window", {"mullion": 19.5}),
        (20.66, 21.43, "pier"), (21.43, 25.67, "loggia", {"louver": (21.43, 22.67)}),
        (25.67, 26.2, "pier"),
    ],
}

# The crown frame has its own post rhythm on the south face; elsewhere it reuses the piers.
CROWN_POSTS = {
    ("SW", "S"): [(0, 0.82), (4.95, 5.87), (8.81, 9.24), (10.85, 11.76), (17.84, 18.3)],
    ("SE", "S"): [(21.1, 22.7), (24.2, 24.7), (27.6, 28.6), (32.6, 33.5)],
}

# Faces where floor 2 is glazed and set back behind a terrace with a glass railing
# (every face except the south face of SE, which has normal windows), and the
# vertical-slat screens standing on those terraces.
TERRACE_FACES = {("SW", "S"), ("SW", "W"), ("NW", "N"), ("NW", "W"),
                 ("NE", "N"), ("NE", "E"), ("SE", "E")}
TERRACE_SCREENS = {
    ("SW", "S"): [(5.9, 7.26), (12.74, 14.1)],
    ("NE", "N"): [(28.7, 30.2)],
    ("NW", "N"): [(3.5, 4.9)],
}

# Ground floor: columns standing at the face line, and glazed openings in the
# recessed shopfront wall. South and north are measured; east and west are guesses.
GROUND = {
    ("SW", "S"): {"columns": [(0.73, 2.1), (17.6, 18.3)],
                  "openings": [(5.05, 7.26), (9.48, 11.67), (12.89, 15.47), (16.38, 17.6)]},
    ("SE", "S"): {"columns": [(21.19, 22.16), (31.43, 33.5)],
                  "openings": [(22.16, 24.29), (28.54, 29.45)]},
    ("NE", "N"): {"columns": [(21.2, 21.6), (26.7, 28.77), (31.8, 33.5)],
                  "openings": [(25.15, 26.54)]},
    ("NW", "N"): {"columns": [(0.0, 1.03), (11.92, 12.45)],
                  "openings": [(3.82, 5.98), (7.84, 10.93)]},
    ("SW", "W"): {"columns": [(0.0, 1.22), (14.47, 15.0)], "openings": [(3.0, 5.5), (8.5, 11.0)]},
    ("NW", "W"): {"columns": [(17.9, 18.68), (25.73, 26.2)], "openings": [(20.2, 23.2)]},
    ("SE", "E"): {"columns": [(0.0, 0.6), (7.0, 7.8), (14.51, 15.0)],
                  "openings": [(2.5, 5.5), (9.5, 12.5)]},
    ("NE", "E"): {"columns": [(17.9, 18.89), (25.67, 26.2)], "openings": [(20.5, 23.5)]},
}

# Slots: louver screen on one side, a small balcony with a door on the other.
SLOTS = {
    "S": {"plane": ("x", 0.0, -1), "span": SLOT_S, "louver": (18.35, 19.5), "door": (19.8, 20.8)},
    "E": {"plane": ("y", WIDTH, +1), "span": SLOT_EW, "louver": (15.05, 16.1), "door": (16.4, 17.4)},
    "W": {"plane": ("y", 0.0, -1), "span": SLOT_EW, "louver": (15.05, 16.2), "door": (16.5, 17.5)},
}

NORTH_CORE_DOORS = [(12.72, 14.11), (15.1, 16.45), (17.05, 18.44), (19.43, 20.82)]


def m(metres):
    """Metres -> measured units, for plans drawn in metres."""
    return metres / SCALE


# ------------------------------------------------------------------- towers --
# The complex has three identical towers with the same floor plans, laid out
# after the client's aerial view: A is the tower modelled above, its front on
# Ruhulla Axundov street; B stands the same way round along the street to the
# east, joined to A by a one-storey podium; C stands straight behind A across
# the internal street, in line with it, turned to face the other way so that
# the two cores face each other. Each tower's geometry is A's, moved (and for C
# turned) into place.
TOWERS = {
    "A": {"dx": 0.0, "dy": 0.0, "turn": False},
    "B": {"dx": m(66.0), "dy": 0.0, "turn": False},
    "C": {"dx": WIDTH, "dy": DEPTH / 2 + m(61.51), "turn": True},   # x in line with A, centred 61.5 m north
}


def tower_xy(t, x, y):
    """A point of tower A's plan placed in tower t (measured units)."""
    s = TOWERS[t]
    return (s["dx"] - x, s["dy"] - y) if s["turn"] else (x + s["dx"], y + s["dy"])


def tower_rect(t, x0, y0, x1, y1):
    (ax, ay), (bx, by) = tower_xy(t, x0, y0), tower_xy(t, x1, y1)
    return (min(ax, bx), min(ay, by), max(ax, bx), max(ay, by))


# Facades seen from outside a turned tower: its own south (front) faces north.
TURNED = {"S": "N", "N": "S", "E": "W", "W": "E"}


def copy_tower(t):
    """Tower t's parts: every part of tower A built so far, moved into place,
    under the same names prefixed with the tower letter."""
    for (name, mat), boxes in list(_parts.items()):
        if name.startswith(("Site_", "Context_", "B_", "C_", "P_")):
            continue
        out = _parts.setdefault((f"{t}_{name}", mat), [])
        for x0, x1, y0, y1, z0, z1 in boxes:
            ax, ay, bx, by = tower_rect(t, x0, y0, x1, y1)
            out.append((ax, bx, ay, by, z0, z1))
    for (name, mat), items in list(_pieces.items()):
        if name.startswith(("Site_", "Context_", "B_", "C_", "P_")):
            continue
        out = _pieces.setdefault((f"{t}_{name}", mat), [])
        for verts, faces in items:
            out.append(([(*tower_xy(t, x, y), z) for x, y, z in verts], faces))   # a half turn keeps faces outward


# The podium between A and B: shops behind glass, a flat roof with a parapet.
PODIUM = {"x": (WIDTH + m(0.3), m(66.0 - 0.3)), "y": (m(1.5), m(22.0)), "top": GROUND_H}


def build_podium():
    (x0, x1), (y0, y1), top = PODIUM["x"], PODIUM["y"], PODIUM["top"]
    band = top - 1.0
    box("P_glass", "glass", (x0 + 0.1, x1 - 0.1), (y0 + 0.25, y1 - 0.25), (0.0, band))
    box("P_interior", "interior", (x0 + 1.0, x1 - 1.0), (y0 + 1.2, y1 - 1.2), (0.0, band - 0.2))
    box("P_roof", "stone", (x0, x1), (y0, y1), (band, top + 0.2))
    for xs, ys in (((x0, x1), (y0, y0 + 0.3)), ((x0, x1), (y1 - 0.3, y1)), ((x0, x0 + 0.3), (y0, y1)), ((x1 - 0.3, x1), (y0, y1))):
        box("P_parapet", "stone", xs, ys, (top + 0.2, top + 0.7))
    for y in (y0, y1):
        box("P_fascia", "fascia", (x0, x1), (y - 0.06, y + 0.06), (band, band + 0.55))
    # Stone piers every ~6 m along both long faces, slim mullions between them.
    n = max(2, round((x1 - x0) / m(6.0)))
    for k in range(n + 1):
        px = x0 + (x1 - x0) * k / n
        for ya, yb in ((y0, y0 + 0.45), (y1 - 0.45, y1)):
            box("P_piers", "stone", (px - 0.28, px + 0.28), (ya, yb), (0.0, band))
        if k < n:
            mx = px + (x1 - x0) / n / 2
            for ya, yb in ((y0 + 0.18, y0 + 0.3), (y1 - 0.3, y1 - 0.18)):
                box("P_mullions", "frame", (mx - 0.04, mx + 0.04), (ya, yb), (0.0, band))
    for ya, yb in ((y0 + 0.18, y0 + 0.3), (y1 - 0.3, y1 - 0.18)):
        box("P_mullions", "frame", (x0, x1), (ya, yb), (2.6, 2.7))            # transom
    # Air-conditioning plant on the roof.
    for k in range(5):
        cx = x0 + (x1 - x0) * (k + 1) / 6
        box("P_plant", "metal", (cx - 0.7, cx + 0.7), (y0 + 6.0, y0 + 7.0), (top + 0.2, top + 1.1))

# ----------------------------------------------------------------- materials --


def srgb(r, g, b, a=1.0):
    def lin(c):
        c /= 255.0
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (lin(r), lin(g), lin(b), a)


MATERIALS = {
    "stone": {"color": srgb(203, 194, 179), "roughness": 0.75},
    "metal": {"color": srgb(70, 72, 76), "roughness": 0.45, "metallic": 0.5},
    "railing": {"color": srgb(70, 72, 76), "roughness": 0.45, "metallic": 0.5},
    "frame": {"color": srgb(48, 50, 54), "roughness": 0.4, "metallic": 0.5},
    "louver": {"color": srgb(78, 80, 84), "roughness": 0.45, "metallic": 0.5},
    "glass": {"color": srgb(70, 85, 100), "roughness": 0.04, "metallic": 0.6},
    "glass_rail": {"color": srgb(190, 215, 225, 0.2), "roughness": 0.03},
    "wood": {"color": srgb(152, 138, 124), "roughness": 0.7},
    "wood_dark": {"color": srgb(118, 104, 94), "roughness": 0.7},
    "fascia": {"color": srgb(172, 144, 122), "roughness": 0.6},
    "interior": {"color": srgb(40, 40, 42), "roughness": 0.9},
    # site
    "ground": {"color": srgb(178, 171, 156), "roughness": 1.0},
    "footpath": {"color": srgb(170, 168, 162), "roughness": 0.9},
    "paving": {"color": srgb(158, 160, 162), "roughness": 0.9},
    "asphalt": {"color": srgb(78, 80, 84), "roughness": 0.95},
    "grass": {"color": srgb(98, 120, 76), "roughness": 1.0},
    "curb": {"color": srgb(186, 184, 178), "roughness": 0.85},
    "hedge": {"color": srgb(56, 84, 48), "roughness": 1.0},
    "flowers": {"color": srgb(138, 94, 98), "roughness": 1.0},
    "fence": {"color": srgb(218, 212, 200), "roughness": 0.8},
    "bark": {"color": srgb(92, 74, 60), "roughness": 1.0},
    "foliage": {"color": srgb(76, 104, 62), "roughness": 1.0},
    "foliage_dark": {"color": srgb(48, 72, 52), "roughness": 1.0},
    "context": {"color": srgb(214, 214, 208), "roughness": 0.9},
    "context_roof": {"color": srgb(120, 122, 124), "roughness": 0.9},
    # parked cars (Blender renders only; same paints as the viewer's CAR_PAINT)
    **{f"car_{i}": {"color": srgb(*c), "roughness": 0.35, "metallic": 0.4} for i, c in enumerate([
        (235, 235, 232), (178, 182, 186), (30, 32, 35), (80, 84, 90), (150, 32, 30), (40, 70, 130), (200, 186, 160)])},
    "car_glass": {"color": srgb(30, 36, 44), "roughness": 0.1, "metallic": 0.5},
    "paint": {"color": srgb(232, 232, 226), "roughness": 0.7},         # parking bay lines
    "rubber": {"color": srgb(176, 92, 78), "roughness": 0.95},         # playground surfacing
    "play": {"color": srgb(226, 176, 52), "roughness": 0.6},           # play equipment
}


def get_material(name):
    spec = MATERIALS[name]
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.diffuse_color = spec["color"]          # used by Workbench / viewport
    if mat.node_tree is None:
        mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = spec["color"]
        bsdf.inputs["Roughness"].default_value = spec["roughness"]
        bsdf.inputs["Metallic"].default_value = spec.get("metallic", 0.0)
        bsdf.inputs["Alpha"].default_value = spec["color"][3]
    if spec["color"][3] < 1.0 and hasattr(mat, "surface_render_method"):
        mat.surface_render_method = "BLENDED"
    return mat

# ------------------------------------------------------------------ geometry --
# Boxes are collected per (object name, material) and written as one mesh each,
# so the outliner stays readable: e.g. "SW_piers", "SW_louvers", "NC_railings".

_parts = {}


def box(obj_name, mat, x, y, z):
    (x0, x1), (y0, y1), (z0, z1) = sorted(x), sorted(y), sorted(z)
    if x1 - x0 < 1e-4 or y1 - y0 < 1e-4 or z1 - z0 < 1e-4:
        return
    _parts.setdefault((obj_name, mat), []).append((x0, x1, y0, y1, z0, z1))


_pieces = {}          # non-box geometry, also merged per (object name, material)


def piece(obj_name, mat, verts, faces):
    _pieces.setdefault((obj_name, mat), []).append((verts, faces))


def prism(obj_name, mat, outline, z0, z1):
    """Vertical extrusion of a counter-clockwise 2D outline."""
    n = len(outline)
    verts = [(x, y, z0) for x, y in outline] + [(x, y, z1) for x, y in outline]
    faces = [tuple(reversed(range(n))), tuple(range(n, 2 * n))]
    faces += [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]
    piece(obj_name, mat, verts, faces)


def rounded_rect(x0, y0, x1, y1, r, seg=5):
    pts = []
    for cx, cy, a0 in ((x1 - r, y0 + r, -90), (x1 - r, y1 - r, 0), (x0 + r, y1 - r, 90), (x0 + r, y0 + r, 180)):
        for k in range(seg + 1):
            a = math.radians(a0 + 90 * k / seg)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def lathe(obj_name, mat, cx, cy, profile, seg=10):
    """Surface of revolution about a vertical axis; profile = [(radius, z), ...] bottom to top."""
    verts = [(cx + r * math.cos(2 * math.pi * k / seg), cy + r * math.sin(2 * math.pi * k / seg), z)
             for r, z in profile for k in range(seg)]
    rings = len(profile)
    faces = [(j * seg + k, j * seg + (k + 1) % seg, (j + 1) * seg + (k + 1) % seg, (j + 1) * seg + k)
             for j in range(rings - 1) for k in range(seg)]
    faces += [tuple(reversed(range(seg))), tuple(range((rings - 1) * seg, rings * seg))]
    piece(obj_name, mat, verts, faces)


def vault(obj_name, mat, cx, base, r_in, r_out, y0, y1, seg=16):
    """Half-cylinder running along y: one surface when r_in == r_out, otherwise
    a solid arch band of that thickness (the ribs)."""
    def arc(r, y):
        return [(cx + r * math.cos(math.pi * k / seg), y, base + r * math.sin(math.pi * k / seg))
                for k in range(seg + 1)]
    m = seg + 1
    if r_in == r_out:
        verts = arc(r_in, y0) + arc(r_in, y1)
        faces = [(k + 1, k, m + k, m + k + 1) for k in range(seg)]
    else:
        verts = arc(r_out, y0) + arc(r_out, y1) + arc(r_in, y0) + arc(r_in, y1)
        o0, o1, i0, i1 = 0, m, 2 * m, 3 * m
        faces = [(o0 + k + 1, o0 + k, o1 + k, o1 + k + 1) for k in range(seg)]
        faces += [(i0 + k, i0 + k + 1, i1 + k + 1, i1 + k) for k in range(seg)]
        faces += [(o0 + k, o0 + k + 1, i0 + k + 1, i0 + k) for k in range(seg)]
        faces += [(i1 + k, i1 + k + 1, o1 + k + 1, o1 + k) for k in range(seg)]
    piece(obj_name, mat, verts, faces)


def frame_of(block, face):
    """A face plane as (axis it runs along, plane coordinate, outward sign)."""
    bx, by = BLOCKS[block]["x"], BLOCKS[block]["y"]
    return {"S": ("x", by[0], -1), "N": ("x", by[1], +1),
            "W": ("y", bx[0], -1), "E": ("y", bx[1], +1)}[face]


def on_plane(obj_name, mat, plane, span, z, depth):
    """Box on a face plane: `span` along it, `depth` = (front, back) measured
    inward from the plane (negative front = standing proud of it)."""
    axis, coord, sign = plane
    across = (coord - sign * depth[0], coord - sign * depth[1])
    if axis == "x":
        box(obj_name, mat, span, across, z)
    else:
        box(obj_name, mat, across, span, z)


def face_span(block, face):
    b = BLOCKS[block]
    return b["x"] if face in "SN" else b["y"]


def shrunk(block, amount, faces=None):
    """Block footprint pulled in by `amount` on its exterior faces only
    (or only on `faces`, if given)."""
    b = BLOCKS[block]
    (x0, x1), (y0, y1) = b["x"], b["y"]
    f = b["faces"] if faces is None else faces
    return ((x0 + amount * ("W" in f), x1 - amount * ("E" in f)),
            (y0 + amount * ("S" in f), y1 - amount * ("N" in f)))


def bays(block, face):
    return [(a, b, t, rest[0] if rest else {}) for a, b, t, *rest in FACADES[(block, face)]]


def gaps(span, solids):
    """The parts of `span` not covered by the sorted `solids`."""
    out, cur = [], span[0]
    for a, b in sorted(solids):
        if a > cur + 1e-3:
            out.append((cur, a))
        cur = max(cur, b)
    if span[1] > cur + 1e-3:
        out.append((cur, span[1]))
    return out

# ------------------------------------------------------------------- modules --


def window(p, plane, span, zb, zt, mullion=None, transom=0.8, depth=GLASS_INSET):
    a, b = span
    on_plane(f"{p}_glass", "glass", plane, span, (zb, zt), (depth, depth + 0.05))
    fr = (depth - 0.05, depth)
    for s in ((a, a + FRAME_W), (b - FRAME_W, b)):
        on_plane(f"{p}_frames", "frame", plane, s, (zb, zt), fr)
    for zz in ((zb, zb + FRAME_W), (zt - FRAME_W, zt)):
        on_plane(f"{p}_frames", "frame", plane, span, zz, fr)
    if transom:
        on_plane(f"{p}_frames", "frame", plane, span, (zb + transom, zb + transom + FRAME_W), fr)
    if mullion:
        on_plane(f"{p}_frames", "frame", plane, (mullion - FRAME_W / 2, mullion + FRAME_W / 2), (zb, zt), fr)


def door(p, plane, span, zb, zt, depth):
    """Two-leaf glazed door with a fanlight."""
    a, b = span
    window(p, plane, span, zb, zt, mullion=(a + b) / 2, transom=None, depth=depth)
    on_plane(f"{p}_frames", "frame", plane, span, (zt - 0.45, zt - 0.45 + FRAME_W), (depth - 0.05, depth))


def railing(p, plane, span, z0, depth, height=1.05, pitch=0.14):
    a, b = span
    d = (depth, depth + 0.05)
    on_plane(f"{p}_railings", "railing", plane, span, (z0 + height - 0.05, z0 + height), d)
    on_plane(f"{p}_railings", "railing", plane, span, (z0 + 0.08, z0 + 0.12), d)
    n = max(1, round((b - a) / pitch))
    for i in range(n + 1):
        x = a + (b - a) * i / n
        on_plane(f"{p}_railings", "railing", plane, (x - 0.012, x + 0.012), (z0, z0 + height),
                 (depth + 0.012, depth + 0.037))


def louver(p, plane, span, z0, z1, depth=(0.04, 0.12), pitch=0.12):
    """Horizontal-slat screen in a thin frame."""
    a, b = span
    for s in ((a, a + 0.05), (b - 0.05, b)):
        on_plane(f"{p}_louvers", "louver", plane, s, (z0, z1), depth)
    z = z0 + pitch / 2
    while z < z1 - 0.03:
        on_plane(f"{p}_louvers", "louver", plane, (a + 0.05, b - 0.05), (z - 0.025, z + 0.025), depth)
        z += pitch


def screen(p, plane, span, z0, z1, depth=(0.12, 0.22), pitch=0.12):
    """Vertical-slat screen (the ones standing on the floor-2 terraces)."""
    a, b = span
    x = a + 0.02
    while x < b:
        on_plane(f"{p}_louvers", "louver", plane, (x - 0.02, x + 0.02), (z0, z1), depth)
        x += pitch
    for zz in ((z0, z0 + 0.06), (z1 - 0.06, z1)):
        on_plane(f"{p}_louvers", "louver", plane, span, zz, depth)


def loggia(p, plane, span, zb, zt, louver_span=None):
    a, b = span
    on_plane(f"{p}_loggia_walls", "wood", plane, span, (zb, zt), (LOGGIA_DEPTH, LOGGIA_DEPTH + 0.05))
    for s in ((a, a + 0.05), (b - 0.05, b)):
        on_plane(f"{p}_loggia_walls", "stone", plane, s, (zb, zt), (GLASS_INSET, LOGGIA_DEPTH))
    open_a, open_b = a, b
    if louver_span:
        louver(p, plane, louver_span, zb, zt)
        if abs(louver_span[0] - a) < 1e-3:
            open_a = louver_span[1]
        else:
            open_b = louver_span[0]
    width = open_b - open_a
    if width < 0.5:
        return
    railing(p, plane, (open_a, open_b), zb, 0.06)
    n = max(1, int(width / 2.4))
    door_w = min(1.4, width / n - 0.3)
    for i in range(n):
        c = open_a + (i + 0.5) * width / n
        door(p, plane, (c - door_w / 2, c + door_w / 2), zb, zb + 2.4, LOGGIA_DEPTH - 0.02)


def shopfront(p, plane, span, z0, z1, depth):
    a, b = span
    on_plane(f"{p}_glass", "glass", plane, span, (z0, z1), (depth - 0.06, depth - 0.02))
    fr = (depth - 0.1, depth - 0.06)
    n = max(1, round((b - a) / 1.4))
    for i in range(n + 1):
        x = a + (b - a) * i / n
        on_plane(f"{p}_frames", "frame", plane, (x - 0.04, x + 0.04), (z0, z1), fr)
    for zz in ((z1 - 0.08, z1), (z1 - 0.95, z1 - 0.89)):
        on_plane(f"{p}_frames", "frame", plane, span, zz, fr)

# ------------------------------------------------------------------ builders --


def build_ground_face(name, face, plane):
    span = face_span(name, face)
    g = GROUND[(name, face)]
    on_plane(f"{name}_ground_wall", "stone", plane, span, (0, FASCIA[0]), (GROUND_INSET, MASS_INSET))
    for o in g["openings"]:
        shopfront(name, plane, o, 0.0, 3.9, GROUND_INSET)
    on_plane(f"{name}_fascia", "fascia", plane, span, FASCIA, (GROUND_INSET - 0.05, MASS_INSET))
    for c in g["columns"]:
        on_plane(f"{name}_columns", "stone", plane, c, (0, FASCIA[1]), (0, GROUND_INSET))
    on_plane(f"{name}_bands", "stone", plane, span, (FASCIA[1], TYPICAL_BOTTOM), (-0.06, MASS_INSET))


def build_terrace_floor(name, face, plane, piers):
    zb, zt = floor_base(2), floor_top(2) - BAND_H
    span = (piers[0][1], piers[-1][0])
    on_plane(f"{name}_glass", "glass", plane, span, (zb, zt), (TERRACE_INSET, TERRACE_INSET + 0.05))
    fr = (TERRACE_INSET - 0.05, TERRACE_INSET)
    n = max(1, round((span[1] - span[0]) / 1.3))
    for i in range(n + 1):
        x = span[0] + (span[1] - span[0]) * i / n
        on_plane(f"{name}_frames", "frame", plane, (x - 0.035, x + 0.035), (zb, zt), fr)
    for zz in ((zb, zb + FRAME_W), (zt - FRAME_W, zt)):
        on_plane(f"{name}_frames", "frame", plane, span, zz, fr)
    on_plane(f"{name}_railings_glass", "glass_rail", plane, span, (zb, zb + 1.1), (0.05, 0.09))
    for s in TERRACE_SCREENS.get((name, face), []):
        screen(name, plane, s, zb, zt)


def build_typical_face(name, face, plane):
    terrace = (name, face) in TERRACE_FACES
    bl = bays(name, face)
    piers = [(a, b) for a, b, t, _ in bl if t == "pier"]

    for i, p in enumerate(piers):
        end = i in (0, len(piers) - 1)
        if terrace and end:
            on_plane(f"{name}_piers", "stone", plane, p, (TYPICAL_BOTTOM, floor_top(2)), (0, TERRACE_INSET))
        z0 = floor_top(2) if terrace else TYPICAL_BOTTOM
        on_plane(f"{name}_piers", "stone", plane, p, (z0, CROWN_BOTTOM), (0, GLASS_INSET))

    if terrace:
        build_terrace_floor(name, face, plane, piers)
    for n in range(3 if terrace else 2, 13):
        zb, zt = floor_base(n), floor_top(n) - BAND_H
        for a, b, t, o in bl:
            if t == "window":
                window(name, plane, (a, b), zb, zt, o.get("mullion"))
            elif t == "wood":
                on_plane(f"{name}_wood", "wood", plane, (a, b), (zb, zt), (0.25, GLASS_INSET + 0.05))
            elif t == "loggia":
                loggia(name, plane, (a, b), zb, zt, o.get("louver"))

    # Slab bands. The facade reads in two-storey frames: bands at the top of even
    # floors run through in beige; at the top of odd floors the balcony bays get a
    # dark slab instead.
    for m in range(2, 13):
        zz = (floor_top(m) - BAND_H, floor_top(m))
        front = -0.06 if m % 2 == 0 else -0.03
        for a, b, t, o in bl:
            back = LOGGIA_DEPTH if t == "loggia" else GLASS_INSET
            if m == 12:
                back = CROWN_INSET
            elif m == 2 and terrace:
                back = TERRACE_INSET
            dark = m % 2 == 1 and (t == "loggia" or o.get("slab"))
            on_plane(f"{name}_slabs" if dark else f"{name}_bands", "metal" if dark else "stone",
                     plane, (a, b), zz, (front, back))


def build_crown_face(name, face, plane):
    span = face_span(name, face)
    if BLOCKS[name]["crown"] == "glass":
        # Fully glazed two-storey corner (north-west penthouse).
        on_plane(f"{name}_crown_glass", "glass", plane, span, (CROWN_BOTTOM, CROWN_BEAM[0]), (0.15, 0.2))
        lo, hi = span
        n = max(1, round((hi - lo) / 2.6))
        for i in range(n + 1):
            k = lo + (hi - lo) * i / n
            on_plane(f"{name}_frames", "frame", plane, (max(lo, k - 0.07), min(hi, k + 0.07)),
                     (CROWN_BOTTOM, CROWN_BEAM[0]), (0.05, 0.15))
        on_plane(f"{name}_frames", "frame", plane, span, (floor_base(14) - 0.3, floor_base(14)), (0.0, 0.15))
        on_plane(f"{name}_railings_glass", "glass_rail", plane, span,
                 (floor_base(14), floor_base(14) + 1.1), (-0.25, -0.21))
        on_plane(f"{name}_crown_frame", "stone", plane, span, CROWN_BEAM, (-0.06, 0.6))
        return

    posts = CROWN_POSTS.get((name, face)) or [(a, b) for a, b, t, _ in bays(name, face) if t == "pier"]
    for p in posts:
        on_plane(f"{name}_crown_frame", "stone", plane, p, (CROWN_BOTTOM, CROWN_BEAM[0]), (0, CROWN_INSET))
    on_plane(f"{name}_crown_frame", "stone", plane, span, CROWN_BEAM, (-0.06, CROWN_INSET))
    # Floor 14 balcony slab with a metal railing; floor 13 has a glass railing.
    on_plane(f"{name}_slabs", "metal", plane, span, (floor_base(14) - 0.3, floor_base(14)), (0.05, CROWN_INSET))
    for a, b in gaps(span, posts):
        railing(name, plane, (a, b), floor_base(14), 0.1)
        on_plane(f"{name}_railings_glass", "glass_rail", plane, (a, b),
                 (CROWN_BOTTOM, CROWN_BOTTOM + 1.1), (0.1, 0.14))
        n = max(1, round((b - a) / 3.2))
        w = min(1.5, (b - a) / n - 0.4)
        for i in range(n):
            c = a + (i + 0.5) * (b - a) / n
            for fl in (13, 14):
                door(name, plane, (c - w / 2, c + w / 2), floor_base(fl), floor_base(fl) + 2.45,
                     CROWN_INSET - 0.02)


def build_block(name):
    b = BLOCKS[name]
    mx, my = shrunk(name, MASS_INSET)
    box(f"{name}_interior", "interior", mx, my, (0, CROWN_BOTTOM))
    if b["crown"] == "frame":
        cx, cy = shrunk(name, CROWN_INSET)
        box(f"{name}_crown_wall", "wood", cx, cy, (CROWN_BOTTOM, CROWN_BEAM[0]))
    else:
        cx, cy = shrunk(name, 0.2)
        box(f"{name}_interior", "interior", cx, cy, (CROWN_BOTTOM, CROWN_BEAM[0]))
    for face in b["faces"]:
        plane = frame_of(name, face)
        build_ground_face(name, face, plane)
        build_typical_face(name, face, plane)
        build_crown_face(name, face, plane)


def build_slots():
    # Volumes filling the recessed slots: stone at shop level, dark above.
    for x, y in ((SLOT_S, (SLOT_INSET, SLOT_EW[0])), ((SLOT_INSET, WIDTH - SLOT_INSET), SLOT_EW)):
        box("Slots_body", "stone", x, y, (0, FASCIA[0]))
        box("Slots_body", "fascia", x, y, FASCIA)
        box("Slots_body", "louver", x, y, (FASCIA[1], SLOT_TOP))
    for key, s in SLOTS.items():
        plane, span = s["plane"], s["span"]
        on_plane("Slots_bands", "stone", plane, span, (FASCIA[1], TYPICAL_BOTTOM), (-0.06, MASS_INSET))
        for n in range(2, TOP_FLOOR + 1):
            zb = floor_base(n)
            on_plane("Slots_slabs", "metal", plane, span, (zb - 0.25, zb), (0.35, SLOT_INSET))
            louver("Slots", plane, s["louver"], zb, zb + 2.6, depth=(0.45, 0.53))
            railing("Slots", plane, (s["louver"][1], span[1] - 0.05), zb, 0.4)
            door("Slots", plane, s["door"], zb, zb + 2.4, SLOT_INSET - 0.02)


def build_north_core():
    x, y = NORTH_CORE["x"], NORTH_CORE["y"]
    front = ("x", y[1], +1)
    roof_box = (CROWN_BEAM[0], NORTH_CORE_TOP)
    box("NC_body", "wood_dark", x, y, (FASCIA[1], roof_box[0]))
    for post in ((x[0], x[0] + 0.3), (x[1] - 0.3, x[1])):
        on_plane("NC_posts", "frame", front, post, (FASCIA[1], roof_box[0]), (-0.05, 0.3))
    for n in range(2, TOP_FLOOR + 1):
        z = floor_base(n)
        for d in NORTH_CORE_DOORS:
            door("NC", front, d, z, z + 2.45, -0.02)
        on_plane("NC_balconies", "metal", front, (x[0] + 0.3, x[1] - 0.3), (z - 0.25, z), (-BALCONY_DEPTH, 0))
        railing("NC", front, (x[0] + 0.3, x[1] - 0.3), z, -BALCONY_DEPTH)
    # Rooftop box in stone: a wood panel between two openings with railings.
    box("NC_roof", "stone", x, (y[0], y[1] + 0.03), roof_box)
    z_open = (roof_box[0] + 0.4, NORTH_CORE_TOP - 1.0)
    on_plane("NC_roof_panel", "wood", front, (14.5, 19.35), z_open, (-0.05, 0))
    for d in ((12.9, 14.3), (19.55, 20.95)):
        on_plane("NC_glass", "glass", front, d, z_open, (-0.04, 0))
        railing("NC", front, d, z_open[0], -0.12)
    # Ground floor under the core: recessed wall with two openings, corner columns.
    wall = ("x", DEPTH - GROUND_INSET, +1)
    box("NC_ground_wall", "stone", x, (y[0], DEPTH - GROUND_INSET), (0, FASCIA[0]))
    for o in ((14.0, 17.1), (17.88, 20.98)):
        shopfront("NC", wall, o, 0.0, 3.9, 0.0)
    box("NC_fascia", "fascia", x, (DEPTH - GROUND_INSET - 0.05, DEPTH - GROUND_INSET + 0.05), FASCIA)
    for c in ((x[0], x[0] + 0.45), (x[1] - 0.45, x[1])):
        box("NC_columns", "stone", c, (DEPTH - GROUND_INSET, y[1]), (0, FASCIA[1]))


def build_site(ctx):
    """The project's own landscaping, laid out after the client's aerial view:
    paving round the towers and the podium; the internal street behind them,
    with parking bays; the courtyard beyond it, with lawns, paths, a gazebo and
    a playground; the street-front lawn strip; fences, trees and lamps. Pieces
    that would stand inside a real neighbouring building are left out."""
    def free(*pts):
        return not any(ctx_blocked(ctx, x, y) for x, y in pts)

    box("Site_ground", "ground", (-450, 450), (-450, 450), (-0.3, -0.06))      # well below the streets: the export rounds heights
    for x0, x1, y0, y1 in SITE["paving"]:
        box("Site_paving", "paving", (x0, x1), (y0, y1), (-0.03, 0.0))

    for x0, y0, x1, y1, r in SITE["planters"]:
        if not free((x0, y0), (x1, y0), (x1, y1), (x0, y1)):
            continue
        prism("Site_curbs", "curb", rounded_rect(x0, y0, x1, y1, r), 0.0, 0.3)
        prism("Site_hedges", "hedge", rounded_rect(x0 + 0.25, y0 + 0.25, x1 - 0.25, y1 - 0.25, r - 0.2), 0.3, 1.0)
        prism("Site_flowers", "flowers", rounded_rect(x0 + 0.6, y0 + 0.6, x1 - 0.6, y1 - 0.6, max(0.2, r - 0.6)), 1.0, 1.2)
    for x0, y0, x1, y1, r in SITE["lawns"]:
        prism("Site_lawns", "grass", rounded_rect(x0, y0, x1, y1, r), 0.0, 0.04)
        # A low clipped hedge round the courtyard lawns.
        if y0 > m(40):
            for a, b in zip(rounded_rect(x0, y0, x1, y1, r), rounded_rect(x0, y0, x1, y1, r)[1:]):
                piece("Site_hedges", "hedge", [(a[0], a[1], 0.04), (b[0], b[1], 0.04), (b[0], b[1], 0.55), (a[0], a[1], 0.55)],
                      [(0, 1, 2, 3)])

    # The internal street with kerbs, and parking bays along it.
    for points, width in SITE["roads"]:
        ribbon("Site_roads", "asphalt", points, width, 0.03)
    for x0, x1, y0, y1 in SITE["kerbs"]:
        box("Site_kerbs", "curb", (x0, x1), (y0, y1), (0.0, m(0.15)))
    for x0, x1, y0, y1, bay in SITE["parking"]:
        box("Site_parking", "asphalt", (x0, x1), (y0, y1), (-0.02, m(0.025)))
        rows_along_x = x1 - x0 > y1 - y0            # bays side by side along the longer side
        at, end = (x0, x1) if rows_along_x else (y0, y1)
        while at <= end + 1e-3:
            if rows_along_x:
                box("Site_bay_lines", "paint", (at - 0.05, at + 0.05), (y0 + 0.3, y1 - 0.3), (m(0.025), m(0.032)))
            else:
                box("Site_bay_lines", "paint", (x0 + 0.3, x1 - 0.3), (at - 0.05, at + 0.05), (m(0.025), m(0.032)))
            at += bay

    # Courtyard: playground on rubber surfacing, a hexagonal gazebo.
    (x0, y0, x1, y1) = SITE["playground"]
    prism("Site_playground", "rubber", rounded_rect(x0, y0, x1, y1, 1.5), 0.0, 0.05)
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    box("Site_play", "play", (cx - 4.2, cx - 2.4), (cy - 0.9, cy + 0.9), (0.05, 1.6))         # slide tower
    box("Site_play", "frame", (cx - 2.4, cx + 0.4), (cy - 0.35, cy + 0.35), (0.6, 0.7))       # slide
    for dx in (1.6, 4.4):                                                                    # swing frame
        box("Site_play", "frame", (cx + dx - 0.06, cx + dx + 0.06), (cy - 1.6, cy + 1.6), (2.2, 2.3))
        for dy in (-1.6, 1.6):
            box("Site_play", "frame", (cx + dx - 0.06, cx + dx + 0.06), (cy + dy - 0.06, cy + dy + 0.06), (0.0, 2.2))
    # An umbrella pavilion: a table under a canvas cone on one post.
    ux, uy = SITE["pavilion"]
    lathe("Site_pavilion", "wood", ux, uy, [(1.1, 0.0), (1.1, 0.12)], seg=8)
    lathe("Site_pavilion", "frame", ux, uy, [(0.08, 0.12), (0.06, 2.6)], seg=6)
    lathe("Site_pavilion_canvas", "fence", ux, uy, [(2.4, 2.2), (1.2, 2.55), (0.1, 2.9)], seg=8)
    gx, gy = SITE["gazebo"]
    hexagon = [(gx + 3.0 * math.cos(math.pi / 3 * k), gy + 3.0 * math.sin(math.pi / 3 * k)) for k in range(6)]
    prism("Site_gazebo", "wood", hexagon, 0.0, 0.25)
    for px, py in hexagon:
        ix, iy = gx + (px - gx) * 0.9, gy + (py - gy) * 0.9
        box("Site_gazebo", "frame", (ix - 0.1, ix + 0.1), (iy - 0.1, iy + 0.1), (0.25, 2.7))
    lathe("Site_gazebo_roof", "wood_dark", gx, gy, [(3.4, 2.7), (2.6, 3.1), (0.15, 4.1)], seg=6)

    # Fence: beige panels between capped posts, bay by bay.
    for (ax, ay), (bx, by) in SITE["fence"]:
        length = math.hypot(bx - ax, by - ay)
        n = max(1, round(length / 3.6))
        posts = [(ax + (bx - ax) * i / n, ay + (by - ay) * i / n) for i in range(n + 1)]
        for px, py in posts:
            if free((px, py)):
                box("Site_fence", "fence", (px - 0.22, px + 0.22), (py - 0.22, py + 0.22), (0, 2.6))
                box("Site_fence", "fence", (px - 0.28, px + 0.28), (py - 0.28, py + 0.28), (2.6, 2.75))
        for (px, py), (qx, qy) in zip(posts, posts[1:]):
            if not free((px, py), (qx, qy)):
                continue
            if ax == bx:
                box("Site_fence", "fence", (ax - 0.08, ax + 0.08), sorted((py, qy)), (0, 2.3))
            else:
                box("Site_fence", "fence", sorted((px, qx)), (ay - 0.08, ay + 0.08), (0, 2.3))

    for kind, x, y in SITE["trees"]:
        if free((x, y)):
            tree(kind, x, y)
    for x, y in SITE["lamps"]:
        if not free((x, y)):
            continue
        lathe("Site_lamps", "frame", x, y, [(0.09, 0), (0.06, 5.0)], seg=6)
        box("Site_lamps", "frame", (x - 0.12, x + 0.6), (y - 0.1, y + 0.1), (4.85, 5.05))


def _row(x0, x1, step):
    out, x = [], x0
    while x <= x1 + 1e-6:
        out.append(round(x, 2))
        x += step
    return out


# Everything in measured units, written as m(metres) where it was planned in metres.
# After the client's aerial view: the internal street behind A and B; a road
# ringing C (up its east side, along its north side, down its west side), with
# the north side running on to the street on the west; perpendicular parking
# along the internal street and C's east side; the courtyard east of C as two
# big lawns either side of a central path, a pergola and an umbrella pavilion,
# the playground and a seating area at its far end; lawn strips with shrubs
# between the parking and the buildings; a small park of trees on B's east side.
STREET_Y = (m(31.0), m(38.0))          # the internal street, behind towers A and B
BRANCH_X = (m(39.25), m(45.75))        # the ring's east side, up C's east face
WEST_X = (m(-7.5), m(-1.0))            # ... its west side
NORTH_Y = (m(76.25), m(82.75))         # ... and its north side
SITE = {
    # The project's plot, for clearing the map: front (A, podium, B, street) and back (C, courtyard).
    "plot": [(m(-9.3), m(-12.4), m(113.0), m(43.0)), (m(-17.0), m(30.0), m(113.0), m(83.0))],
    "paving": [(m(-9.3), m(113.0), m(-11.9), m(31.0)), (m(-17.0), m(113.0), m(38.0), m(83.0))],
    # Raised planters with hedges and flowers: (x0, y0, x1, y1, corner radius).
    "planters": [(-7.8, -8.0, -4.8, 26.0, 1.4), (m(38.0), m(-6.6), m(62.5), m(-3.2), 1.2),
                 (m(56.0), m(50.0), m(62.0), m(54.0), 1.0), (m(92.0), m(61.0), m(98.0), m(65.0), 1.0)],
    "lawns": [(m(-8.8), m(-11.55), m(112.4), m(-9.1), 0.9),                       # street-front strip
              (m(37.0), m(22.3), m(64.0), m(25.5), m(0.8)),                        # behind the podium
              (m(1.0), m(43.6), m(11.5), m(47.4), m(0.8)), (m(22.7), m(43.6), m(33.5), m(47.4), m(0.8)),    # south of C
              (m(35.0), m(49.0), m(38.9), m(74.0), m(0.8)),                        # east of C
              (m(-16.5), m(38.6), m(-8.2), m(75.6), m(1.5)),                       # west of C, by the street
              (m(101.5), m(-8.0), m(111.5), m(27.5), m(2.0)),                      # B's park
              (m(52.5), m(46.0), m(74.5), m(69.5), m(5.0)), (m(79.5), m(46.0), m(101.5), m(69.5), m(5.0)),  # courtyard
              (m(102.5), m(46.0), m(110.5), m(81.5), m(3.0))],
    "roads": [([(m(-20.0), m(34.5)), (m(117.0), m(34.5))], m(7.0)),
              ([(m(42.5), m(34.5)), (m(42.5), m(79.5)), (m(-20.0), m(79.5))], m(6.5)),
              ([(m(-4.25), m(34.5)), (m(-4.25), m(79.5))], m(6.5))],
    "kerbs": [(m(-17.0), m(113.0), STREET_Y[0] - m(0.15), STREET_Y[0]),
              (m(-17.0), WEST_X[0], STREET_Y[1], STREET_Y[1] + m(0.15)),
              (WEST_X[1], BRANCH_X[0], STREET_Y[1], STREET_Y[1] + m(0.15)),
              (BRANCH_X[1], m(113.0), STREET_Y[1], STREET_Y[1] + m(0.15)),
              (WEST_X[0] - m(0.15), WEST_X[0], STREET_Y[1], NORTH_Y[0]),
              (WEST_X[1], WEST_X[1] + m(0.15), STREET_Y[1], NORTH_Y[0]),
              (BRANCH_X[0] - m(0.15), BRANCH_X[0], STREET_Y[1], NORTH_Y[0]),
              (BRANCH_X[1], BRANCH_X[1] + m(0.15), STREET_Y[1], NORTH_Y[1]),
              (m(-17.0), WEST_X[0], NORTH_Y[0] - m(0.15), NORTH_Y[0]),
              (WEST_X[1], BRANCH_X[0], NORTH_Y[0] - m(0.15), NORTH_Y[0]),
              (m(-17.0), BRANCH_X[1], NORTH_Y[1], NORTH_Y[1] + m(0.15))],
    # Bays (x0, x1, y0, y1, bay width), side by side along the longer side: along
    # the courtyard side of the street, behind the podium, and up C's east side.
    "parking": [(m(51.0), m(110.0), m(38.15), m(43.2), m(2.6)), (m(36.4), m(64.0), m(25.8), m(30.85), m(2.6)),
                (BRANCH_X[1] + m(0.15), BRANCH_X[1] + m(5.2), m(44.0), m(74.0), m(2.6))],
    "playground": (m(80.0), m(73.5), m(101.5), m(81.8)),
    "gazebo": (m(83.5), m(65.0)),
    "pavilion": (m(71.0), m(65.5)),
    "fence": [((m(-9.3), m(-12.4)), (m(51.0), m(-12.4))), ((m(58.5), m(-12.4)), (m(113.0), m(-12.4))),
              ((m(113.0), m(-12.4)), (m(113.0), m(30.6))), ((m(113.0), m(38.4)), (m(113.0), m(83.0))),
              ((m(-17.0), m(83.2)), (m(113.0), m(83.2)))],
    "trees": [("poplar", m(x), m(-10.3)) for x in (1.0, 15.0, 30.5, 44.5, 66.5, 80.5, 95.0, 110.0)]
             + [("round", m(x), m(y)) for x, y in ((57.0, 63.0), (68.0, 50.0), (85.0, 50.0), (96.0, 54.0),
                                                  (104.5, 52.0), (108.5, 60.0), (104.5, 69.0), (108.5, 77.0),
                                                  (104.0, -2.0), (108.5, 7.0), (104.0, 15.0), (108.5, 22.0),
                                                  (37.0, 55.0), (37.0, 67.0),
                                                  (-12.5, 45.0), (-12.5, 57.0), (-12.5, 69.0))]
             + [("pine", m(106.5), m(2.5)), ("poplar", m(-7.0), m(30.0))],
    "lamps": [(m(-6.5), m(-10.3)), (m(52.0), m(-10.3)), (m(111.0), m(-10.3))]
             + [(m(x), m(30.3)) for x in (-12.0, 8.0, 28.0, 70.0, 92.0, 108.0)]
             + [(m(x), m(43.7)) for x in (55.0, 75.0, 95.0)]
             + [(m(38.6), m(52.0)), (m(38.6), m(66.0)), (m(-8.6), m(50.0)), (m(-8.6), m(66.0)),
                (m(6.0), m(75.6)), (m(28.0), m(75.6)), (m(77.0), m(50.0)), (m(77.0), m(62.0)), (m(77.0), m(74.0))],
}


def parked_cars():
    """Cars in the bays, about two in three taken (x, y, heading, colour), measured units."""
    rng = random.Random(23)
    cars = []
    for x0, x1, y0, y1, bay in SITE["parking"]:
        along_x = x1 - x0 > y1 - y0
        at, end = (x0, x1) if along_x else (y0, y1)
        at += bay / 2
        while at < end:
            if rng.random() < 0.65:
                facing = rng.random() < 0.5
                if along_x:
                    cars.append((at, (y0 + y1) / 2, 90.0 if facing else 270.0, rng.randrange(site_context.CAR_COLOURS)))
                else:
                    cars.append(((x0 + x1) / 2, at, 0.0 if facing else 180.0, rng.randrange(site_context.CAR_COLOURS)))
            at += bay
    return cars


TREES = {
    # trunk profile, crown profile, crown material: (radius, height) pairs, bottom to top
    "poplar": ([(0.15, 0.0), (0.12, 2.0)],
               [(0.3, 1.6), (1.1, 3.5), (1.35, 6.0), (1.1, 8.5), (0.5, 10.5), (0.08, 11.5)], "foliage"),
    "round": ([(0.22, 0.0), (0.18, 2.4)],
              [(0.5, 2.2), (2.6, 3.3), (3.2, 5.0), (2.8, 6.8), (1.6, 8.0), (0.1, 8.6)], "foliage"),
    "pine": ([(0.2, 0.0), (0.15, 3.0)],
             [(0.4, 2.6), (2.8, 3.6), (2.2, 6.0), (1.2, 9.0), (0.08, 12.0)], "foliage_dark"),
}


def tree(kind, x, y, scale=1.0):
    trunk, crown, mat = TREES[kind]
    lathe("Site_trees", "bark", x, y, [(r * scale, z * scale) for r, z in trunk], seg=6)
    lathe("Site_trees", mat, x, y, [(r * scale, z * scale) for r, z in crown], seg=9)


def oriented_box(obj_name, mat, cx, cy, length, width, z0, z1, heading):
    """A box `length` long along compass-free `heading` (degrees from +x)."""
    a = math.radians(heading)
    ux, uy, vx, vy = math.cos(a) * length / 2, math.sin(a) * length / 2, -math.sin(a) * width / 2, math.cos(a) * width / 2
    prism(obj_name, mat, [(cx - ux - vx, cy - uy - vy), (cx + ux - vx, cy + uy - vy),
                          (cx + ux + vx, cy + uy + vy), (cx - ux + vx, cy - uy + vy)], z0, z1)


def car(x, y, heading, colour):
    """A parked car for Blender's own renders (the website draws its own, see
    export_web.py)."""
    a = math.radians(heading)
    oriented_box("Site_cars", f"car_{colour}", x, y, 4.3, 1.75, 0.25, 0.95, heading)
    oriented_box("Site_cars", "car_glass", x - 0.25 * math.cos(a), y - 0.25 * math.sin(a), 2.3, 1.6, 0.95, 1.45, heading)


# ------------------------------------------------------------- real context --
# The neighbourhood around the plot, from OpenStreetMap via site_context.py. That
# module works in metres; everything here is in measured units (see SCALE).

def load_context():
    plot = [tuple(v * SCALE for v in r) for r in SITE["plot"]]
    footprints = [tuple(v * SCALE for v in tower_rect(t, 0, 0, WIDTH, DEPTH)) for t in TOWERS]
    footprints.append((PODIUM["x"][0] * SCALE, PODIUM["y"][0] * SCALE, PODIUM["x"][1] * SCALE, PODIUM["y"][1] * SCALE))
    ctx = site_context.load((WIDTH * SCALE, DEPTH * SCALE), plot, footprints)
    m = lambda pts: [(x / SCALE, y / SCALE) for x, y in pts]
    for b in ctx["buildings"]:
        b["outline"], b["height"] = m(b["outline"]), b["height"] / SCALE
    for r in ctx["roads"]:
        r["points"], r["width"] = m(r["points"]), r["width"] / SCALE
    for a in ctx["areas"]:
        a["outline"] = m(a["outline"])
    for s in ctx["sidewalks"]:
        s["quad"], s["kerb"] = m(s["quad"]), m(s["kerb"])
    ctx["trees"] = [(x / SCALE, y / SCALE, kind, scale) for x, y, kind, scale in ctx["trees"]]
    ctx["cars"] = [(x / SCALE, y / SCALE, heading, colour) for x, y, heading, colour in ctx["cars"]]
    ctx["lamps"] = [(x / SCALE, y / SCALE, heading) for x, y, heading in ctx["lamps"]]
    return ctx


def ctx_blocked(ctx, x, y):
    """Whether (x, y) lies inside a real neighbouring building."""
    return any(site_context.inside(x, y, b["outline"]) for b in ctx["buildings"])


def flat(obj_name, mat, outline, z):
    """A flat polygon (counter-clockwise outline) at height z, facing up."""
    piece(obj_name, mat, [(x, y, z) for x, y in outline], [tuple(range(len(outline)))])


def ribbon(obj_name, mat, points, width, z):
    """A street or path: a strip along the polyline with round joints and ends."""
    hw = width / 2
    for (ax, ay), (bx, by) in zip(points, points[1:]):
        length = math.hypot(bx - ax, by - ay)
        if length < 1e-3:
            continue
        nx, ny = -(by - ay) / length * hw, (bx - ax) / length * hw
        piece(obj_name, mat, [(ax - nx, ay - ny, z), (bx - nx, by - ny, z), (bx + nx, by + ny, z), (ax + nx, ay + ny, z)],
              [(0, 1, 2, 3)])
    for x, y in points:
        flat(obj_name, mat, [(x + hw * math.cos(a), y + hw * math.sin(a))
                             for a in (2 * math.pi * k / 10 for k in range(10))], z)


def build_context(ctx):
    """Real neighbours: buildings extruded to their mapped (or guessed) height,
    one object each so the web export can give each its own wall colour (the
    viewer draws their windows as a texture); streets with raised sidewalks,
    paths, green areas, trees and parked cars."""
    for i, b in enumerate(ctx["buildings"]):
        pts, h = b["outline"], b["height"]
        prism(f"Context_block_{i:03d}", "context", pts, 0, h)
        prism(f"Context_roof_{i:03d}", "context_roof", pts, h - 0.01, h + 0.3)

    kerb = 0.12 / SCALE
    for a in ctx["areas"]:
        flat("Context_green" if a["kind"] == "green" else "Context_parking",
             "grass" if a["kind"] == "green" else "asphalt", a["outline"], 0.02 if a["kind"] == "green" else 0.015)
    for r in ctx["roads"]:
        if r["kind"] == "road":
            ribbon("Context_streets", "asphalt", r["points"], r["width"], 0.03)
        else:
            ribbon("Context_paths", "footpath", r["points"], r["width"], 0.045)
    for s in ctx["sidewalks"]:
        flat("Context_sidewalks", "footpath", s["quad"], kerb)
        (ax, ay), (bx, by) = s["kerb"]
        piece("Context_kerbs", "curb", [(ax, ay, 0.0), (bx, by, 0.0), (bx, by, kerb), (ax, ay, kerb)], [(0, 1, 2, 3)])

    for x, y, kind, scale in ctx["trees"]:
        tree(kind, x, y, scale)
    for x, y, heading, colour in ctx["cars"]:
        car(x, y, heading, colour)

# --------------------------------------------------------------------- cells --
# The clickable grid follows the walls of the typical floor plan
# (data/typical_floor_plan.json): 9 x 8 cells per floor, each a room or a group
# of rooms. Where a wall meets the facade its line sits on a pier, wood strip or
# recess edge, so apartment edges never cut through a window. The same grid runs
# through all floors; the floors listed in the plan file (2-14) get its
# apartments as their default layout, the ground floor none. Columns A-I run
# west -> east, rows 1-8 south -> north, so "F07-C3" is floor 7, column C, row 3.
# The back office ties apartments to these IDs, so the grid must not change once
# tagging starts.

CELL_X = [0.0, 5.9, 9.05, 12.45, 15.08, 18.3, 21.2, 24.74, 27.63, WIDTH]   # column edges (measured units)
CELL_Y = [0.0, 6.05, 9.14, 10.47, 12.09, 15.0, 18.0, 20.8, DEPTH]           # row edges
CELL_PROUD = 0.15     # cells stand this far outside the facade so a pointer hits them first
CELL_GAP = 0.02       # clearance between neighbouring cells
PLAN_FILE = os.path.join(os.path.dirname(os.path.dirname(bpy.data.filepath)), "data", "typical_floor_plan.json")


def cell_specs():
    """Every cell of tower A, in measured units: id, floor, label, kind
    (unit/core), the facades it touches, plan rectangle, floor height range and
    default apartment. The other towers' cells are these, moved into place."""
    with open(PLAN_FILE) as fh:
        plan = json.load(fh)
    owner = {cell: apt["type"] for apt in plan["apartments"] for cell in apt["cells"]}
    cells = []
    for n in range(1, TOP_FLOOR + 1):
        top = CROWN_BEAM[0] if n == TOP_FLOOR else floor_top(n)
        for i in range(len(CELL_X) - 1):
            for j in range(len(CELL_Y) - 1):
                label = f"{chr(65 + i)}{j + 1}"
                faces = [f for f, hit in (("W", i == 0), ("E", i == len(CELL_X) - 2),
                                          ("S", j == 0), ("N", j == len(CELL_Y) - 2)) if hit]
                cells.append({
                    "id": f"F{n:02d}-{label}", "floor": n, "label": label,
                    "kind": "core" if label in plan["core"] else "unit",
                    "default_apartment": owner.get(label, "") if n in plan["floors"] else "",
                    "faces": faces, "rect": (CELL_X[i], CELL_Y[j], CELL_X[i + 1], CELL_Y[j + 1]),
                    "z": (floor_base(n), top),
                })
    return cells


def build_cells(coll):
    """Every tower's cells, IDs prefixed with the tower ("B-F07-C3"); labels and
    floors are each tower's own, faces and rectangles are where they stand."""
    for t in TOWERS:
        build_tower_cells(coll, t)


def build_tower_cells(coll, t):
    mat = bpy.data.materials.get("cell") or bpy.data.materials.new("cell")
    mat.diffuse_color = (0.15, 0.55, 1.0, 0.25)
    nc_x = NORTH_CORE["x"]
    for c in cell_specs():
        x0, y0, x1, y1 = c["rect"]
        z0, z1 = c["z"]
        g = CELL_GAP / 2
        bx0, by0, bx1, by1, bz0, bz1 = x0 + g, y0 + g, x1 - g, y1 - g, z0 + g, z1 - g
        # Behind the north centre volume the cell reaches past its balconies.
        north = CELL_PROUD
        if x0 >= nc_x[0] - 0.1 and x1 <= nc_x[1] + 0.1:
            north += NORTH_CORE["y"][1] - DEPTH + BALCONY_DEPTH
        bx0 -= CELL_PROUD * ("W" in c["faces"])
        bx1 += CELL_PROUD * ("E" in c["faces"])
        by0 -= CELL_PROUD * ("S" in c["faces"])
        by1 += north * ("N" in c["faces"])
        verts = [(bx0, by0, bz0), (bx1, by0, bz0), (bx1, by1, bz0), (bx0, by1, bz0),
                 (bx0, by0, bz1), (bx1, by0, bz1), (bx1, by1, bz1), (bx0, by1, bz1)]
        verts = [(*tower_xy(t, x, y), z) for x, y, z in verts]
        faces = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (2, 3, 7, 6), (3, 0, 4, 7), (1, 2, 6, 5)]
        cell_id = f"{t}-{c['id']}"
        mesh = bpy.data.meshes.new(cell_id)
        mesh.from_pydata([tuple(v * SCALE for v in p) for p in verts], [], faces)
        mesh.materials.append(mat)
        obj = bpy.data.objects.new(cell_id, mesh)
        obj["cell_id"] = cell_id
        obj["tower"] = t
        for key in ("floor", "label", "kind", "default_apartment"):
            obj[key] = c[key]
        obj["faces"] = ",".join(TURNED[f] if TOWERS[t]["turn"] else f for f in c["faces"])
        obj["rect"] = [round(v * SCALE, 3) for v in tower_rect(t, *c["rect"])]
        obj["z"] = [round(v * SCALE, 3) for v in c["z"]]
        obj["area_m2"] = round((x1 - x0) * (y1 - y0) * SCALE ** 2, 2)
        obj.display_type = "WIRE"
        obj.hide_render = True
        collection(f"Cells_{t}_F{c['floor']:02d}", coll).objects.link(obj)

# ------------------------------------------------------------------- output --


def collection(name, parent=None):
    coll = bpy.data.collections.get(name)
    if coll is None:
        coll = bpy.data.collections.new(name)
        (parent or bpy.context.scene.collection).children.link(coll)
    return coll


def clear_collection(coll):
    for obj in list(coll.all_objects):
        data = obj.data
        bpy.data.objects.remove(obj, do_unlink=True)
        if data is not None and data.users == 0:
            bpy.data.batch_remove([data])


def write_meshes(coll_for):
    stats = {"objects": 0, "boxes": 0, "faces": 0}
    for key in sorted(set(_parts) | set(_pieces)):
        obj_name, mat_name = key
        verts, faces = [], []
        for x0, x1, y0, y1, z0, z1 in _parts.get(key, []):
            i = len(verts)
            verts += [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0),
                      (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
            faces += [(i, i + 3, i + 2, i + 1), (i + 4, i + 5, i + 6, i + 7),
                      (i, i + 1, i + 5, i + 4), (i + 2, i + 3, i + 7, i + 6),
                      (i + 3, i, i + 4, i + 7), (i + 1, i + 2, i + 6, i + 5)]
        for pv, pf in _pieces.get(key, []):
            i = len(verts)
            verts += pv
            faces += [tuple(i + k for k in f) for f in pf]
        boxes = _parts.get(key, [])
        stats["faces"] += len(faces)
        # Same part in two materials (e.g. metal and glass railings) -> suffix the second.
        name = obj_name if bpy.data.objects.get(obj_name) is None else f"{obj_name}_{mat_name}"
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata([(x * SCALE, y * SCALE, z * SCALE) for x, y, z in verts], [], faces)
        mesh.materials.append(get_material(mat_name))
        obj = bpy.data.objects.new(name, mesh)
        coll_for(obj_name).objects.link(obj)
        stats["objects"] += 1
        stats["boxes"] += len(boxes)
    return stats


def add_cameras(coll):
    """Review cameras. The two orthographic ones line up pixel-for-pixel with the
    straight-on renders (1844 x 2000) so the model can be overlaid on them."""
    specs = {
        # name: (location, rotation, ortho_scale or None, lens, shift_y)
        "CAM_south_elevation": ((16.75, -150.0, 25.53), (90, 0, 0), 2000 / 32.9, None, 0),
        "CAM_north_elevation": ((16.74, 175.0, 25.97), (90, 0, 180), 2000 / 32.34, None, 0),
        # Solved against the rooflines of references 02 (south-east) and 06
        # (north-west): level cameras with a small vertical lens shift.
        "CAM_southeast": ((63.24, -50.88, 25.91), (90, 0, 35.84), None, 39.06, -0.0075),
        "CAM_northwest": ((-30.73, 79.12, 25.81), (90, 0, 216.08), None, 39.46, -0.0085),
    }
    for name, (loc, rot, ortho, lens, shift_y) in specs.items():
        cam = bpy.data.cameras.new(name)
        if ortho:
            cam.type = "ORTHO"
            cam.ortho_scale = ortho * SCALE
        else:
            cam.lens = lens
            cam.shift_y = shift_y
        cam.clip_end = 1000
        obj = bpy.data.objects.new(name, cam)
        obj.location = Vector(loc) * SCALE      # scaling about the origin keeps every view lined up
        obj.rotation_euler = [math.radians(a) for a in rot]
        coll.objects.link(obj)

    # Close-ups for checking detail (rendered landscape by render_review.py).
    details = {
        # name: (location, look-at target, lens)
        "CAM_detail_sw_corner": ((-9, -16, 27), (5, 2, 30), 45),
        "CAM_detail_crown_se": ((40, -14, 47), (27, 3, 44.5), 40),
        "CAM_detail_ground_south": ((12, -18, 4), (14, 0, 5), 35),
    }
    for name, (loc, target, lens) in details.items():
        cam = bpy.data.cameras.new(name)
        cam.lens = lens
        obj = bpy.data.objects.new(name, cam)
        obj.location = Vector(loc) * SCALE
        obj.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        coll.objects.link(obj)


SUN = {"bearing": 120, "elevation": 42}    # true compass bearing and height of the sun: mid-morning, from the
#   east-south-east, so the usual views (from the north-east, the south and the south-east) see a sunlit side
#   and a side in shade. The viewer's daylight is baked for it (bake_light.py): change both together.


def add_lighting(coll, scene, north_bearing):
    """Early-afternoon sun from its true direction. `north_bearing` is the compass
    bearing of the building's +y axis, so true bearings turn by -north_bearing."""
    azimuth, elevation = math.radians(SUN["bearing"] - north_bearing), math.radians(SUN["elevation"])
    to_sun = Vector((math.sin(azimuth) * math.cos(elevation),
                     math.cos(azimuth) * math.cos(elevation), math.sin(elevation)))
    sun = bpy.data.lights.new("Sun", "SUN")
    sun.energy = 3.0
    sun.color = (1.0, 0.95, 0.88)
    sun.angle = math.radians(0.6)
    obj = bpy.data.objects.new("Sun", sun)
    obj.rotation_euler = to_sun.to_track_quat("Z", "Y").to_euler()
    coll.objects.link(obj)

    # Sky as a vertical gradient (ground grey -> pale horizon -> blue zenith), so
    # the glass has something to reflect.
    world = scene.world or bpy.data.worlds.new("World")
    scene.world = world
    if world.node_tree is None:
        world.use_nodes = True
    nodes, links = world.node_tree.nodes, world.node_tree.links
    for n in list(nodes):
        if n.type not in ("BACKGROUND", "OUTPUT_WORLD"):
            nodes.remove(n)
    bg = nodes.get("Background") or nodes.new("ShaderNodeBackground")
    coords = nodes.new("ShaderNodeTexCoord")
    split = nodes.new("ShaderNodeSeparateXYZ")
    remap = nodes.new("ShaderNodeMapRange")
    remap.inputs["From Min"].default_value, remap.inputs["From Max"].default_value = -1.0, 1.0
    ramp = nodes.new("ShaderNodeValToRGB")
    stops = [(0.0, (0.16, 0.17, 0.16)), (0.49, (0.33, 0.35, 0.34)), (0.5, (0.72, 0.8, 0.9)),
             (0.7, (0.42, 0.6, 0.88)), (1.0, (0.2, 0.4, 0.78))]
    els = ramp.color_ramp.elements
    while len(els) < len(stops):
        els.new(0.5)
    for el, (pos, rgb) in zip(els, stops):
        el.position, el.color = pos, (*rgb, 1.0)
    links.new(coords.outputs["Generated"], split.inputs[0])
    links.new(split.outputs["Z"], remap.inputs["Value"])
    links.new(remap.outputs["Result"], ramp.inputs["Fac"])
    links.new(ramp.outputs["Color"], bg.inputs["Color"])
    bg.inputs["Strength"].default_value = 0.8


def main():
    root = collection("Building")
    others = {t: collection(f"Building_{t}") for t in ("B", "C")}
    podium = collection("Podium")
    site = collection("Site")
    cells = collection("Cells")
    cams = collection("Cameras")
    lights = collection("Lighting")
    for c in (root, *others.values(), podium, site, cells, cams, lights):
        clear_collection(c)

    _parts.clear()
    _pieces.clear()
    for name in BLOCKS:
        build_block(name)
    build_slots()
    build_north_core()
    for t in others:
        copy_tower(t)
    build_podium()
    ctx = load_context()
    build_site(ctx)
    build_context(ctx)

    def coll_for(obj_name):
        if obj_name.startswith(("Site_", "Context_")):
            return site
        if obj_name.startswith("P_"):
            return podium
        if obj_name[:2] in ("B_", "C_"):
            return others[obj_name[0]]
        prefix = obj_name.split("_")[0]
        return collection(f"Block_{prefix}" if prefix in BLOCKS else "Core", root)

    stats = write_meshes(coll_for)
    build_cells(cells)
    stats["cells"] = len(cells.all_objects)
    add_cameras(cams)
    scene = bpy.context.scene
    add_lighting(lights, scene, ctx["north_bearing"])

    scene.unit_settings.system = "METRIC"
    scene["building_size_m"] = [round(v * SCALE, 2) for v in (WIDTH, DEPTH, NORTH_CORE_TOP)]
    scene["plot"] = [[round(v * SCALE, 2) for v in r] for r in SITE["plot"]]
    scene["towers"] = json.dumps([{
        "id": t, "rect": [round(v * SCALE, 3) for v in tower_rect(t, 0, 0, WIDTH, DEPTH)],
        "turn": s["turn"], "offset": [round(s["dx"] * SCALE, 3), round(s["dy"] * SCALE, 3)],
    } for t, s in TOWERS.items()])
    scene["north_bearing"] = round(ctx["north_bearing"], 2)
    scene["site_pin"] = [site_context.PLOT["lat"], site_context.PLOT["lon"]]
    scene["sun"] = [SUN["bearing"], SUN["elevation"]]
    # Trees, cars and lamps for the website, which draws them itself, plus the
    # streets' centre lines (traffic, road markings) and the neighbours'
    # footprints (rooftop plant, balconies, air conditioners); building metres.
    project_trees = [(x, y, kind, 1.0) for kind, x, y in SITE["trees"] if not ctx_blocked(ctx, x, y)]
    project_lamps = [(x, y, 0.0) for x, y in SITE["lamps"] if not ctx_blocked(ctx, x, y)]
    scene["dressing"] = json.dumps({
        "trees": [[round(x * SCALE, 2), round(y * SCALE, 2), kind, s] for x, y, kind, s in ctx["trees"] + project_trees],
        "cars": [[round(x * SCALE, 2), round(y * SCALE, 2), h, c] for x, y, h, c in ctx["cars"] + parked_cars()],
        "lamps": [[round(x * SCALE, 2), round(y * SCALE, 2), h] for x, y, h in ctx["lamps"] + project_lamps],
        "roads": [[round(r["width"] * SCALE, 2), [[round(x * SCALE, 2), round(y * SCALE, 2)] for x, y in r["points"]]]
                  for r in ctx["roads"] if r["kind"] == "road"]
                 + [[round(w * SCALE, 2), [[round(x * SCALE, 2), round(y * SCALE, 2)] for x, y in pts]] for pts, w in SITE["roads"]],
        "blocks": [[round(b["height"] * SCALE, 2), b["levels"], [[round(x * SCALE, 2), round(y * SCALE, 2)] for x, y in b["outline"]]]
                   for b in ctx["buildings"]],
    })
    stats["context"] = {k: len(ctx[k]) for k in ("buildings", "roads", "areas", "trees", "sidewalks", "cars", "lamps")}
    scene.render.resolution_x, scene.render.resolution_y = 1844, 2000
    scene.camera = bpy.data.objects["CAM_south_elevation"]
    print("BUILD", stats)


main()
if bpy.data.filepath:
    bpy.ops.wm.save_mainfile()
