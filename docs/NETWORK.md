# What the catalog loads: every file and API call

A reference for the engineers putting the 3D catalog on abbhome.az. It follows
the browser's Network tab for one visit: what each request is, why it is made,
and what every field means.

Two kinds of request:

- **Package files** (static): made per project by `tools/package_project.py`,
  uploaded unchanged. The project's own files load from the component's
  `dataUrl`; the files common to every project (the "shared kit") load from
  `sharedUrl`, so a visitor downloads them once for all projects. They change only
  when a project is re-exported.
- **API calls** (live): apartment status and price. These repeat every 60
  seconds while the tab is visible, which is why they appear several times.

## Order of loading

| When | Requests |
|---|---|
| Page opens | `cells.json`, `apartments.json`, `site.json`, `landmarks.json`, `apartments` (demo API), `published-spin-viewer` × 1 per linked tower |
| At the same time, for the 3D view | `building.glb`, `draco_wasm_wrapper.js` (+ `draco_decoder.wasm`), `trees.glb`, `cars.glb`, `levels.json`, `light.json`, `backdrop.json`, `city.json`, images |
| An apartment's interior is opened | `furniture.glb`, `interior/*.webp` |
| Every 60 s | `apartments`, `published-spin-viewer` again |

## Coordinates and ids (used by every file)

- **Building metres:** x east, y north, z up, origin at tower A's front-left
  corner. In three.js this is `(x, z, −y)`.
- **Apartment id:** `<tower>-F<floor, 2 digits>-<type>`, e.g. `B-F07-2A`.
- **Cell id:** `<tower>-F<floor>-<column><row>`, e.g. `B-F07-C3`.
- Ids do not change when a project is re-exported.

---

## 1. Package files: data

### `cells.json` — the selectable shapes

The 3D "polygons". Each floor of each tower is cut into cells on a grid; an
apartment is a group of cells. The catalog draws the highlight and does the
picking from these boxes, so nobody draws outlines by hand.

| Field | Meaning |
|---|---|
| `version` | Format version (1). |
| `units` | Always `"m"`. |
| `coordinates`, `grid`, `fields` | Notes for people: the axes, how cell labels are formed, what the cell fields mean. Not read by code. |
| `towers[]` | The towers. `id`: `A`, `B`, `C`. `rect`: footprint `[x0, y0, x1, y1]`. `turn`: `true` when the tower is the plan turned half a turn (C). `offset`: where the plan's own origin sits on the site. |
| `building` | `width`, `depth`, `height` of one tower in metres. |
| `site.pin` | `[latitude, longitude]` of the project, for the map. |
| `site.north_bearing` | Compass bearing of the +y axis, to turn the model to true north. |
| `site.sun` | Direction of the fixed daylight: `bearing` and `elevation` in degrees. Used for lighting only; no per-apartment sun data is shown. |
| `site.plot` | Rectangles `[x0, y0, x1, y1]` that together make the project's land. The camera is kept over them. |
| `floors[]` | `floor`: number. `z`: `[bottom, top]` in metres. `label`: display name. |
| `cells[]` | One per cell (3024 here), fields below. |
| `core_plan` | What the lift and stair core holds: `floors` it applies to, and per tower a list of `kind` (`block`, `lift`, `stairs`, `shaft`, `utility`, `vestibule`, `landing`), `label`, `rect`. Drawn in the interior view. |

A cell:

| Field | Meaning |
|---|---|
| `id` | Cell id, e.g. `A-F01-A1`. |
| `tower`, `floor` | Where it is. |
| `label` | Grid label: column letter + row number on the tower's own plan. |
| `kind` | `unit` (sellable space) or `core` (lifts, stairs, corridor). |
| `faces` | Facades it touches: `S`, `N`, `E`, `W`. Empty for an interior cell. |
| `rect` | Floor-plan footprint `[x0, y0, x1, y1]`. |
| `z` | `[bottom, top]` of the floor. |
| `box` | Pick volume `[x0, y0, z0, x1, y1, z1]`, slightly larger than the facade so it sits on the surface. |
| `area_m2` | Area of the cell. |

### `apartments.json` — the apartments of the model

One entry per apartment in the 3D model (351 here). **This is the list the
admin UI needs** to link each model apartment to a real one.

| Field | Meaning |
|---|---|
| `version` | Format version (1). |
| `source`, `areas` | Notes: which plan sheet the layouts come from and how areas were read. |
| `apartments[]` | Fields below. |

An apartment:

