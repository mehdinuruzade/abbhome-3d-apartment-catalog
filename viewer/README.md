# Apartment catalog viewer

React + three.js (react-three-fiber) viewer for the building in `../web`.

```bash
node run-demo.mjs  # from the project root: the whole local demo (data server + catalog) in one step
npm install        # here, once
npm run dev        # the catalog alone: http://localhost:5173 (back office /admin, host example /host-example)
npm run build      # type-check, then a static build in dist/
```

The dev server serves `../web` (the Blender export) at the site root, so
`/building.glb`, `/cells.json` and `/apartments.json` are always the latest export.

## Using it on your site

The catalog is a React component, `ApartmentCatalog`; see "Embedding on
abbhome.az" below for the props, the login and application hand-off, and the
small API the site serves for live statuses and prices.

## What it does

The visitor goes Complex → Tower → Floor → Apartment (see "Finding your way"
below for every control).
- Hover a tower to outline it with its name and available count; click it to
  focus it. In a focused tower, hovering shows the floor as a band with the
  apartment under the pointer outlined; click it for the details panel (rooms,
  areas, price, position on the floor, copy link, enquire), double-click to cut
  the tower open at that floor.
- Floor view: the building is cut above the floor and its plan is laid on the cut,
  room by room, furnished, with low cut-away walls, windows and open doors. The
  core shows its four lifts, service shafts and two stairs. Picking an apartment
  there zooms in on its plan in floor finishes with every room labelled; zooming
  in by hand labels all rooms once they are big enough to read. At night the rooms
  are lit from inside.
- **Live 3D with a plan fallback** (`src/ApartmentCatalog.tsx`). On supported
  devices the catalog loads the interactive scene immediately, showing the
  Blender masterplan while it loads. Devices without hardware WebGL 2 use
  the selectable masterplan and furnished floors from `web/levels/`. Search,
  availability and apartment details still work. Interior and balcony
  walkthroughs require 3D. Use `?q=none` to test the fallback.
  - **Device check** (`GPU` in `src/viewer/assets.ts`): no WebGL 2 or software
    drawing → no 3D button, the renders only; phones, few cores, little memory
    or a slow test draw → the light 3D scene; otherwise the full one.
    `?q=low|high` forces one.
  - **Drawn on demand:** the 3D scene draws a frame only when the view changes
    (`frameloop="demand"`, with `Settle` in `BuildingViewer.tsx` covering
    textures arriving). Nothing moves by itself: no driving cars, walking
    people or slow turn, so an idle catalog uses no processor.
- **Live data from ABB Home** (`src/catalog/abb.ts`, settings `ABB` in
  `src/config.ts`): the catalog reads the apartments of each building from ABB
  Home's spin-viewer service (`buildings/<id>/published-spin-viewer`; towers A
  and B are buildings 13 and 14) and links them to the model's apartments floor
  by floor: same rooms, nearest area. A linked apartment takes the real number
  (`A-55`), area, price, status and `propertyId`. In a tower whose data covers
  most floors, model apartments with no real counterpart are left out. Two
  equal apartments on a floor are paired in number order, which is an
  assumption. The service answers only pages on abbhome.az, so the demo goes
  through a proxy on its own address, `/abb-spin/` (`vite.config.ts`, and
  `netlify/functions/abb-spin.mjs` when deployed); on abbhome.az set
  `VITE_ABB_SPIN_API` to the service. `VITE_ABB_SPIN_API=off` turns it off.
  It refreshes every minute, and wins over the demo back office's values.
- **Blender renders inside the catalog** (`src/levels/renders.tsx`, images and
  outlines in `web/levels/`, packed by `blender/package_levels.py`; style in
  `docs/RENDER_STYLE.md`). Where a render is missing the drawn plans are used.
  - **Start screen:** the masterplan render.
  - **Apartment plan** in the details panel and its enlarged view: the furnished
    render of that apartment type, rooms named and measured (turned for tower C).
  - **Availability → Floor plan:** one floor of a tower as its furnished render,
    each apartment outlined in its status colour; pick the floor above it; hover
    and click as on the grid, with the same filters fading apartments.
  - `/levels` shows the renders on their own, as a preview of the hand-over package.
- **The open apartment** (`src/ui/DetailsPanel.tsx`), right:
  - **Head:** tower, floor and type, the number, the status, save (heart) and close.
  - **Price** in a blue band, with arrows to the previous and next apartment on
    the floor.
  - **Key facts** as four tiles: area, rooms, bedrooms, floor.
  - **Explore** buttons with icons: View inside, View from the balcony, Show floor.
  - **Sun** as a card: hours of direct sun on the date and through which sides.
  - **Plan** (click or **Enlarge plan** opens it over the whole catalog), the
    rooms with their floor colours and areas, the same layout on other floors,
    and where it sits on the floor.
  - **Apply**, **PDF** and **Copy link** stay at the foot while the rest scrolls.
  - On a phone it is a sheet along the bottom: half open at first so the
    apartment stays in view, fully open with the handle or by scrolling. The
    large plan fills the screen.
- The details panel draws the apartment's plan like an architect's sheet. It shows
  floor finishes (oak, stone tiles, ceramic, decking), walls with windows, door
  swings, furniture for each room type, and each room's name and area. The floor
  map under it shows the lifts and stairs.
