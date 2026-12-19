# Building the next apartment catalog

Use this guide when starting a vendor model, changing a shared layout or preparing a demo. Green by Avant is the worked example. Its numbers, room conversions, site and camera settings belong to that project.

**Start with one representative floor and one difficult apartment.** Follow a buyer from the street to the floor, through the front hall and out to the balcony. Compare the same apartment in the saved plan, live floor, dollhouse and walkthrough. Then run the catalog checks below for every floor, including sold and unlisted units.

## 1. Establish the source of truth

- Collect the [vendor inputs](HANDOVER.md#1-what-the-modeller-needs-to-start) for **every distinct floor**, including podiums, setbacks and special units. Save source files under `projects/<developer>/<project>/inputs/`. Record the drawing revision, source links, confirmed facts and assumptions in a project note.
- Confirm the pin, north bearing, tower offsets, floor heights, residential range and public entrance locations before modelling. Work in metres with east, north and height as X, Y and Z. Check a known corner against the site plan after export.
- Keep the vendor's apartment number, the stable model ID and the sales property ID separate. Green's **B-406** has model ID **B-F04-1D**. Preserve apartment and cell IDs across exports. Equal floor, area and room count can describe two different homes. Have the mapping confirmed before using it for sales.
- Map each distinct layout to its own plan asset. Green reuses nine layouts on floors 2–14 of A, B and C. Tower C is turned 180°. The current Blender plan exporter uses tower A, floor 5 by default. Adapt the exporter and plan lookup for vendors with different floors or towers before reusing an image.

### Surroundings and balcony views

Keep OpenStreetMap for the interactive Location map. Choose the data for the 3D surroundings separately. Record these checks in the project review before replacing the existing scene.

1. **Verify coverage at the site.** Check the project pin, north bearing, tower positions and nearby landmarks against the vendor's survey. For Baku, request a sample of the [2GIS Buildings dataset](https://docs.2gis.com/en/pro/data/built-in/buildings) from [Urbi](https://www.urbi.ae/pro). Ask for GeoJSON building footprints, heights in metres where available, floor counts, construction status, coordinate system and survey date. Compare key obstructions against OSM and current site photos. Country coverage alone cannot confirm the accuracy of a specific block.
2. **Check rights before importing.** Confirm permission to process the data offline, publish derived 3D geometry and renders in a commercial viewer, and hand assets to the engineers. Record attribution and redistribution limits. Keep restricted source files out of the public repository and web bundle. Check [Google photorealistic 3D coverage](https://developers.google.com/maps/documentation/javascript/3d/coverage) at the exact pin and review the [provider terms](https://cloud.google.com/maps-platform/terms). Do not trace Google imagery or copy map tiles, Street View images or meshes into Blender.
3. **Check actual views.** Request authorized balcony or drone photos at low, middle and high floors for each distinct outlook. Record tower, position, height above ground, heading, field of view and date. Match the camera to the photos and check rooflines, park visibility and obstructions, including rotated towers. Distinguish measured heights from estimates based on storeys. Keep simulated views labelled in every language.
4. **Protect loading and frame time.** Retain the OSM-based scene wherever better data is unavailable or unverified. For approved data, align and simplify nearby buildings offline, remove duplicates and bake distant detail into the skyline. Avoid a second live map dependency. Compare cold loads, transferred bytes and balcony frame times on the same phone before and after the change using the [buyer experience checks](#5-review-the-buyer-experience).

**Green by Avant reference, 19 December 2026.** Use a 1.5 km sample radius around `40.414131, 49.960717` in Bakıxanov. Google’s coverage map showed no photorealistic 3D surface coverage there. A 2GIS sample and publication rights remain unconfirmed. Green retains its [OSM-based surroundings](DEMO_REVIEW.md#balcony-demonstration). Recheck coverage, radius and permissions for each new site.

## 2. What we changed and how to spot a regression

| Problem seen in Green | Adjustment to carry forward | How to check |
| --- | --- | --- |
| Generic façade materials hid the vendor's design | Compare elevations from several sides. Green uses warm stone, darker balcony finishes, cool glazing and subtle panel joints. Preserve UVs and baked lighting when changing finishes. | Compare street, courtyard and high views by day and night. Inspect the fallback separately because viewer shaders do not change saved renders. |
| Balcony views lacked local context | Align near buildings, roads, heights and park boundaries with the site. Use simple distant geometry, repeated tree instances and baked ground detail. | Compare low and high balconies in the same stack without changing heading or zoom. Check sightlines in a rotated tower. Mark estimated heights and views as illustrative. |
| Different parks shared a name | Cross-check nearby streets, parcel outline and photo context. Green uses Gülüstan Park in Bakıxanov, also mapped as Dağüstü Park, with tree cover and paths. School No. 94 and Kindergarten No. 192 provide nearby reference points. | Open Location and check pins against the [Green map and photo references](DEMO_REVIEW.md#gülüstan-park-in-bakıxanov). Identify straight-line distances and keep unverified walking times out of the demo. |
| Floor selection cut the building abruptly | Synchronize the clipping plane, camera and furnished floor in `BuildingViewer.tsx`. Respect reduced motion. | Jump several floors, reverse mid-transition, then select a unit. Look for a roof flash, empty frame, wrong floor or final camera snap. |
| The same home looked different between views | Derive the floor, preview, walkthrough and Blender inputs from `interiorOf`. Load lighter furniture for the overview and reuse the detailed apartment for the selected preview and walkthrough. | Compare the entrance, bed, kitchen, bathroom and balcony in all views. Change finish, leave and return. Rebuild saved plans after layout changes. |
| Room names vanished when detailed furniture arrived | Keep selected labels independent of preview loading. Use room anchors, stagger collisions and keep names on narrow screens. Show areas when space permits. | Check long translations, small rooms and adjoining bathrooms before and after loading, including the 2D fallback. |
| A front door opened onto darkness | Identify the door adjoining the building core. Keep its wooden leaf closed and place the plaque on the hall-facing side. Use `doorLeafTip` for 3D, walking, SVG and Blender. Retain the swing for clearance and the architectural arc. | Turn around from inside the hall. Check **Giriş**, **Entrance** and **Вход**. Walk up to the door and back away. No dark opening, floating plaque or invisible open leaf should remain. |
| Door placement changed in rotated copies | Fit the layout in local coordinates, then transform it back. Treat sub-millimetre distance differences as ties. This fixed bedroom doors in 26 Tower C units of types 1A and 1D. | Run the plan comparison below. Check both hinge side and latch position after rotation. |
| Room changes interrupted walking | Track the current room from the camera position. Update the mini plan, room selector and URL together. A physical crossing keeps the camera pose. An explicit room choice can use a preset. | Hold W through a door and S to return. Check sideways movement, corners, focus loss and Escape. A wall, railing or closed door must stop movement. |

## Buyer navigation checks

- Open a clean session with an English browser locale and verify Azerbaijani on the loading screen, page title and controls. Test an explicit language link, switch languages and refresh.
- On a phone, try an unknown number, a single match such as B-406 and a broad search. Open a home beyond the first 24 results. Back should restore the list at the same position. Save two homes and check that prices, status and removal controls fit on screen.
- From a floor, open availability and change to plan view. Check that the correct floor remains selected. Filter to another tower and check its room and availability counts. The matching cell must be visible and tappable.
- Visit a room, open the map and return. Verify that the room stays selected. Test Back, Forward, Exit and Escape, including while a plan or application is open. Keep the background controls inactive while a dialog is visible. Use a mock endpoint to test submission.
- The standalone demo owns browser history. Keep the host in control when embedding the viewer. Share the apartment URL without temporary panels or buyer details.

## 3. Validate room use and circulation

1. **Keep the original plan.** Green retains the source rooms in `data/typical_floor_plan.json`. Its optional `demo_rooms` converts the one-room layouts 1A–1D into a living room with kitchenette and a separate bedroom in the former kitchen. This is a proposed arrangement. Preserve the vendor's listing category, total and balcony area. Confirm partitions, plumbing, ventilation and usable areas before presenting any conversion as approved.
2. **Trace a route from the hall.** Check access to shared rooms and a bathroom without passing through a private bedroom. An en suite needs a separate shared bathroom. Check an unobstructed approach to the balcony. Model actual exceptions from the vendor drawings and update the corresponding checks.
3. **Test with furniture present.** Check the full door sweep, open leaf, handles, tall storage and seating. In B-406, a low console and a hall camera aimed through the studio doorway keep the route clear. On the 1B balcony, the table, chairs and pots need their own footprints so the gap remains walkable.
4. **Stand in every room.** Avoid camera starts in a swing, against a cabinet or behind an open door. Compare the first view with the mini plan. Preserve interior and balcony door access while the main entrance stays shut.

### Reusable instruction for the next project

> Furnish every apartment for everyday use. Preserve the vendor's measured plan. Reserve the entrance, full door swings, clear routes and operating space before placing furniture. Walk from the front door to each room, window, bed, storage unit, appliance, bathroom fixture and balcony. Demonstrate that doors can open and chairs can pull out. Move optional furniture first when space is tight. Reject blocked layouts, document unknowns, regenerate every affected plan and run the complete catalog checks before release.

### How to apply the rule

- Mark solid walls, jambs, glazing, sills, window openings, curtains, radiators, vents, plumbing and electrical points from the drawings. Measure from finished wall faces. Keep tall cabinets on solid wall runs. Check sightlines and daylight from the entrance and seating.
- Place beds, wardrobes, cooking facilities, seating and bathroom fixtures before desks, extra dining sets, side tables and plants. Include the physical depth of chair backs, planters and railings. Allow for an open drawer, fridge door, wardrobe door and a person using each piece. Check these motions manually when the model only contains a closed object.
- Trace the route with the furniture in place. Check each window handle, usable shower opening, space to sit and stand, both sides of each double bed and balcony access with the door open. Verify that someone entering can step aside, close the door and reach storage. Check every distinct and mirrored plan at eye level.
- For Green, the 1B wardrobe moved to the entry wall to open the foot of the bed and the route to the desk. In 2B the showers open down the aisle. In 2A and 2C the extra desks obstructed bedside access and were removed. Use these examples when choosing between optional furniture and clear floor space.

### Green demo clearance checks

The offline check in `viewer/src/checkFurnishing.ts` traces a 2 cm grid from 50 cm inside the entrance using the walkthrough obstacles. It checks a 62 cm diameter along routes to ordinary destinations and 56 cm for bathroom destinations because Green has 70 cm bathroom openings with projecting jambs. Aim for wider clear paths wherever the plan allows.

| Area | Green design targets |
| --- | --- |
| Doors and windows | Reserve the full door sweep and 70 cm on the opposite side. Keep tall pieces and headboards at least 16 cm from glazing. Check for a reachable spot within 95 cm of a window or glazing in each living room, kitchen and bedroom. |
| Bedroom and hall | Reserve 66 cm along bed sides beyond the nightstands during placement, 60 cm at the foot and wardrobe front, and 70 cm at hall storage. Verify chair pull-out space. |
| Kitchen and living room | Keep 90 cm at counters, 85 cm at the fridge and 35 cm between the sofa and coffee table. Check a reachable side of the dining set. |
| Bathroom | Keep 50 cm at basin and washer fronts, at least 40 cm in front of the WC, and a reachable approach to the 58 cm shower opening. |

These are demo design assumptions. The checks sample standing positions and routes and cannot certify accessibility or building code compliance. Obtain the new vendor's door schedules, furniture dimensions, accessibility requirements and turning spaces. Update the generator and tests together for that brief. Record assumptions and flag any missing information before handover.

## 4. Rebuild and verify

Run commands from the repository root. Install viewer dependencies with `npm ci --prefix viewer`. Use Node 24 as in the demo build and the project's Blender installation. The examples assume `blender` is on PATH.

**After a room layout change**, export apartment data from the matching building model. For a change limited to door or furniture placement, start at the Node export. Changes to tower geometry, cells, site or lighting also require the corresponding [model exports and bakes](HANDOVER.md).

```sh
blender --background blender/building.blend --python-exit-code 1 --python blender/export_web.py -- apartments-only
node blender/plans/export_interiors.mjs
npm run check:layouts
blender --background --factory-startup --python-exit-code 1 --python blender/plans/render_plans.py
blender --background --factory-startup --python-exit-code 1 --python blender/package_levels.py
npm run build --prefix viewer
```

The read-only `npm run check:layouts` compares the Blender input with the current generator. It tests required furnishings, overlaps, clearances and routes in every apartment, then compares door positions and furniture types, sizes, positions and orientations against the shared plan with 1 mm of rounding tolerance. A failure can mean the type needs a separate plan. Inspect the source drawing before changing a tolerance. The demo build stops on failure. The check cannot detect an old image by itself. Inspect `renders/plans/check.html` and the final WebPs under `web/levels/` after rendering.

**For a full catalog check**, start `node run-demo.mjs`, open the [local demo](http://localhost:5173/) and run these in the browser console. The second check builds each apartment and takes longer. Both run on demand in development.

```js
const checks = await import("/src/checkInteriors.ts")
await checks.checkInteriors()
await checks.checkEntranceMeshes()
```

| Green reference on 19 December 2026 | Result |
| --- | --- |
| Model coverage | 3 towers × 13 residential floors × 9 layouts = 351 apartments |
| Furnished plan comparison | 7,800 items including rugs, with one closed entrance per apartment |
| Layout and walking checks | 351 apartments, 156 proposed conversions and 2,145 room or balcony camera positions |
| Entrance geometry | 3,159 hits from nine probes per door, across all 351 entrances |

The mesh test probes three heights and three horizontal positions from the hall. It supplements the collision checks. The tests assume one core entrance per home and Green's door dimensions. Review those assumptions for a vendor with multiple entries or a different construction. Recalculate expected counts from that project's inventory.

## 5. Review the buyer experience

- [ ] **Floating controls** — Keep the blur on the outer panel. Use the tints and edge highlights in `viewer/src/glass.css` for the buttons inside it. Check text over sky, foliage and dark rooms. Verify keyboard focus, active states, reduced motion and opaque surfaces with reduced transparency. Compare the [desktop](demo/glass-desktop.jpg) and [phone search](demo/glass-search.jpg) examples.
- [ ] **Search** — Try a number with and without punctuation, a layout, an incompatible filter and a missing number. Green accepts `B-406`, `b406` and `1D`. Enter opens a single match. Clearing the search keeps other filters, while clearing all filters restores the full list.
- [ ] **Mini plan** — Compare [the walking view](demo/glass-minimap.jpg) with the furnished plan. Check the direction marker, door openings and current room area. Narrow rooms can use symbols. Verify their accessible names and select rooms by touch, click and keyboard.
- [ ] **Desktop** — Select [B-406](http://localhost:5173/?tower=B&floor=4&apt=B-F04-1D). Enter the dollhouse and press W to start in the hall. Use WASD to walk, left and right arrows to turn, up and down arrows to move, drag to look and Escape to return. Typing, opening a dialog or switching tabs should interrupt movement.
- [ ] **Mobile** — Test the tower and floor pickers, filters, result counts, swipeable details, plan enlargement, saved units, comparison, balcony and Back. Keep the selected unit clear of the sheet and controls. Test short landscape and portrait sizes from 320 × 568 through 390 × 844, plus 844 × 390. Check real phones as well as emulation.
- [ ] **Language and fallback** — Switch Azerbaijani, English and Russian while looking at the door. Inspect [a turned unit](http://localhost:5173/?apt=C-F04-1D&inside=0) and [the saved floor](http://localhost:5173/?q=none&floor=4&apt=B-F04-1D). Check that tapping the floor still opens the correct home.
- [ ] **Performance** — Compare at least three cold runs on the same device, network and quality setting. Record median first visible scene, first dollhouse, first room, transferred bytes and frame times during orbit and floor changes. Check that rendering stops at rest. Keep expensive preparation limited to the selected apartment and respect Data Saver. Use [Green measurements](DEMO_REVIEW.md#local-performance-check) as historical context.

## 6. Hand over the right files

The owner deploys the [demo](https://demo3d.mehdinuruzade.com/) manually. Engineers handle ABB Home integration. Record the viewer commit alongside the project assets and shared kit. The model file alone cannot supply the walkthrough, translated door plaques or selection logic.

Follow [HANDOVER.md](HANDOVER.md) for packaging. Confirm that `web/` belongs to the intended project beforehand. The packaging script replaces its output directory, so preserve any reviewed mappings first. Check the manifest, kit version, file sizes and links. Green's ABB test configuration maps A and B only. Treat Tower C as demo inventory until its building ID and links are verified.

For each project, record the drawing revision, exceptions, test counts, devices, timings, unverified details and delivered commit in its review note. Keep [Green's review](DEMO_REVIEW.md) as an example.
