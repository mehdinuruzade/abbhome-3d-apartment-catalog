# Green by Avant demo review

See the [project guide](PROJECT_GUIDE.md) for the lessons to carry into the next vendor model and the complete rebuild sequence.

The current glass controls are shown in the [desktop catalog](demo/glass-desktop.jpg), [phone search](demo/glass-search.jpg) and [apartment mini plan](demo/glass-minimap.jpg). The earlier screenshots below document the model and walkthrough.

[Desktop overview](demo/complex.jpg) · [Tower A façade](demo/facade.jpg) · [Phone overview](demo/mobile.jpg) · [Phone floor plan](demo/mobile-floor.jpg) · [Apartment details](demo/apartment.jpg)

These screenshots show a local demo with sample inventory. Prices and availability may change.

## Walkthrough

1. Open the [catalog](http://localhost:5173/) after running `node run-demo.mjs`. Select tower A, then floor 14. The desktop rail shows status dots. On a phone, tap Floor beside the tower buttons. The picker includes the available count or the current filter count for each floor.
2. Select a unit and compare it with the same layout on another floor. Open View inside, then return to the floor. Use a phone to check the touch controls and the size of the selected unit.
3. Return to the complex. Filter by room count, open a result, save two alternatives and compare. Explain that the search count includes sold units unless filtered by status. The initial tower counts show available units.
4. Test the [plan fallback](http://localhost:5173/?q=none&apt=B-F07-2A&inside=dollhouse). The apartment should open with a furnished floor plan and a Back to tower action.

## Visual priorities

The [Green by Avant listing](https://bina.az/yasayis-kompleksleri/green-by-avant) shows the design from the street, courtyard and above. The model uses warm white stone, darker balcony finishes and cool glazing based on these architectural renders. The material colours are visual estimates. The twelve distinct reference images and source links stay in the local project inputs under `projects/avant/green/inputs/bina-az/`.

The web model changes five material colours and preserves the mesh, UVs and baked lighting. The viewer adds panel seams, grain, blinds and angle-dependent reflections in `viewer/src/viewer/surfaces.ts`. Include the viewer changes with `building.glb` for the full effect. The pre-rendered fallback retains the earlier exterior finishes.

For the next Blender pass, start with the large flat podium roof and repeated paving visible between the towers. Check the vendor elevations before adding detail. Bake subtle parapet contact shadows and material variation into existing maps. Compare the same camera positions in daylight and at night. Keep apartment IDs and selectable cells stable across exports.

## Checks before reuse

- Green maps only A and B to ABB test buildings. C can show demo inventory. Confirm each vendor's building IDs and require verified modelId links before treating a selection as a real property. Matching by area can swap two equal units on the same floor.
- The camera dimensions and site lighting are tuned for Green. Check the widest and tallest tower against the available screen area for each project. The levels cache now checks the project URL. The asset base is still global, so mount one catalog at a time.
- Check the phone experience on physical devices. Chrome touch emulation at 320 × 568, 360 × 680, 390 × 844 and 844 × 390 covered the tower picker, floor cutaway, sheet gestures, filters, availability, balcony and fallback. The interface was checked in Azerbaijani, English and Russian. Compare cold downloads, orbit frame times and first interior load on the same physical device with the same quality setting before accepting a new model.
- See [handover](HANDOVER.md) for packaging and [render style](RENDER_STYLE.md) for the visual reference.


## Balcony demonstration

[Open a 12th-floor balcony](http://localhost:5173/?apt=B-F12-2B&inside=balcony) · [Desktop](demo/balcony.jpg) · [Phone at night](demo/balcony-mobile.jpg) · [Tower C](demo/balcony-c.jpg)

Select another floor to compare the same layout in the same tower. The camera keeps its heading and zoom. Leave opens the chosen apartment. The floor list includes all matching layouts, including sold units. The apartment panel shows availability.

[Avant](https://avant.az/en/avant-green/) confirms the street address. The pin at 40.414131, 49.960717, the 7 m offset and the 331.29° bearing come from the project files. This is a simulation. A site survey and floor-specific photos would be needed to validate sightlines. The 72 nearby blocks use the original site export. The next 623 buildings use simplified oriented footprints out to 1,450 m. Of those, 558 have mapped heights or floor counts. Floor counts use the project's 3 m per storey assumption. The other 65 heights are estimates. Trees, façades, lighting and the outer skyline are illustrative. Gaps in mapping can appear as open land.

### Gülüstan Park in Bakıxanov

[Open the park-facing balcony](http://localhost:5173/?apt=A-F12-2A&inside=balcony) · [Preview](demo/park-balcony.jpg)

Open Location and select Gülüstan Park to frame the project and the whole woodland. The [Baku municipal greenery map, page 7](https://baku-ih.gov.az/storage/files/1/Sabun__u_rayonu_ya____ll__qlar_barede.pdf#page=7) identifies the park on Ramiz Qəmbərov Street. The location list also shows Dağüstü Park, the name on the [OpenStreetMap parcel](https://www.openstreetmap.org/way/154661609). The 240 m distance runs in a straight line from the complex centre to a grove inside the park. The entrance and walking route are unverified.

The [Oxu.az photo report](https://oxu.az/cemiyyet/bakida-villalardan-zibil-atilan-park-temizlendi-foto) and [woodland path photo](https://images.oxu.az/2026/11/19/JkVzB6jwdXADu6IFM2Tg931LKe8ZpfOmmQKExLCF:640.jpg) informed the pine canopy and clearings. Tree positions, heights and path widths are illustrative. The demo reuses its existing leaf texture. The photographs stay on the publisher's site.

Run `python3 blender/landmarks.py` to regenerate the boundary and tracks from OpenStreetMap ways 154661609 and 353909119 in `data/osm/area.json` and 1098912653 in [park-service.json](../data/osm/park-service.json). These inputs share the district data license below. Rebuild the location preview with `blender/render_levels.py` and `blender/package_levels.py` after a boundary or pin change.

### Rebuilding the district

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL 1.0. The derived district database is in [data/osm/district.json](../data/osm/district.json) under the same license. It is an offline input. The 1,373 road ways and their approximate widths feed the ground bake.

To refresh, export each query from Overpass as JSON. Run the commands from the repository root. For a different vendor, change the pin and alignment in the project generation scripts and rebuild the near site first.

```
[out:json][timeout:60];way["building"](around:1500,40.414131,49.960717);out geom;
```

```
[out:json][timeout:60];way["highway"~"^(primary|secondary|tertiary|unclassified|residential|living_street|service|trunk|motorway)$"](around:1650,40.414131,49.960717);out geom;
```

```sh
python3 blender/district.py buildings.json streets.json
/Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python-exit-code 1 --python blender/render_backdrop.py -- ground-only
```

Deploy the updated viewer with the package. Version 2 of city.json adds an optional seventh value to each block, the rotation in degrees about the centre. The viewer still accepts six-value blocks. The combined size of city.json and ground.webp fell from 447,798 to 423,355 bytes. Building and rooftop boxes in this layer fell from 49,644 to 21,348 triangles across two instanced draws. These are asset and geometry measurements. They do not measure total frame time.

## Furnished apartment walkthrough

Select [B-406 on floor 4](http://localhost:5173/?tower=B&floor=4&apt=B-F04-1D). Check that the room names stay visible when the detailed furniture appears, including on a phone. On desktop, enter the dollhouse and press W to start in the hall. Walk forward through the door into the living room and press S to return. Check that the room selector and mini plan follow without a camera jump. Use A and D to sidestep, the left and right arrows to turn, and the up and down arrows to walk forward and back. Drag to look around. Escape returns to the dollhouse.

[Floor preview](demo/interior-preview.jpg) · [Living room](demo/interior-living.jpg) · [Kitchen](demo/interior-kitchen.jpg) · [Dark bedroom](demo/interior-bedroom.jpg)

Open [A-99 on floor 12](http://localhost:5173/?tower=A&floor=12&apt=A-F12-2A). The overview uses simplified furniture. After the camera moves in, the selected unit reuses the detailed geometry from the dollhouse. Data Saver skips background preparation until a visitor asks to enter. The room list below the plan also opens each room directly. Switch finishes, step onto the balcony, then use Back twice to check that the selected apartment retains its finish.

The furniture, finishes, door positions, window openings and views are illustrative. In [1A](http://localhost:5173/?apt=B-F12-1A&inside=dollhouse), [1B](http://localhost:5173/?apt=B-F12-1B&inside=dollhouse), [1C](http://localhost:5173/?apt=C-F12-1C&inside=dollhouse) and [1D](http://localhost:5173/?apt=B-F12-1D&inside=dollhouse), the kitchen shares the living room and the original kitchen becomes a private bedroom. These are proposed layouts. The listed one-room category and apartment and balcony totals stay unchanged. The room sizes divide the remaining area in proportion to the demo plan. In 1C the bedroom opens off the living area. The other three have separate hall access.

For [B-406](http://localhost:5173/?apt=B-F04-1D&inside=0), start in the hall and follow the living room marker. Check the [hall on mobile](demo/b406-hall.jpg), [combined kitchen and lounge](demo/b406-living.jpg) and [furnished plan](../renders/plans/unit-1D.png). The low console keeps the path between the entry and bedroom clear.

The original rooms remain in `data/typical_floor_plan.json`. The exporter uses `demo_rooms` where present, including mirrored types. Ask the vendor to confirm partitions, plumbing, ventilation and areas before presenting a conversion as an available build option. To refresh plans after a layout change, run these commands from the project root with Blender on the path.

```sh
blender --background blender/building.blend --python blender/export_web.py -- apartments-only
node blender/plans/export_interiors.mjs
blender --background --factory-startup --python blender/plans/render_plans.py
blender --background --factory-startup --python blender/package_levels.py
```

The navigation follows two useful patterns. [Matterport Showcase](https://support.matterport.com/s/article/Share-Property-Layout-with-Showcase-Viewers?language=en_US) connects the floor plan and dollhouse with labelled room dimensions. [DI MATE](https://di-mate.com/) keeps apartment specifications, the floor plan and window views together. Here a buyer can use the room area to identify similar bedrooms and compare the outlook on different floors.

### Regression checks

With the local Vite demo open, run the following in the browser console. It checks the static export, including units outside the filtered sales inventory. It checks shared access, walking through interior doors in both directions, front door boundaries, door swings, fixture placement, proposed room totals, camera clearance and nearby storage obstructing the initial view.

```js
await import("/src/checkInteriors.ts").then(m => m.checkInteriors())
```

The Green export passed for 351 apartments, including 156 conversions and 2,145 room and balcony positions. Test different tower orientations, short landscape view, reduced motion, a fast sequence of floor changes, both finish packages and the no-WebGL fallback after changing the model.

### Local performance check

Medians from three runs per build in Chrome, 390 × 844 touch emulation, device scale 1, low quality, cache disabled, local Vite production preview. Start on tower A, choose floor 12, select A-99, tap View inside about 380 ms later, then choose the hallway. Entry times end two animation frames after the destination controls appear. They exclude the remaining camera movement.

| Measurement | Prior build 19ac9e0 | Updated |
| --- | ---: | ---: |
| Navigation to first frame after loading overlay closes | 966 ms | 967 ms |
| View inside to dollhouse controls | 1,821 ms | 483 ms |
| Dollhouse to hallway controls | 181 ms | 148 ms |
| Resource transfer through first room | 8.39 MB | 7.89 MB |

The selected floor preview trades extra draw calls for detail. In the development WebGL counters for that view, draw calls rose from 123 to 174 while triangles fell from 1.11 million to 0.89 million. The full dollhouse dropped from 1.15 million to 0.78 million triangles. The renderer stopped drawing after the camera settled. The local test still recorded main-thread tasks over 100 ms during transitions. Test on physical phones over the target network before promising a frame rate or a load time.