- **Find an apartment** (`src/ui/FilterPanel.tsx`), top left:
  - The header shows the number found (blue while a filter is on); the Find tab
    shows how many filters are on.
  - **Tower** and **rooms** are chips. **Floor** and **area** are sliders with two
    handles (`src/ui/DualRange.tsx`), their values beside the name.
  - **More filters** opens price (₼) and status (chips with the status colour).
  - A switch shows availability on the building, and **Clear filters** appears
    while any filter is on.
  - The results can be sorted by floor, by price (low to high) or by area (large
    to small); the choice is remembered in the browser.
  - The matching apartments are tinted on the building, and the floor list shows
    which are available or matching on each floor.
  - On a phone **Results** shows the matching list and **Building** highlights
    those homes in 3D. One match opens directly and zero matches offers a reset.
    Returning from a home restores the filters, list size and scroll position.
- Landmarks and street names (`src/viewer/Landmarks.tsx`, from `landmarks.json`):
  - Each landmark is outlined on its roof in its own colour, with a pole and a
    card above. The card shows an icon, the English and Azerbaijani names, and
    the distance from the building. A landmark beyond the mapped neighbours gets
    a plain block of its mapped outline.
  - Street names lie along their streets as blue name plates.
  - Labels the tower stands in front of are hidden, and all of them are hidden in
    floor view.
- Day or night: the sun/moon button at the end of the camera bar switches the
  scene (the sun study is in the module menu).
- Three towers (A, B, C, with the same plans). The towers and floors list
  (`src/ui/FloorPicker.tsx`) stands down the right edge:
  - **Complex**, then the towers side by side with their available apartments.
  - For the focused tower: **Exterior**, then its floors top first. Each floor
    has a dot per apartment, coloured by status and bright when it counts (on
    sale, or matching the filters); the ground floor says it has no flats.
  - Pointing at a tower or a floor in the list outlines it on the building.
  - The open apartment's floor is ringed.
  - The letters over the roofs focus a tower too, and the filters can pick one.
    Floor view cuts only the focused tower open.
- On phones:
  - The towers and floors become one row above the bottom menu, scrolling
    sideways to the open floor, with a count under each floor instead of dots.
  - The camera is a small column at the right edge (compass, **Camera views**
    menu, day/night).
  - The menu spans the bottom edge, and the details panel becomes a bottom
    sheet. Buttons are at least 44 px high for thumbs.

## Start screen, modules, grid and cards (after marygold-studio.com)

Ideas taken from the research in `research/merygold-studio.md`.
Screenshots are in `renders/marygold-ideas/`.

- **Start screen** (`src/ui/Loader.tsx`): a full-screen picture with the
  project name, address, a line about it, the loading progress and **Start**.
  Start is enabled once the model is in the scene. A link that already points
  somewhere (`apt`, `tower`, `floor`, `inside`, `study`, `view`) skips the
  button. The picture, `src/assets/poster.jpg`, is **rendered from this 3D model in
  Blender** (`blender/render_poster.py`, Cycles, about 20 seconds): a clean
  architectural-model look, not a photoreal marketing render. Re-run the script
  after a model change, or replace the file with a studio render (same file
  name, about 1920×1080, JPEG under about 600 kB). The small "Image from the 3D model" note
  in the corner is `posterNote` in `i18n.ts`; change or remove it with the
  render.
- **Module menu** (`src/ui/ModuleBar.tsx`), bottom centre under the camera
  buttons: each module has an icon and a label. On phones the menu spans the
  bottom edge, and it gives way to the details sheet, the sun study and the
  inside view.
  - **Building** returns to the complex. From the map it resumes the previous view.
  - **Availability:** the grid, see below.
  - **Sun:** the sun study.
  - **Inside:** into the open apartment, or with none open, the grid to choose one.
  - **Location:** an OpenStreetMap map of the area, see "Location map" below.
- **Availability grid** (`src/ui/AvailabilityGrid.tsx`, `UnitGrid` in
  `src/ui/Units.tsx`): each tower floor by floor, its apartments along each
  floor, coloured by status. Each cell shows the number and the price in
  thousands (or the type when the price is on request).
  - **Tower tabs** (All towers, A, B, C, with available counts) open on the
    tower in focus or one with matching apartments. Phones start with one tower.
    Floor plan follows the current floor or the last apartment preview.
    Counts reflect both the search filters and the room chips.
  - **Room chips** (Any, 1-, 2-, 3-room) fade the others, on top of the filters.
  - Hovering or focusing a cell shows its plan and facts underneath, with an
    **Open apartment** button (**Look inside** when chosen from Inside); a click
    opens it and flies to it.
  - On a touch screen the first tap previews and the second tap (or the button)
    opens.
  - It is read only. The back office's apartment picker uses the same grid.
- **Hover card** (`src/ui/Tooltip.tsx`): over an apartment it shows a small
  plan (`PlanThumb`), the number and status, rooms and area, floor, tower and
  type, the price, and the hours of direct sun that day (or the sun study's
  day). It also says what a click and a double-click do. A tap on a phone pins
  it with **Details** and **Open floor** buttons, as before.