| Field | Meaning |
|---|---|
| `id` | Stable model id, e.g. `A-F02-2A`. The value to store as `modelId`. |
| `number` | Display number from the model (`A-201`). Replaced by the real number once linked. |
| `tower`, `floor` | Where it is. |
| `type` | Layout type on the floor: `1A`–`1D`, `2A`–`2C`, `3A`, `3B`. Picks the plan render (`unit-<type>.webp`). |
| `cells` | Ids of the cells it is made of (from `cells.json`). This is its 3D shape. |
| `room_count` | Rooms as sold (living room + bedrooms). |
| `bedrooms` | Number of bedrooms. |
| `area_m2` | Total area from the plan. Replaced by the real area once linked. |
| `area_secondary_m2` | Second figure on the plan sheet (its meaning is not stated there). Not shown. |
| `position` | Where it sits on the floor, in words ("south-west corner"). |
| `rooms[]` | `name` (Azerbaijani), `name_en`, `kind` (`hall`, `living`, `kitchen`, `bedroom`, `bathroom`, `balcony`), `area_m2`, `rects`: the room's floor as rectangles `[x0, y0, x1, y1]` on the tower's own plan. Builds the interior. |
| `status` | Default only: `available`, `reserved` or `sold`. Overwritten by live data. |
| `price` | Default only (`null`). Overwritten by live data. |

### `site.json` — what stands around the towers

Positions only; the shapes come from `trees.glb`, `cars.glb` and code. The
`fields` entry repeats this table inside the file.

| Field | One entry |
|---|---|
| `trees[]` | `[x, y, kind, scale]`. `kind`: `round`, `poplar`, `pine`. |
| `cars[]` | `[x, y, heading in degrees from +x, paint colour index]`. |
| `lamps[]` | `[x, y, heading of the arm in degrees from +x]`. |
| `roads[]` | `[width, [[x, y], …]]`: a street's centre line. |
| `blocks[]` | `[height, levels, [[x, y], …]]`: a neighbouring building, outline counter-clockwise. |

### `landmarks.json` — named places and streets

From OpenStreetMap. Shown as labels in the scene and in the Location view.

| Field | Meaning |
|---|---|
| `source` | Credit for the data (must stay visible on the map). |
| `landmarks[]` | `label` (English), `label_az`, `name` (as on the map), `kind` (`school`, `kindergarten`, `mall`, `government`), `at`: label point `[x, y]`, `outline`: the building, `grounds`: its plot, `height` in metres, `source`: the map object it came from. |
| `streets[]` | `name`, `labels`: `[x, y, angle of the street in degrees]` for each place the name is written. |

### `levels/levels.json` — the plan photos and their outlines

Describes the rendered images in `levels/`. All points are **pixels of their
image** (x right, y down).

| Field | Meaning |
|---|---|
| `masterplan` | `image`, `width`, `height`; `towers[]`: `id`, `outline`, `label` point, and `floors[]` (`floor`, `outline`) for each floor band on the facade. Used as the loading picture and where a device has no 3D. |
| `floor` | The furnished plan of a whole floor. `apartments[]`: `type`, `points` (outline), `label` point. One image serves every tower and floor; a turned tower shows it rotated. |
| `units.<type>` | The furnished plan of one layout: `image`, `width`, `height`, `rooms[]` with `name`, `name_en`, `kind`, `area_m2`, `points`, `label`. Shown in the details panel and search cards. |
| `location` | A top view of the area with `project` outline and `landmarks[]`. Only used by the `/levels` preview page. |

### `light/light.json` — settings for the baked daylight

Shadows are computed once in Blender, not live, so weak devices cope.

| Field | Meaning |
|---|---|
| `sun` | Direction to the sun as a vector `[x, y, z]`. |
| `ground` | The square that `light/ground.webp` covers: `centre` `[x, y]` and `half` (half its side, metres). |
| `height` | The square that `light/sun_height.png` covers (`centre`, `half`), and `range`: the height in metres that the brightest pixel stands for. |

### `backdrop/backdrop.json` — settings for the far city

Past the real neighbours the city is a painted ground and a 360° panorama.

| Field | Meaning |
|---|---|
| `centre` | Centre `[x, y]` of the panorama. |
| `radius` | Distance to the panorama wall, metres. |
| `top` | Height of the panorama wall. |
| `height` | Eye height the panorama was rendered from. |
| `lat` | Lowest and highest angle (degrees) the panorama image covers. |
| `ground` | The square `backdrop/ground.webp` covers: `centre`, `half`. |
| `radiance_scale` | Brightness factor the images were stored with. |
| `ring` | Inner and outer distance of the band of plain 3D blocks. Not read by the catalog. |

### `backdrop/city.json` — plain blocks of the middle distance

| Field | Meaning |
|---|---|
| `walls[]` | Wall colours. |
| `blocks[]` | `[x0, y0, x1, y1, height, wall colour index]`, one box per building (1922 here), drawn in a single call. |

---

## 2. Package files: models and images

