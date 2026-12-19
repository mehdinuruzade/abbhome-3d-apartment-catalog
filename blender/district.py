"""Simplify two Overpass JSON extracts into offline Blender inputs.
python3 blender/district.py buildings.json streets.json

Query closed building ways within 1500 m and highway ways within 1650 m
of site_context.PLOT with 'out geom'. OSM contributors, ODbL 1.0.
"""
import json
import math
from pathlib import Path
import sys

import landmarks
import site_context as sc

ROOT = Path(__file__).resolve().parents[1]


def oriented_box(points):
    # Choose the tightest box parallel to a footprint edge. For irregular
    # outlines keep the long axis but reduce the depth to preserve floor area.
    def fit(angle):
        c, s = math.cos(angle), math.sin(angle)
        us, vs = zip(*[(x*c + y*s, y*c - x*s) for x, y in points])
        u, v = (max(us)+min(us))/2, (max(vs)+min(vs))/2
        w, d = max(us)-min(us), max(vs)-min(vs)
        return w*d, u*c-v*s, u*s+v*c, w, d, angle

    area, x, y, w, d, angle = min(fit(math.atan2(b-y, a-x))
        for (x, y), (a, b) in zip(points, points[1:] + points[:1]))
    if d > w:
        w, d, angle = d, w, angle + math.pi/2
    d = min(d, abs(sc._area(points)) / max(w, 0.01))
    return x, y, w, d, round(math.degrees(angle) % 180, 1)


def main(buildings, streets):
    model, near, centre, plot = landmarks.projection()
    marks = json.loads((ROOT / 'web/landmarks.json').read_text())
    skip = {o['id'] for o in near if o['type'] == 'way' and 'building' in o.get('tags', {})}
    skip.update(int(l['source'].split()[-1]) for l in marks['landmarks']
                if l.get('outline') and l['source'].startswith('osm way '))
    blocks, roads = [], []
    measured = 0
    for el in buildings['elements']:
        if el['id'] in skip or el['nodes'][0] != el['nodes'][-1]:
            continue
        pts = sc._clean([model(p) for p in el['geometry']])
        if len(pts) < 3:
            continue
        x, y, w, d, angle = oriented_box(pts)
        if d < 3 or math.dist((x, y), centre) > 1450 or any(a <= x <= c and b <= y <= f for a,b,c,f in plot):
            continue
        tags = el['tags']
        height = sc._height(tags, abs(sc._area(pts)))['height']
        measured += int(any(sc._number(tags.get(k)) for k in ('height', 'building:levels')))
        blocks.append([round(v, 1) for v in (x-w/2, y-d/2, x+w/2, y+d/2, height)] + [el['id'] % 9, angle])
    for el in streets['elements']:
        kind = el['tags']['highway']
        width = sc.ROAD_WIDTH.get(kind, 14)
        pts = [[round(x, 1), round(y, 1)] for x, y in map(model, el['geometry'])]
        roads.append([width, pts])
    if not blocks or not roads or buildings.get('remark') or streets.get('remark'):
        raise ValueError('Incomplete district extract')
    data = dict(source='© OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright',
                pin=sc.PLOT, dates=[a['osm3s']['timestamp_osm_base'] for a in (buildings, streets)],
                tagged_heights_or_levels=measured, blocks=blocks, roads=roads)
    (ROOT / 'data/osm/district.json').write_text(json.dumps(data, separators=(',', ':')))
    print(len(blocks), 'blocks,', measured, 'with height or levels,', len(roads), 'roads')


if __name__ == '__main__':
    main(*(json.loads(Path(path).read_text()) for path in sys.argv[1:]))