- **Result cards** (`src/ui/FilterPanel.tsx`): the results under the filters are
  cards with the plan, 24 at a time ("Show more"). **Cards / List** switches to
  the compact one-line list; the choice is kept in this browser.

## Location map

`src/ui/LocationMap.tsx`; screenshots in `renders/location-map/`.

- **The map:** a plain 2D map drawn from map tiles, written by hand without a
  map library. It uses 256-pixel Web Mercator tiles at whole zoom levels
  (12–19). Drag to move; zoom with the wheel, a pinch, the + / − buttons or
  the + / − keys; the arrow keys move it. The frame button ("Show all") fits it
  again.
- **What it shows:**
  - The three towers' footprints, lettered A, B and C from zoom 17.
  - A pin with the project's name.
  - The four landmarks with their icons, names, distance and walking time.
  - Dashed rings for 5 and 10 minutes on foot. Walking time is 80 m a minute
    plus a quarter for detours, so the rings are 320 m and 640 m across the
    ground.
- **How it opens:** it fits the complex and all the landmarks into the part of
  the map the list leaves free.
- **The list:** on the right; on phones a sheet along the bottom.
  - Hovering or tapping a row highlights its marker.
  - Clicking a row centres the map on that place.
- **Leaving it:** "Back to 3D", the close button, Escape or another module
  returns to the building. The 3D views keep their landmark cards and street
  plates.
- **Positions:** `src/catalog/geo.ts` turns building metres into latitude and
  longitude. It inverts the transform in `blender/site_context.py`, using
  `site.pin` and `site.north_bearing` from `cells.json`, with the pin at
  (width / 2 − 7, depth / 2). Checked on the map: the four markers sit on
  their buildings, and the towers sit on the plot north of Ruhulla Axundov
  street. If `PLOT_OFFSET` in `site_context.py` ever changes, change it in
  `geo.ts` too.
- **Tiles:** set by one constant, `MAP_TILES` in `src/config.ts` (the
  `{z}/{x}/{y}` address). It can be overridden at build time with
  `VITE_MAP_TILES`, and the credit with `VITE_MAP_ATTRIBUTION` and
  `VITE_MAP_ATTRIBUTION_URL`.
  - The default is OpenStreetMap's own tile server, with the required credit
    "© OpenStreetMap contributors" linked in the corner.
  - **OpenStreetMap's tile usage policy allows a demo like this one, not
    production traffic.** On abbhome.az use the site's own tile provider, or a
    commercial or self-hosted one.
- **Without tiles** (offline, blocked): the map shows the markers, footprints
  and rings on a plain grid, with a short message. Nothing else in the catalog
  needs the tiles.
- **Landmark names:** shown in Azerbaijani in AZ and in English otherwise. The
  data has no Russian names, so Russian shows the English ones, as the 3D
  cards do.

## Finding your way

- **Breadcrumb** (`src/ui/Breadcrumb.tsx`), top centre: `Complex › Tower B ›
  Floor 7 › B-703`. Earlier steps go directly to that level. The standalone
  demo uses browser Back and Forward for selections, search, comparisons,
  plans, the map and the application dialog. Walking across a room boundary
  updates the URL in place. **Back** and Escape return to the previous step.
  A fresh link steps up the building hierarchy. The language switch sits at
  the end of the breadcrumb. On phones only the last two steps show.
- **Picking** (`FacadeLayer` in `BuildingViewer.tsx`): in the complex view a
  click on a tower focuses it (apartments are too small to pick from that far).
  Towers other than the focused one stay pickable as a whole. The pick targets
  are a `Hover` (`{ tower, floor, apt }`) per instance; `ApartmentCatalog.tsx`
  decides what a click, a double-click or a tap does.
- **Highlights**: an outline with a soft glow and a light fill (`Highlight`,
  edges from `prismEdges` in `geometry.ts`) for the hovered tower, floor band,
  hovered and selected apartment. The availability tint keeps the status colours,
  with a legend under the breadcrumb while it shows.
- **Phones** (no hover): the first tap previews (the tooltip stays, with
  Details / Open floor / Open the tower buttons), a second tap on the same thing
  opens it, a tap on empty ground clears it. One finger orbits, two pan and
  zoom. A one-time hint says so (`catalog-touch-hint` in localStorage).
- **Camera bar** (`src/ui/CameraBar.tsx`), bottom centre: a compass that turns
  with the camera (click: north up), Reset, and Front, Back, Top, Courtyard
  (`presetView` in `BuildingViewer.tsx`; the courtyard target is fixed in
  building metres there). Front and Back follow the focused tower, so for C
  Front is its north side. The orbit target stays inside `BOUNDS` round the
  site. Until the visitor first touches anything the complex turns slowly
  (`SPIN`); not with "reduce motion" set.
- **Details panel**: ‹ › step round the floor; "Same layout on other floors"
  lists the type's floors, coloured by status; the heart saves the apartment.
- **Saved and compare** (`src/catalog/favourites.ts`, `src/ui/ComparePanel.tsx`):
  saved IDs live in localStorage (`catalog-favourites`). The filter panel's
  Saved tab lists them; Compare opens a table of area, rooms, floor, hours of
  sun on the sun date, price and status, the best area and sun in green.
