# Handing a project over: from plans to a live 3D catalog

Before packaging, run the [project guide's model and walkthrough checks](PROJECT_GUIDE.md#4-rebuild-and-verify). Save the viewer revision with the asset manifest so engineers have the matching code.

For each new building project. Three parties: the modeller (Claude with
Blender, guided by the product owner), the software engineer, and the admin
team that connects apartments to data.

## 1. What the modeller needs to start

| Input | Used for | Without it |
|---|---|---|
| Floor plans with apartment numbers and areas, every distinct floor (PDF/DWG) | each apartment's shape; the numbers that link to the data | layouts estimated; links need confirming by hand |
| Site plan: plot, building positions, roads, parking | placing buildings and surroundings | read off an aerial photo |
| Facade elevations or renders from each side | shape, floor heights, materials | modelled from what exists |
| Address or coordinates | real neighbours, streets, landmarks (map data) | required |
| Building ids from the admin, one per block; the project id | connecting towers to the API | added later in the settings file |
| Facts: blocks, floors, residential floors, ground-floor use | structure | inferred |

## 2. What is made (by hand each time, with these scripts)

1. `blender/build_building.py`: the buildings, site and selectable cells from the plans → `blender/building.blend`.
2. `blender/export_web.py`: → `web/building.glb`, `cells.json`, `apartments.json`, `site.json`.
3. `blender/landmarks.py`, `site_context.py`: neighbours, streets, landmarks → `web/landmarks.json`.
4. `blender/bake_light.py`: baked daylight → `web/light/`. `blender/render_backdrop.py`: skyline → `web/backdrop/`.
5. `blender/plans/render_plans.py`, `render_levels.py`, `package_levels.py`: furnished plan renders → `web/levels/`.
6. Shared kit, made once and reused: `web/furniture.glb`, `interior/`, `trees.glb`, `cars.glb`, `env/`, `draco/`.

The look follows `docs/RENDER_STYLE.md`.

## 3. The package

```
python3 tools/package_project.py projects/<developer>/<project>
```
with `projects/<developer>/<project>/project.json` holding the name, address, ABB project id, the
service's address and each tower's building id. It writes the shared kit once to `package/shared/kit-1/`, and the project to `package/<developer>/<project>/`
(for Green by Avant: `projects/avant/green/` → `package/avant/green/`). What the
developer sends goes in `projects/<developer>/<project>/inputs/`.

| File | What it is |
|---|---|
| `manifest.json` | every file with size and checksum; which shared kit it needs; towers and their building ids; map pin; counts |
| `building.glb` | the towers and the site, Draco-compressed, textures inside |
| `cells.json` | **the selectable shapes**: every cell of every tower and floor with a stable id, its box in metres, and the towers' and floors' definitions |
| `apartments.json` | every apartment: id, tower, floor, type, rooms, area, room list, and the cells it is made of |
| `links.csv` | each model apartment and the real apartment linked to it (see 5) |
| `site.json`, `landmarks.json` | trees, cars, lamps, roads, neighbours; landmarks and street names |
| `light/`, `backdrop/` | baked daylight; the far city |
| `levels/` | furnished plan renders with room and apartment outlines |

and in `package/shared/kit-1/`, shared by every project: `draco/`,
`furniture.glb`, `interior/`, `trees*`, `cars.glb`, `env/`, with its own `manifest.json`.


Green by Avant: 28 files, 6.5 MB. The kit: 45 files, 4.5 MB.

### Ids
- Apartment: `<tower>-F<floor, two digits>-<type>`, e.g. `B-F07-2A`.
- Cell: `<tower>-F<floor>-<cell>`, e.g. `B-F07-C3`. An apartment lists its cells.
- Tower: `A`, `B`, … mapped to a `buildingId` in the manifest.
These stay the same when a model is re-exported, so stored links survive.
"Polygons" in this catalog are these 3D cells: the catalog draws and picks them
itself; nobody draws outlines by hand.

## 4. What the engineer does
1. Uploads `package/<developer>/<project>/` unchanged (paths kept) to file hosting, with long cache times and CORS for the site; and `package/shared/kit-1/` the same way, the first time only.
2. Renders the catalog component on the project page:
   `<ApartmentCatalog dataUrl="<project address>/" sharedUrl="<kit address>/" … />` (props in `viewer/README.md`, "Embedding").
3. Sets the data service and the towers' building ids for that project
   (`VITE_ABB_SPIN_API`, `VITE_ABB_BUILDINGS`, or the equivalent per-project settings once the page passes them as props).
4. On pages outside abbhome.az (previews), keeps the `/abb-spin/` pass-through: the service answers abbhome.az only.

Two addresses: `dataUrl` is the project's folder, `sharedUrl` the shared kit's.
The kit (trees, cars, furniture, interior textures, sky, decoder) is the same
for every project, so it is uploaded once and a visitor who has seen one
project does not download it again for the next. A changed kit gets a new
folder (`kit-2`), and projects already published keep the one they were made
with. The demo build takes the addresses from `VITE_PACKAGE_URL` and
`VITE_SHARED_URL`. Checked with the two folders served from two separate
addresses: scene and interiors loaded from them alone.

## 5. Linking apartments to data (admin)
On abbhome.az the admin team links each selectable apartment of the model to a
real apartment in the admin UI, as they link polygons today. Nothing is drawn:
the shapes come ready in the package.

What the admin UI needs:
1. The list of model apartments, from `apartments.json` in the package: `id`
   (e.g. `B-F07-2A`), tower, floor, type, rooms, area. Shown as a table per
   tower and floor, or picked in the 3D view itself.
2. For each one, a choice of the real apartment (`propertyId`).
3. The link stored on the real apartment as `modelId`, and returned with it by
   the service.

The catalog then shows exactly those links: when the apartments of a building
arrive with `modelId`, it uses them and guesses nothing. A model apartment with
no link is not offered for sale.

`links.csv` in the package is for the demo and as a first suggestion the admin
UI can pre-fill: it pairs apartments by floor, number of rooms and nearest
area. Its `check` column marks pairs to confirm (two apartments of the same
size on a floor), model apartments with no real one, and real ones the model
lacks.

## 6. To agree with the backend
1. A `modelId` field on each apartment (text, e.g. `B-F07-2A`), set in the admin and returned by the service. It stays valid when a model is re-exported.
2. An endpoint returning a building's apartments as a plain list (the current one is shaped for the picture viewer; the catalog reads it meanwhile).
3. Where packages live, and a `packageUrl` per project.
4. `RESERVED` and other statuses in use; non-residential property types.