| File | Purpose |
|---|---|
| `building.glb` | The towers, podium and site, textures inside, Draco-compressed. The largest file. |
| `blob:https://…` | Not a download. The catalog fetches `building.glb` itself to show progress, then hands it to the 3D code as an in-memory address. |
| `draco/draco_wasm_wrapper.js`, `draco_decoder.wasm` | The decoder that unpacks the compressed models. Served from the package, not a CDN. |
| `trees.glb`, `trees_leaves.webp` | Three tree models and their leaf texture; placed by `site.json`. |
| `cars.glb` | Car models; placed by `site.json`. |
| `furniture.glb` | Furniture for apartment interiors. Loaded only when an interior is opened. |
| `interior/*.webp` | Floor, wall and fabric textures for interiors. Same timing. |
| `light/*.webp`, `light/sun_height.png` | Baked sun and sky light for towers and ground. |
| `backdrop/*.webp` | Painted ground and day and night skyline. |
| `env/*` | Sky image and ground textures (asphalt, grass, paving). |
| `levels/*.webp` | The plan photos described by `levels.json`. |

`building.glb`, `cells.json`, `apartments.json`, `site.json`, `landmarks.json`,
`light/`, `backdrop/` and `levels/` are per project. The rest is the same for
every project and lives in the shared kit (`package/shared/kit-1/`). Each of
the two folders has a `manifest.json` giving every file's size and checksum.

The textures are separate files on purpose: the browser fetches them in
parallel, shows the scene as they arrive, and re-downloads only the one that
changed. An interior asks for about 26 of them (colour, relief and roughness
for each material in view); over HTTP/2 they share one connection.

---

## 3. API calls

### `published-spin-viewer` — live apartments from ABB Home

`GET <service>/buildings/{buildingId}/published-spin-viewer`, one call per
tower that has a building id (A → 13 and B → 14 here, hence two calls). This is
the existing service of the picture viewer; the catalog reads only the
apartments in it.

| Field | Meaning | Used by the catalog |
|---|---|---|
| `buildingId`, `buildingName` | The building. | No |
| `views[]` | One per side of the picture viewer. | Only to reach the polygons |
| `views[].sideName`, `imageUrl`, `images[]` | The side's number and its picture frames. | No |
| `views[].polygons[].id`, `coordinates[]` | A hand-drawn outline on the picture, in pixels. Changes with each publication. | No |
| `views[].polygons[].property` | The real apartment, fields below. An apartment on a corner appears in two views; it is counted once by `propertyId`. | Yes |

`property`:

| Field | Meaning |
|---|---|
| `propertyId` | Stable id of the real apartment. Kept on the model apartment for applications. |
| `propertyNumber` | Its number in the building. Shown as `<tower>-<number>`. |
| `propertyType` | Only `residential` is taken. |
| `status` | `AVAILABLE`, `RESERVED`, `SOLD`. Anything else is shown as sold. |
| `area` | Real area, m². Replaces the model's. |
| `roomCount` | Rooms. Used for pairing in the demo. |
| `price` | Price in manat; `null` or 0 shows "price on request". |
| `floorNumber` | Floor, as text. Used for pairing in the demo. |
| `planUrl` | Small plan picture. Not used: the catalog has its own plan photos. |
| `modelId` | **Requested addition.** The model apartment id set in the admin (`B-F07-2A`). When present the catalog uses it and guesses nothing. Without it (today) it pairs by floor, rooms and nearest area, for the demo only. |

On the demo this call goes through `/abb-spin/` on the demo's own address,
because the service answers pages on abbhome.az only. On abbhome.az the
catalog calls the service directly (`VITE_ABB_SPIN_API`).

### `apartments` — the demo's own status API

`GET /api/apartments`. Belongs to the proof of concept: it serves the status
and price set in the demo admin page. **Not needed on abbhome.az**; pass
`apiUrl={null}` to switch it off.

```json
{ "apartments": [{ "id": "A-F02-2A", "status": "available", "price": null }] }
```

| Field | Meaning |
|---|---|
| `id` | Model apartment id. |
| `status` | `available`, `reserved` or `sold`. |
| `price` | Number, or `null`. |

Where both sources know an apartment, ABB Home's data is applied last and wins.

### Other calls of the demo API (not in a plain page load)

| Call | When | Body |
|---|---|---|
| `POST /api/events` | Anonymous usage counts | `type` (e.g. `apartment_opened`, `inside_opened`, `filters_used`), `sid` (random id of the browser tab's session), optional `apt`, `detail`. No personal data. |
| `POST /api/leads` | Apply, when the page gives no `onEnquire` | `apartment`, `route` (`cash` or `mortgage`), `user` (`id`, `name`), `link`, `lang`. On abbhome.az the site's own application flow replaces this. |