- **Results list**: under the filters, every matching apartment (number,
  rooms, area, floor, status dot). Hovering a row outlines it in 3D (visible
  when its tower is in view), clicking flies to it.
- **Keyboard**: Escape steps back (or closes a tap preview or the compare
  table); ↑ ↓ step floors (with an apartment open: the same layout a floor up
  or down; in tower view the first ↑ opens floor 2); ← → step round the floor
  (in the complex view they step through the towers). Focus moves to the
  details panel's heading when it opens. Icon buttons carry labels.
- **Loading** (`src/ui/Loader.tsx`): the model is downloaded with a byte
  progress bar, then handed to the loader as a blob URL; the screen fades once
  the model is in the scene.

The address bar keeps the state, so a copied link opens the same view:

| Parameter | Example | Meaning |
|---|---|---|
| `apt` | `B-F07-2A` | the open apartment |
| `tower` | `B` | the focused tower |
| `floor` | `7` | floor view of the focused tower |
| `time` | `night` | night (day if absent) |
| `study` | `2026-06-21T18:30` | sun study on that date and time (the time is written when the clock stops) |
| `view` | `front`, `back`, `top`, `courtyard` | camera preset; dropped as soon as the camera is moved by hand |
| `lang` | `az`, `en`, `ru` | language (otherwise the last one chosen, then Azerbaijani) |
| `inside` | `dollhouse`, `balcony`, `2` | inside the open apartment: the dollhouse, the balcony, or standing in room 2 (its index in `rooms`) |
| `finish` | `dark` | the dark finishing package inside (light if absent) |

## Inside the apartment

The details panel's **View inside** and **View from the balcony** open the
apartment on its own (`src/viewer/Inside.tsx`, UI in `src/ui/InsidePanel.tsx`):
- **Dollhouse**: the tower is cut away at the apartment's floor and the
  apartment stands on the cut at full height (`ROOM_H` 2.75 m), no ceiling,
  the rest of the floor a pale plate with the other apartments outlined. Room
  labels lie on the floors; clicking one, or a floor, stands you in that room.
- **Standing in a room**: the camera at eye height (`EYE` 1.6 m) at the real
  floor's height, with a wider lens (68°). Drag turns the view like a photo
  sphere, the wheel or a pinch zooms the lens. `roomShot` picks where to stand:
  back from the room's nearest window looking square out of it, or, in rooms
  without one, at the end nearest the door looking down the room. Blue doorway
  markers name the next rooms; the mini plan in the corner shows where you
  stand and which way you look, and a click on it moves you.
- **The view out**: while you stand inside, the tower stays whole round you;
  only a box the size of the apartment, floor to ceiling, is cut out of it
  (six clipping planes with `clipIntersection`, `hollow` in `Building`). The
  modelled facade and the tower's solid core block don't line up with the
  room plan, so they would otherwise stand inside the rooms. Out of the
  windows are the real neighbours, towers and streets at the right height.
- **Balcony**: on the balcony looking out over the railing, with the landmark
  and street labels (only here: inside they would show through the walls) and
  the compass in the camera bar.
- **Interior detail** at full height (`fullWall`, `partsOf(item, h)` in
  `Interiors.tsx`): walls to the ceiling with skirting, window sills, frames,
  mullions and lintels, clearer glass (`pane`), door leaves with frames and the
  wall over them, wardrobes and fridge at full size, kitchen wall units and a
  hood, a picture over the sofa and the bed, curtains on rails at living-room
  and bedroom windows, ceiling lamps that glow (with a warm point light per
  room at night), floors in their finishes (planks, tiles, decking), and
  contact shadows under the furniture.
- **Finish**: Light / Dark in the camera bar swaps woods, cabinetry, fabrics,
  curtains and floors (`DARK_FINISH`, `DARK_FLOORS` in `Interiors.tsx`).
- Back or Escape go from a room to the dollhouse, then out to the apartment;
  the apartment step of the breadcrumb leaves too. Arrow keys do nothing
  inside. On phones the floor strip is hidden inside and the camera bar wraps.

The interior is still the one worked out from the room plan (illustrative),
now at full height.

## Realism (third round)

- **One tower, placed three times**: `building.glb` holds tower A only
  (`blender/export_web.py` no longer exports `Building_B` / `Building_C`).
  `placeTowers` in `BuildingViewer.tsx` adds A's meshes again for B and C, sharing
  their geometry, as `B_…` / `C_…` with their own material copies, so cutting one
  tower open (floor view, dollhouse, the box cut out to stand inside) still
  leaves the others whole. `cells.json` and `apartments.json` are unchanged.
- **Rooftops** (`src/viewer/Rooftops.tsx`): concrete pavers on the roof slabs, a
  parapet round each of the four roof blocks, two clusters of six
  air-conditioning units on steel frames, and the lift overrun over the lift
  core (from `core_plan`), on each tower. A tower cut open loses its roof plant.
