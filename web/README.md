# Web assets

Generated from `blender/building.blend` and `data/typical_floor_plan.json`. Don't
edit these by hand; rebuild them.

| File | What it is |
|---|---|
| `building.glb` | The visual model with the site: one mesh per material, Draco-compressed, baked ambient occlusion in each material's occlusion texture. It holds tower A only; a viewer places A's meshes again for B and C (see Towers). Load it with three.js `GLTFLoader` + `DRACOLoader` (decoder in `draco/`); the occlusion texture inside is WebP (`EXT_texture_webp`). |
| `ao.jpg` | The baked occlusion atlas on its own. It's already inside `building.glb`. |
| `draco/` | three.js's Draco decoder (`draco_wasm_wrapper.js`, `draco_decoder.wasm`; `draco_decoder.js` for browsers without WebAssembly), so the catalog decodes the models without a CDN. |
| `cells.json` | Every clickable cell: ID, floor, plan footprint, 3D pick box, which facades it touches, unit or core. Enough to build the hover/click layer and the back-office floor map. |
| `apartments.json` | Default layout: the floor plan's 9 apartments on each of floors 2–14 (117 in all), each as a list of cell IDs with type, areas, room count and rooms. Seed data for the back office. |
| `cells.glb` | The same cells as 3D boxes, one node per cell named by its ID, cell data in `extras` (three.js `userData`). Optional, since `cells.json` already has each box; the catalog does not load it. |
| `site.json` | Trees (`[x, y, kind, size]`), parked cars (`[x, y, heading°, paint]`) and street lamps (`[x, y, heading° of the arm]`) around the building, in building metres. The viewer draws them as instances, so they are not in `building.glb`. |
| `preview.html` | A plain viewer for checking the export: orbit, a live sun, baked occlusion on/off. Not the catalog. |

## Towers

The complex has three identical towers with the same floor plans, laid out after
the client's aerial view:
- **A** is the tower modelled from the renders, its front on Ruhulla Axundov street.
- **B** stands the same way round 66 m east along the street. A one-storey podium
  with shopfronts joins it to A.
- **C** stands straight behind A across the internal street, in line with it,
  turned half round so the two cores face each other.

Site layout, after the client's aerial view:
- **Internal street:** runs behind A and B, from the street on the west to
  Mahir Əmirov.
- **Ring road round C:** up its east side, along its north side and down its west
  side. The north side runs on to the street on the west.
- **Parking:** perpendicular bays line the internal street (the courtyard side and
  behind the podium) and C's east side.
- **Courtyard:** east of C's ring road. Two big lawns either side of a central path,
  with a pergola, an umbrella pavilion and flower beds; a playground and a seating
  area at the far end; a treed strip along the fence.
- **Planting:** lawn strips with low hedges between the parking and the buildings,
  and a small park of trees on B's east side.

`cells.json` → `towers` gives each tower's footprint `rect`, and `turn` and
`offset`: a point (x, y) of tower A's plan stands at (x + dx, y + dy) in B, and at
(dx − x, dy − y) in C. Everything in the files (cell rectangles and boxes, room
rectangles, the core plan) is already placed where each tower stands. A turned
tower's facades are its own turned, so C's front faces north.

