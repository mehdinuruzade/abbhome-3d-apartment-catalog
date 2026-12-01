"""Draws one floor of one tower: its cell grid and default apartments as an SVG
floor map, from web/cells.json and web/apartments.json.

    python3 tools/floor_map.py 7        -> renders/floor_map_A_F07.svg
    python3 tools/floor_map.py 7 C      -> renders/floor_map_C_F07.svg

Every tower is drawn on its own plan, front at the bottom (for A and B north is up). Dark lines are facades and apartment boundaries; thin white lines
split an apartment into its cells. Each cell shows its label, each apartment
its placeholder number, plan type, official area and room count.
"""

import json
import os
import sys
from html import escape

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCALE = 24            # px per metre
LEFT, TOP, RIGHT, BOTTOM = 70, 110, 70, 110
CORE_FILL, NONE_FILL = "#dedede", "#f1f1f1"


def lighten(rgb, k=0.55):
    return "#" + "".join(f"{round(c + (255 - c) * k):02x}" for c in rgb)


def main(floor, tower="A"):
    load = lambda *p: json.load(open(os.path.join(ROOT, *p)))
    data = load("web", "cells.json")
    t = next(x for x in data["towers"] if x["id"] == tower)
    (dx, dy), turned = t["offset"], t["turn"]

    def own(rect):          # back onto the tower's own plan (tower A's frame)
        x0, y0, x1, y1 = rect
        return [dx - x1, dy - y1, dx - x0, dy - y0] if turned else [x0 - dx, y0 - dy, x1 - dx, y1 - dy]
    cells = [{**c, "rect": own(c["rect"])} for c in data["cells"] if c["floor"] == floor and c["tower"] == tower]
    apartments = [a for a in load("web", "apartments.json")["apartments"] if a["floor"] == floor and a["tower"] == tower]
    colors = {a["type"]: a["color"] for a in load("data", "typical_floor_plan.json")["apartments"]}

    owner = {c: a for a in apartments for c in a["cells"]}
    by_grid = {(ord(c["label"][0]) - 65, int(c["label"][1:]) - 1): c for c in cells}
    key = lambda c: owner[c["id"]]["id"] if c["id"] in owner else c["kind"]
    x_max = max(c["rect"][2] for c in cells)
    y_max = max(c["rect"][3] for c in cells)
    width, height = LEFT + x_max * SCALE + RIGHT, TOP + y_max * SCALE + BOTTOM

    def px(x, y):
        return LEFT + x * SCALE, TOP + (y_max - y) * SCALE

    def line(a, b, stroke, w, dash=""):
        (ax, ay), (bx, by) = px(*a), px(*b)
        d = f' stroke-dasharray="{dash}"' if dash else ""
        return (f'<line x1="{ax:.1f}" y1="{ay:.1f}" x2="{bx:.1f}" y2="{by:.1f}" stroke="{stroke}" '
                f'stroke-width="{w}" stroke-linecap="square"{d}/>')

    label = f"Tower {tower} · " + ("Ground floor" if floor == 1 else f"Floor {floor}")
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{width:.0f}" height="{height:.0f}" '
           f'viewBox="0 0 {width:.0f} {height:.0f}" font-family="system-ui, -apple-system, sans-serif">',
           '<rect width="100%" height="100%" fill="#ffffff"/>',
           f'<text x="{LEFT}" y="38" font-size="20" font-weight="600" fill="#1f2328">{label} — cells and default apartments</text>',
           f'<text x="{LEFT}" y="62" font-size="13" fill="#555">{len(cells)} cells, {len(apartments)} apartments · '
           f'cell ID = {tower}-F{floor:02d}-&lt;column&gt;&lt;row&gt;, columns A–I from the front-left, rows 1–8 from the front · '
           f'apartment numbers are placeholders</text>']

    for c in cells:
        x0, y0, x1, y1 = c["rect"]
        sx, sy = px(x0, y1)
        apt = owner.get(c["id"])
        fill = lighten(colors[apt["type"]]) if apt else CORE_FILL if c["kind"] == "core" else NONE_FILL
        out.append(f'<rect x="{sx:.1f}" y="{sy:.1f}" width="{(x1 - x0) * SCALE:.1f}" '
                   f'height="{(y1 - y0) * SCALE:.1f}" fill="{fill}"/>')
        out.append(f'<text x="{sx + 4:.1f}" y="{sy + 12:.1f}" font-size="9" fill="#777">{c["label"]}</text>')

    # Edges: dark where the owner changes or at a facade, thin white inside an apartment.
    for (i, j), c in by_grid.items():
        x0, y0, x1, y1 = c["rect"]
        for (di, dj), a, b in (((1, 0), (x1, y0), (x1, y1)), ((0, 1), (x0, y1), (x1, y1)),
                               ((-1, 0), (x0, y0), (x0, y1)), ((0, -1), (x0, y0), (x1, y0))):
            n = by_grid.get((i + di, j + dj))
            if n is None:
                out.append(line(a, b, "#2b2f36", 4))
            elif (di, dj) in ((1, 0), (0, 1)):
                same = key(n) == key(c)
                out.append(line(a, b, "#ffffff", 1.5, "4 3") if same else line(a, b, "#3b4048", 2))

    def centroid(members):
        area = sum((m["rect"][2] - m["rect"][0]) * (m["rect"][3] - m["rect"][1]) for m in members)
        cx = sum((m["rect"][0] + m["rect"][2]) / 2 * (m["rect"][2] - m["rect"][0]) * (m["rect"][3] - m["rect"][1])
                 for m in members) / area
        cy = sum((m["rect"][1] + m["rect"][3]) / 2 * (m["rect"][2] - m["rect"][0]) * (m["rect"][3] - m["rect"][1])
                 for m in members) / area
        return px(cx, cy)

    ids = {c["id"]: c for c in cells}
    for apt in apartments:
        cx, cy = centroid([ids[i] for i in apt["cells"]])
        out += [f'<text x="{cx:.0f}" y="{cy - 2:.0f}" font-size="15" font-weight="700" fill="#1f2328" text-anchor="middle">{apt["number"]} · {apt["type"]}</text>',
                f'<text x="{cx:.0f}" y="{cy + 14:.0f}" font-size="11" fill="#333" text-anchor="middle">{apt["area_m2"]:.2f} m² · {apt["room_count"]}-room</text>']
    core = [c for c in cells if c["kind"] == "core"]
    if core:
        cx, cy = centroid(core)
        out.append(f'<text x="{cx:.0f}" y="{cy + 4:.0f}" font-size="12" fill="#555" text-anchor="middle">Core: lifts, stairs, corridor</text>')

    mid_x, _ = px(x_max / 2, 0)
    _, south_y = px(0, 0)
    _, north_y = px(0, y_max)
    _, mid_y = px(0, y_max / 2)
    out += [f'<text x="{mid_x:.0f}" y="{south_y + 30:.0f}" font-size="13" fill="#444" text-anchor="middle">South facade (front render)</text>',
            f'<text x="{mid_x:.0f}" y="{north_y - 16:.0f}" font-size="13" fill="#444" text-anchor="middle">North facade (stair core behind the tall centre section)</text>',
            f'<text x="{LEFT - 24}" y="{mid_y:.0f}" font-size="13" fill="#444" text-anchor="middle" transform="rotate(-90 {LEFT - 24} {mid_y:.0f})">West</text>',
            f'<text x="{width - RIGHT + 24}" y="{mid_y:.0f}" font-size="13" fill="#444" text-anchor="middle" transform="rotate(90 {width - RIGHT + 24} {mid_y:.0f})">East</text>']
    ax = width - RIGHT
    out += [f'<path d="M{ax} 24 l-8 18 h16 z" fill="#2b2f36"/>',
            f'<text x="{ax}" y="58" font-size="12" font-weight="600" fill="#2b2f36" text-anchor="middle">N</text>']
    out.append("</svg>")

    path = os.path.join(ROOT, "renders", f"floor_map_{tower}_F{floor:02d}.svg")
    with open(path, "w") as fh:
        fh.write("\n".join(out))
    print(path)


main(int(sys.argv[1]) if len(sys.argv) > 1 else 7, sys.argv[2] if len(sys.argv) > 2 else "A")