- **Baked daylight, no shadow map** (`src/viewer/baked.ts`, `BakedLight.tsx`;
  baked by `blender/bake_light.py` into `web/light/`). The sun no longer moves,
  so its shadows and the sky's soft occlusion are worked out once in Blender
  (Cycles, a slightly wide sun for soft edges) and every device gets them:
  - towers, podium and the site's atlas parts: sun and sky visibility in the
    occlusion-atlas layout of `building.glb` (the same UVs), one channel per
    tower, as B and C stand among other neighbours than A (`tower_sun.webp`,
    `tower_sky.webp`; the sky map replaces the model's own AO map);
  - the ground round the complex (512 m square): a top-down map of sun and
    sky visibility, so tower, neighbour and tree shadows and the darkening at
    the feet of buildings lie on streets, paving and lawns (`ground.webp`);
  - everything else (trees, cars, the neighbours' walls and roofs, roof plant,
    people): `sun_height.png`, a shadow map baked once, storing for each ground
    point the height at which the sun ray landing there first meets something;
    a point below it is in shade (five taps, softer the farther the caster).
  The shaders scale the sun by the map and the sky light by the occlusion.
  At night (and during a sun study) the sun maps are off and only the sky
  occlusion stays; the tower cut open in floor view or the dollhouse is left
  out of the height map. Inside an apartment the sun reaches only where its ray
  leaves through one of the room's windows (`roomLight.ts`). Re-run
  `bake_light.py` after the model or `site.json` changes (about 10 minutes).
- **Screen-space AO and SMAA** (`src/viewer/PostEffects.tsx`): no longer needed
  with the baked occlusion, so only on request with `?fx=1` (the canvas's own
  antialiasing is used otherwise). In development `window.__fx` holds the passes.
- **Rooms behind the glass** (`addRoomsBehindGlass` in `surfaces.ts`): interior
  mapping. The eye ray goes on into a 3.4 × 3.3 × 4 m room behind each bay and
  picks up its back wall, side walls, wood or pale floor and ceiling, darker
  with depth, so the rooms shift with the view; curtains and blinds stay in
  front, and lit rooms at night glow in the room's own shading.
- **Vegetation** (`Dressing.tsx`): crowns with more, smaller lobes round the
  main ones, shaded darker underneath and inside (vertex colours), with leaves
  in clumps in the shader; the model's hedges and planted foliage get the same
  clumps (`addFoliage`); the project's lawns have mown stripes (`grass` in
  `surfaces.ts`, only inside the plot).
- **Ground**: manhole covers along the streets and drain grates at the kerbs
  (`ironwork` in `Streetscape.tsx`).
- **Neighbours** (`Neighbours.tsx`, `addWeathering`): panel joints at every bay
  and floor of their walls; the near five-storey blocks with near-rectangular
  outlines get ribbed metal roofs pitched along their length (`pitched`), and
  no rooftop plant.
- **Night**: uplighters wash the stone and wood of each tower's two-storey
  crown (`addSurfaceDetail`), and the lit shops and lobbies throw warm light on
  the paving round the ground floors and the podium front (`NightGlow.tsx`).
- **Sun study at low sun**: a warm band on the horizon, orange towards the sun
  and rose away from it, under a deeper blue; warmer sunlit clouds; and the
  horizon haze (the fog) warms as the sun goes down.
- **Performance**: no shadow map and no post effects by default; on phones and
  tablets at most 1.25 device pixels per CSS pixel. A frame of the complex view
  is about 133 draw calls and 1.34 M triangles (it was about 235 and
  2.85 M with the live shadow map and the generated far city).

## Sales tools (proof of concept)

A proof of concept to be built into the client's site, abbhome.az, as a React
component; the site owns login and applications, and a CRM will be built
separately, so nothing here manages leads. With a live data API (the POC
server in `../server`, later abbhome.az) the catalog shows live availability;
without one it works read-only from `apartments.json`.
- **Live statuses and prices**: `loadCatalog` reads `apartments.json` (plans,
  rooms, cells) and lays the API's statuses and prices over it
  (`LiveApartments` in `src/catalog/catalog.ts`); `refreshSales` fetches them
  again when the tab comes back into view and every minute. Changes are
  written into the same apartment objects and bump a counter the filters,
  counts, tooltips and 3D tints depend on.
- **Prices**: manat, "Price on request" when unset; in the tooltip, the
  results list (in thousands), the details panel, the compare table and the
  brochure. The filters have a price range (a limit leaves out apartments
  without a price).