The 3D model holds tower A's meshes, named `A_glass`, `A_stone`, … (the
podium's start with `P_`); towers B and C are the same geometry and are not in
the file (it is 1.8 MB instead of 3.1 MB, and tower A alone gets the whole
occlusion atlas, about 7 texels per metre). A viewer places each A mesh again
for B and C from `cells.json` → `towers`: moved by (dx, 0, −dy) in three.js, and
for a turned tower also turned half round about the vertical axis (the
viewer's `placeTowers`). Naming the copies `B_…` and `C_…` with their own
materials lets a viewer cut one tower open and leave the others whole. B and
C share A's baked occlusion, so the podium's shade on A's ground floor shows on
C too. `cells.json` → `site` → `plot` gives the project's
land as rectangles.

## Cells and apartments

The cell grid follows the walls of the typical floor plan: 9 × 8 cells per floor
and tower, 3024 in total, each a room or a group of rooms. Where a wall meets the facade, its
line sits on a pier, wood strip or recess edge, so apartment edges never cut
through a window. Apartments are not in the 3D model. An apartment is a list of
cell IDs, so the back office can merge or regroup neighbouring cells without
touching the 3D files.

Cell ID format: `B-F07-C3` = tower B, floor 7, column C, row 3.
- Columns A–I and rows 1–8 are counted on the tower's own plan, from its front-left
  corner. For A and B that runs west to east and south to north; for C it is
  turned.
- The ground floor is floor 1.
- `tower` and `label` repeat the ID's parts.
- `kind` is `unit` (sellable space) or `core` (lifts, stairs, corridor: 21 cells per
  floor and tower).

`apartments.json` gives floors 2–14 of every tower the plan's layout, 351
apartments in all. Floors 13–14 are assumed to match the typical floor. Apartment
IDs use the tower and the plan's type codes: `B-F07-2A` is the 2A apartment on
floor 7 of tower B, and `tower` repeats the letter. `type` is the code on the
sheet, and its first digit is the room count (`room_count`, living room included,
kitchen excluded).

Numbers are placeholders until the developer's own numbering is known. Each is the
tower, then floor × 100 plus the apartment's place around the floor. Places start
at the tower's front-left corner and go along the front (2A = 01, 2B = 02, … 1A = 09),
so B-703 is floor 7's 1B in tower B.
Status starts as `available` and price as `null`. The ground floor (shops) has
cells but no default apartments.

`area_m2` is the sheet's black total for each type, which is the sum of its rooms,
balcony included; show this one to buyers. `area_secondary_m2` is the red figure
under it; the sheet doesn't say what it measures.

Each apartment's `rooms` carries the room plan: `name` as on the sheet
(`Mətbəx`), `name_en` (`Kitchen`), `kind` (`living`, `bedroom`, `kitchen`,
`bathroom`, `hall`, `balcony`), the official `area_m2`, and `rects`, the room's
shape as one or more `[x0, y0, x1, y1]` rectangles in building metres. The rooms of
an apartment tile its cells exactly. Room outlines are read off the sheet, so the
drawn sizes are close to but not exactly the official areas; label rooms with
`area_m2`. The shapes live in `data/typical_floor_plan.json` in cell-grid units,
so they stay on the grid if the model is rescaled.

**Cell IDs are permanent.** Once apartments are tagged, a model change must keep the
same IDs. The grid lines are `CELL_X` / `CELL_Y` in `blender/build_building.py`, and
the apartment-to-cell mapping is in `data/typical_floor_plan.json`.

Fields in `cells.json`:

- `rect`: `[x0, y0, x1, y1]` floor-plan footprint in metres
- `z`: `[bottom, top]` of the floor
- `box`: `[x0, y0, z0, x1, y1, z1]` pick volume. It stands 0.15 m outside the
  facade (further at the stair core's balconies), so a pointer hits it before the
  building.
- `faces`: facades the cell touches (`S`, `N`, `E`, `W`). Empty means an interior
  cell, which can't be hovered from outside and only shows in floor view.
- `area_m2`: geometric area of the cell. Apartment areas in `apartments.json` are
  the official ones from the plan; show those to buyers.

`cells.json` → `core_plan` says what each tower's 21 core cells hold on the floors
it lists (2–14), read off the sheet: `towers` → `A`, `B`, `C`, each a list of features
where that tower stands. Each feature has a `kind`, a `label` and a `rect` in
metres:
- `block`: the walled lift core and stair core.
- `lift`: four lift cars (630, 1000, 1000 and 630 kg).
- `shaft` and `utility`: service shafts and small utility rooms.
- `stairs`: the two scissor stairs.
- `vestibule`: one down each side of the stair core.
- `landing`: the open-air landing outside the north face.

`side` is where a lift's doors open or a stair's doors are. The source is
`core_plan` in `data/typical_floor_plan.json`, in cell-grid units like the rooms.

Coordinates are building coordinates in metres: x east, y north, z up, origin at
the south-west corner at ground level. The building is 34.55 × 27.02 m with 3.3 m
floors. The 3.3 m came from a stair note on an earlier sheet; the current sheet has
none, but its proportions and room areas fit this size. glTF is Y-up, so a building
point `(x, y, z)` is at three.js `(x, z, -y)`. That applies to both `.glb` files and
to any box you build from `cells.json`.

## Site and surroundings

The building stands at the client's pin on Ruhulla Axundov street, Baku
(40.414131, 49.960717), shifted 7 m east along the street to clear the 9-storey
tower next door, with its front (the building's −y side) facing the street. The
neighbourhood in `building.glb` comes from OpenStreetMap
(`data/osm/area.json`, downloaded 29 Oct 2026; © OpenStreetMap contributors,
ODbL): building footprints extruded to their mapped storeys (guessed from
footprint size where none are mapped), streets, paths and green areas. It also has
trees: the few that are mapped, plus trees planted along streets and on green
areas, because the satellite view shows the streets lined with them, and street
lamps every 22 m or so along the sidewalks, alternating sides. Mapped
buildings on the plot itself are left out, since the new building replaces them.
`blender/site_context.py` does the conversion; `PLOT`, `PLOT_OFFSET` and
`FRONT_STREET` at its top set the placement.

For the viewer's textures, `building.glb` carries texture coordinates (`TEXCOORD_0`)
on the ground surfaces in metres, and on the neighbours' walls in window bays
across and floors up. Each neighbouring building's wall colour is a vertex colour
(`COLOR_0`). The textures themselves are drawn in the browser
(`viewer/src/viewer/textures.ts`); the baked ambient occlusion moves to
`TEXCOORD_1` on the materials that have both.

`cells.json` → `site` records the pin, `north_bearing` (the compass bearing of the
building's +y axis, its back: about 331°, so the front faces about 151°) and the
sun used for lighting. A true compass bearing `b` points along building angle
`b − north_bearing`; the viewer uses this for the sun and its north arrows.

## Landmarks and street names

`landmarks.json` marks named places round the site and labels the streets,
from OpenStreetMap (© OpenStreetMap contributors, ODbL). It is made by
`python3 blender/landmarks.py`, which places everything exactly as the rest of
the map. The places come from OpenStreetMap's Nominatim search (the searches
are in the script's docstring, the answers in `data/osm/nominatim/`). A place
found as a point takes the outline of the mapped building it stands in, and of
its grounds.
- `landmarks`: `label` (English), `label_az`, `kind` (`school`, `kindergarten`,
  `mall`, `government`), the mapped `name`, `at` `[x, y]`, the building's
  `outline` and its plot's `grounds` (each `[[x, y], ...]` or `null`), `height`
  (or `null`), and `source` (the OSM element).
- `streets`: each named street once, whatever its spellings, with one or two
  `labels` `[x, y, angle]`. Angle is the street's direction in degrees from +x.

## Rebuilding

```bash
B=/Applications/Blender.app/Contents/MacOS/Blender
$B --background blender/building.blend --python blender/build_building.py   # model + cells
$B --background blender/building.blend --python blender/export_web.py       # this folder (~25 s with the AO bake)
python3 tools/floor_map.py 7 B                                               # renders/floor_map_B_F07.svg
```

To preview, serve this folder (`python3 -m http.server 8765 --directory web`) and
open `http://localhost:8765/preview.html`.