- **Apply** (`src/ui/ApplyFlow.tsx`), from the details panel (not for sold
  apartments), in three steps: an ABB Home login, the choice between a cash
  purchase and a mortgage loan, and a confirmation. Embedded, the login is the
  site's (`user`, `onLoginRequired`) and the result goes to `onEnquire(apt,
  route, user)`. Standalone, a **mock** login stands in (a display name only,
  kept in sessionStorage for the tab; no password, nothing checked, labelled
  "Demo login") and the application is posted to `enquiryUrl`, where the POC
  server stores it (apartment, route, user, link). Either way
  `enquiry_started` and `enquiry_sent` (with `cash` or `mortgage`) are recorded.
- **Brochure** (`src/ui/Brochure.tsx`, `brochure.css`): "Download PDF" opens
  `?brochure=<id>` in a new tab (the same tab where pop-ups are blocked) and
  the print dialog, where "Save as PDF" makes the file: no PDF library. It
  holds a picture of the building as the visitor saw it (`takeSnapshot` in
  `src/viewer/Snapshot.tsx`, handed over in localStorage), the facts and
  price, today's sun hours, the plan, rooms and floor map, and at the foot
  "See this apartment in 3D and apply on ABB Home" with the apartment's link
  and a QR code of it (`src/ui/qr.ts`, drawn without a library, and checked by
  decoding it in the browser). `&noprint` skips the dialog.
- **Analytics** (`src/analytics.ts`): `session_started`, `apartment_opened`,
  `apartment_saved`, `inside_opened`, `brochure_opened`, `enquiry_started`,
  `enquiry_sent`, `filters_used`, sent with `sendBeacon` to `<apiUrl>events`,
  only when the API answered. Each carries a random ID for the visit
  (sessionStorage), never personal data.
- **POC back office** (`src/admin/AdminApp.tsx`, loaded only at `/admin`): log
  in with the server's password; **Apartments** (status, price and note in the
  row, or many at once), **Floor grid** (by status, click to select),
  **Enquiries** (the demo's applications: apartment, cash or mortgage, user;
  read only, CSV export) and **Analytics** (funnel from visit to application,
  cash or mortgage, most viewed and saved, per day). It exists so the demo can
  show live availability; on abbhome.az the site's own back office takes its place.

## Embedding on abbhome.az (React component)

The chosen route: the site renders the catalog as a React component. Copy
`src/` into the site (it needs `three`, `@react-three/fiber` and
`@react-three/drei`, see `package.json`), host the files of `../web`, and render
it in an element with a height:

```tsx
import { ApartmentCatalog, type CatalogUser, type PurchaseRoute } from "./catalog-viewer/ApartmentCatalog";
import "./catalog-viewer/styles.css";

<div style={{ height: "80vh" }}>
  <ApartmentCatalog
    dataUrl="https://abbhome.az/catalog/avant/green/"   // the project's package (tools/package_project.py), unchanged
    sharedUrl="https://abbhome.az/catalog/shared/kit-1/" // the shared kit, the same for every project
    apiUrl="https://abbhome.az/api/catalog/"          // GET apartments (live); POST events (optional); null = static
    lang={siteLanguage}                                // "az" | "en" | "ru"
    user={abbUser ? { id: abbUser.id, name: abbUser.name } : null}
    onLoginRequired={(apt) => openAbbLogin({ returnTo: apt.id })}
    onEnquire={(apt, route, user) => startApplication(apt.id, route, user.id)}   // route: "cash" | "mortgage"
    onApartmentChange={(apt) => setPageTitle(apt ? apt.number : "3D catalog")}
  />
</div>
```

| Prop | What it does |
|---|---|
| `dataUrl` | The project's package folder, with a trailing slash: the model, the data, baked light, backdrop, plan renders. |
| `sharedUrl` | The shared kit's folder (trees, cars, furniture, interior textures, sky, decoder), the same for every project. Default: `dataUrl`. |
| `modelUrl` | Only to host the model elsewhere (default `<dataUrl>building.glb`). |
| `apiUrl` | The live data API (below); `null` for read-only. |
| `lang` | Sets the language (otherwise the visitor's choice, then Azerbaijani). |
| `browserHistory` | Enables browser Back and Forward in the standalone demo. Leave this off in an embed so the host controls navigation. |
| `user` | The logged-in ABB Home user (`{ id, name }`), or `null`. Pass it (even as `null`) whenever the site manages login: the mock login is used only when it is left out. |
| `onLoginRequired(apt)` | Apply was pressed while logged out: open the site's login. When the visitor is in, update `user`; the Apply flow, still open, carries on to the cash or mortgage choice. |
| `onEnquire(apt, route, user)` | The application, once the visitor chose `"cash"` or `"mortgage"`. The dialog closes and the site takes it from there. |
| `enquiryUrl` | Without `onEnquire`: where the application is posted as JSON (`{ apartment, route, user, link, lang }`); default `<apiUrl>leads`. |
| `onApartmentChange(apt)` | An apartment was opened, or closed (`null`). |

The address keeps the catalog's state (`apt`, `tower`, `floor`, `inside`,
`finish`, `time`, `study`, `view`, `lang`; see the table above), so links from
the site's own listings can open any apartment. `/host-example` in the dev
server shows the component driven this way, with a stand-in site login and
the callbacks logged as they fire (`src/HostExample.tsx`).

**Alternatively, an iframe**, if a page can't host React: build with
`VITE_CATALOG_API` and `VITE_PARENT_ORIGIN=https://abbhome.az`, host `dist/`
with the files of `../web`, and use the same address parameters. Apply then
sends the host page `{ type: "catalog:enquire", apartment, link }` (the site
runs login and the cash or mortgage choice), opening an apartment sends
`catalog:open`, and the host can send `{ type: "catalog:show", id }`; messages
go to and are accepted from that origin only, and the data source is fixed at
build time, never taken from the address.

**The API abbhome.az serves** (`GET <apiUrl>apartments`, JSON, CORS-allowed for
the catalog's origin if it is on another domain):

```json
{ "apartments": [ { "id": "B-F07-2A", "status": "available", "price": 185000 } ] }
```

- `id`: the apartment IDs of `apartments.json` (tower, floor, type: `B-F07-2A`).
  They are permanent; the cells and plans behind them don't change.
- `status`: `available`, `reserved` or `sold`; `price`: manat as a number, or
  `null` for "price on request". Apartments missing from the answer keep the
  values in `apartments.json`; anything else in the answer is ignored.
- Optional: `POST <apiUrl>events` (`{ type, sid, apt?, detail? }`, the
  analytics above). `../server/index.mjs` is a working reference.

## Languages

First visits default to Azerbaijani, including on English and Russian devices.
A valid `?lang=` link takes priority over the saved choice. Changing the
language updates that link and remembers the choice in `catalog-lang`.
A host-provided language takes priority without changing that preference.

Every string the UI shows is in `src/i18n.ts`: one dictionary per language
(`en` sets the shape, `az` and `ru` must match it), with functions where a
number or name goes in. Components read it with `useT()`, which also works
inside the 3D canvas (labels, landmarks, the sun study's compass). Room names
come from `apartments.json` (`name` in Azerbaijani, `name_en`); Russian room
names are by room kind in the dictionary. The Azerbaijani ordinal suffixes
(7-ci, 9-cu) are worked out in `ordinal`, and short month names are spelled out
there because browsers lack them. Compass letters stay N/E/S/W in Azerbaijani
(Şimal and Şərq would share a letter). The translations need a native
speaker's read before launch.

The scene is lit by the sun at its true position over a physically based sky,
which the glass also reflects. Ground, streets, paving and the neighbours' window
grids use textures drawn in the browser (`src/viewer/textures.ts`), so nothing
extra is downloaded. Trees, parked cars and street lamps come from `site.json` and
are drawn as instances (`src/viewer/Dressing.tsx`). Phones and tablets get
simpler trees and fewer stars; the shadows are baked for all (see "Baked
daylight" above).

Realism details, all generated in the browser:
- **The building's surfaces** (`src/viewer/surfaces.ts`): stone cladding in
  panels with joints, wood grain, and worn metal, painted in the shaders from
  world position.
- **Behind the glass**: rooms that are dark by day, with curtains or blinds that
  vary bay by bay. At night some of the rooms light up, dimmer behind curtains.
- **Shadows**: baked (see "Baked daylight, no shadow map" above).
- **The surroundings** (`src/viewer/Surroundings.tsx`):
  - beyond the mapped streets, the far city rendered once in Blender
    (`blender/render_backdrop.py`, files in `web/backdrop/`): out to 1.45 km
    plain blocks (one draw, `city.json`) that the camera looks down on, on a
    ground painted from straight above with its parks, trees, streets and the
    blocks' shadows (`ground.webp`); past 1.6 km a 360° panorama of the city to
    the horizon (`skyline.webp`, rendered from 100 m over the complex) on the
    inside of an open cylinder. The camera is held over the complex, so it is
    always close to where the panorama was taken and the trick holds;
  - their windows light up at night (`skyline_night.webp` for the panorama);
  - people on the pavements and the plaza;
  - benches and bins by the street lamps.
- **Street lamps** have a soft halo at night.
- **Furniture in the floor view** (`src/viewer/Interiors.tsx`):
  - pieces stand on legs, upholstery and bedding have rounded edges, and wood and
    fabric show grain and weave;
  - by day the floors take the furniture's shadows;
  - the selected apartment's floors show oak planks, stone or ceramic tiles, or
    decking.

Street life, traffic and the neighbours, built from `site.json` (`roads` are the
street centre lines, `blocks` the neighbours' outlines):
- **People** (`src/viewer/People.tsx`): figures with hair, shoes, hands and
  sometimes a bag, in mixed clothes and skin tones.
  - They walk up and down the pavements, the plaza and the west side, swinging
    their arms and legs; a few groups stand talking.
  - With "reduce motion" set on the device, everyone stands still.
- **Cars** (`src/viewer/Vehicles.tsx`): saloons, hatchbacks, SUVs and minibuses
  built from side profiles, with wheel arches, glass, pillars, mirrors, number
  plates, rims and clear-coated paint.
  - Parked cars stay where `site.json` puts them.
  - About 20 more drive the streets around the building, turning at junctions.
    Narrow streets run one way down the middle, clear of the parked cars; wide
    ones have a lane each way.
  - A car that reaches a dead end waits there until it is out of view, then
    starts again elsewhere.
  - At night moving cars light up, with a pool of headlight on the road.
- **Streets** (`src/viewer/Streetscape.tsx`): dashed centre lines, zebra
  crossings at the junctions near the building, and bushes along the
  neighbouring blocks.
- **Wear** (`addGroundWear` in `surfaces.ts`): patchy dry grass on bare ground,
  repair patches on asphalt, and uneven lawns and paving.
- **Neighbours** (`src/viewer/Neighbours.tsx`):
  - stair housings, water tanks, air conditioners and dishes on the roofs;
  - air conditioners under some windows;
  - stacks of glazed balconies on the walls, some lit at night;
  - grime rising from the pavement and faint rain streaks on the walls
    (`addWeathering` in `surfaces.ts`).

Both skies are drawn in `src/viewer/Atmosphere.tsx`: by day a blue dome with
drifting clouds, by night a dark dome with stars, a rising moon in the south-east
that also lights the scene, clouds lit by the moon, and a warm glow of city light
on the horizon. At night, windows light up at random: on the building's glass
(`lightUpWindows` in `src/viewer/BuildingViewer.tsx`, shop fronts always lit) and
on the neighbours (the emissive window texture in `textures.ts`). The street lamps
glow and throw pools of light. `MOON` and the cloud uniforms in `Atmosphere.tsx`
set the moon's position and the cloud cover.

Interiors are worked out from each apartment's room plan in
`src/catalog/interior.ts`; the sheet only fixes the rooms. The rules:
- Windows go wherever a living room, bedroom or kitchen meets the outside.
- The front door goes where the hallway meets the core corridor. Each room opens
  off the hallway, or off a neighbouring room when no hallway touches it, and
  balconies open from the living room.
- Furniture is placed against real walls, clear of door swings. Tall pieces
  (wardrobes, the kitchen run, the fridge) keep off windows.

So the result is illustrative, and the plan says so. The 2D symbols are in
`src/ui/PlanDrawing.tsx` and the 3D blocks in `src/viewer/Interiors.tsx`, both
built from the same layout. `ROOM_FILL` in `src/catalog/catalog.ts` sets the floor
finish colours.

The camera fits each view into the part of the screen the panels leave free
(`coveredBy` and `frame` in `src/viewer/BuildingViewer.tsx`); `APARTMENT_RADIUS`
there sets how much of the building shows around a selected apartment.

### Download sizes

- **The 3D engine is its own chunk.** three.js, react-three-fiber, drei and
  `src/viewer/*` load only when the scene is shown (`BuildingViewer` behind
  `React.lazy` in `ApartmentCatalog.tsx`). The interface takes what it needs
  from the three-free `src/viewer/shared.tsx` (types, camera names, small
  helpers, `takeSnapshot`) and `src/viewer/shapes.ts` (plan geometry); the old
  modules re-export them. A device without 3D (`GPU === "none"`, or `?q=none`
  to try it) never downloads the chunk or any model.
- **Started early:** on a device that will show 3D, the catalog starts the
  scene's code and `building.glb` (`prefetchModel` in `src/ui/Loader.tsx`) as it
  starts on the apartment data. Until the towers are drawn, the masterplan
  render stands in under the loading note. Trees and cars come after.
- **Draco everywhere:** every GLB is Draco-compressed and goes through
  `useGLTF` in `src/viewer/gltf.ts`, with the decoder served from `web/draco/`
  (three's own, copied from `three/examples/jsm/libs/draco/gltf/`; no CDN) and
  fetched alongside the model.
- **WebP textures:** `building.glb`'s ambient-occlusion map and the furniture
  kit's textures are WebP inside the GLB (EXT_texture_webp); the sky
  (`web/env/sky.webp`) and the interior surfaces (`web/interior/*.webp`) are
  WebP files. Each interior map is fetched and uploaded once, however many tile
  sizes use it. The ground scans stay JPEG (WebP was not smaller for them).
- Tools: `blender/compress_glb.py` (Draco re-save of a GLB),
  `blender/glb_webp_textures.py` (textures inside a GLB to WebP, nothing else
  touched), `blender/to_webp.py` (pictures to WebP).

## Sun study

**Sun** in the module menu opens the sun study for the site (its map pin, on
Baku time, UTC+4). The search panel folds away while it is open.
- **Clock**: the time in large figures, the date written out, and where the sun
  is now.
- **Timeline**: the time slider is coloured by daylight (night, dawn, day, dusk)
  for the chosen date, with sunrise, the sun's highest point and sunset marked
  under it. Play runs the day from just before sunrise to just after sunset, at
  half an hour, one hour or two hours a second (chips). The scene's sun moves with
  it, so the shadows follow, and night falls once the sun is 3° below the horizon.
- **Date**: a date field, or the chips Today, 21 Jun and 21 Dec.
- **In the scene**:
  - the day's path of the sun as an arc over the complex, with the hours marked;
  - the sun on it now, with a ray down to the middle of the complex;
  - a compass ring on the ground, with dashed rays to where the sun rises and sets;
  - a warm tint on each side of each tower, as strong as the sun falls on it.
    The checkbox in the panel turns the tint off.
- **Sunrise, sunset and the sides** (open on a desktop, folded on a phone, with
  the hours of daylight beside it):
  - sunrise, the highest point and sunset as three tiles, each with its time,
    direction and bearing;
  - the four directions the towers face. For each one it says which side of
    which tower it is (C is turned round, so its front faces the other way from
    A and B's), with a bar for its hours of sun that day, bright with a ☀ while
    the sun is on it now;
  - a switch for the warm tint on the towers.
- **On a phone** the panel is a sheet along the bottom edge.
- **The details panel** gives each apartment's hours of direct sun on that date,
  through its own outside walls.

Hours count the sun in front of a wall; shade from other buildings shows in the
shadows but isn't counted. The sun's position (`src/sun/solar.ts`) is a short
astronomical formula, good to a minute or two on sunrise and sunset; it sets the time
zone in `UTC_OFFSET_MIN`. The panel is `src/ui/SunStudyPanel.tsx` and the scene
parts are in `src/viewer/SunPath.tsx`. The panel moves the sun through `SUN_STUDY`
in `src/sun/study.ts`, which the scene reads every frame without re-rendering.
