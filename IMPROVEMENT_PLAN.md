# Improvement plan: interaction, usability, realism

Review of the apartment catalog viewer (`viewer/`, data in `web/`, model built by
`blender/`). Work is ordered by value to a buyer. Each phase ends with a check in
the browser (desktop and phone, day and night) and `npm run build`.

## Where it stands

- Three towers (A, B, C), 351 apartments, picked through invisible cell boxes on
  the facades; a translucent box shows hover and selection.
- Navigation is by the strip on the right (All, A/B/C, floors) and the roof
  badges. Floor view cuts one tower open and shows furnished plans.
- Details panel: facts, 2D plan, floor map, rooms, sun hours.
- Day, night and sun study; landmarks and street names.

## Phase 1 — Interaction and navigation

The main gap: a visitor has no guided path from the complex to an apartment, and
several steps depend on small buttons at the screen edge.

1. **Drill-down with a breadcrumb.** Complex → Tower → Floor → Apartment as one
   clear path. A breadcrumb top-centre (`Complex › Tower B › Floor 7 › B-703`)
   where every part is clickable, plus a visible Back button. Escape keeps
   stepping back.
2. **Pick towers by clicking them.** In the complex view, hovering a tower
   highlights the whole tower with its name and available count; clicking focuses
   it. Apartment picking starts only once a tower is focused (today a click in the
   complex view selects a single apartment straight away, which is too fine at
   that distance).
3. **Floor band on hover.** In tower view, hovering shows the whole floor as a
   band with "Floor 7 · 6 available", and the apartment under the pointer inside
   it. Click selects the apartment; double-click, or a "Open floor" button on the
   tooltip, cuts the tower open at that floor.
4. **Clearer hover and selection.** Replace the translucent blue box with an
   outline glow on the apartment's facade and a light fill; keep status colours
   for the availability overlay and add a legend (Available / Reserved / Sold).
5. **Loading screen.** The 3 MB model takes several seconds: show a progress bar
   with the project name instead of an empty blue screen (drei `useProgress`).
6. **Touch.** On phones there is no hover: first tap previews (tooltip + highlight),
   second tap opens. One-finger orbit, two-finger pan/zoom, with a one-time hint.
7. **Camera help.** Buttons for Reset view, Front, Back, Top and Courtyard; a
   small compass that rotates with the camera and resets north on click; limit
   panning to the site; slow auto-rotate on the complex view until the first
   interaction (off under reduced motion).
8. **Apartment navigation.** In the details panel: previous/next apartment on the
   floor, "Same layout on other floors" with availability per floor, and a
   favourites list (heart) kept in `localStorage` with a compare table (area,
   rooms, floor, sun hours, price).
9. **Results list.** The filter panel gets a scrollable list of matching
   apartments (number, rooms, area, floor, status); hovering a row highlights it
   in 3D and clicking flies to it.
10. **Shareable state.** Put the sun study (date, time) and the camera preset in
    the address bar, alongside `apt`, `tower`, `floor`, `time`.
11. **Languages.** Azerbaijani, English, Russian: move every UI string into one
    dictionary with a language switch (room names already carry `name` and
    `name_en`).
12. **Keyboard and accessibility.** Arrow keys step floors and apartments, focus
    moves into the details panel when it opens, visible focus rings, labels on all
    icon buttons.

## Phase 2 — Inside the apartment

Today the "inside" is the floor cut seen from above. Buyers want to stand in it.

1. **Apartment 3D view.** A "View inside" button in the details panel opens the
   selected apartment alone: the other apartments fade out, its walls rise to
   full height (ceiling removed), the camera orbits it like a dollhouse, and room
   labels sit on the floor.
2. **Walk-through.** From the dollhouse, clicking a room moves the camera to eye
   height (1.6 m) in that room; drag to look around, click another room or a
   doorway marker to move. A mini plan in the corner shows where you stand.
3. **The view from the window.** At eye height the real surroundings show through
   the windows, at the right floor height: the main selling point of high floors.
   Add a "View from the balcony" button that puts the camera on the balcony
   looking out, with a compass and landmark labels.
4. **Interior quality** (needed once the camera is close): full-height walls with
   skirting and door frames, window frames and glass, doors, ceiling lights that
   glow at night, curtains, kitchen wall units, wall art, textured floors with
   the existing patterns, soft contact shadows under furniture.
5. **Finish options.** A light / dark finish switch that swaps floor and furniture
   palettes, to show the idea of a finishing package.

## Phase 3 — Realism

1. **One tower, three instances.** B and C are copies of A's geometry. Export
   tower A once and place it three times in the viewer (C turned). The file drops
   back to about 1.8 MB and the baked shading returns to ~8 texels/m (it fell to
   3.6 when the atlas was shared by three towers). Per-tower cut-away then needs
   per-instance clipping instead of cloned materials.
2. **Rooftops as in the client's aerial view.** Parapet upstands, the stair/lift
   housing box, and the two clusters of air-conditioning units per roof; the
   podium's flat roof with its edge.
3. **Screen-space shading.** Ambient occlusion (N8AO or SAO), SMAA antialiasing
   and softer shadow edges; keep the sky outside tone mapping so it stays blue.
   Measure the frame rate; switch off on phones.
4. **Depth behind the glass.** Interior mapping in the glass shader (a fake room
   box per window with parallax) instead of the flat painted room; warm ceiling
   lights at night.
5. **Vegetation.** The trees are low-poly blobs. Use layered crowns with leaf
   cards or denser faceted crowns with colour variation, add shrubs in the
   planters and a grass texture with mown stripes on the lawns.
6. **Ground detail from the photo.** Rounded corners on the internal street and
   kerbs, direction arrows and bay numbers, the curved paths and the round
   planting beds of the courtyard, paving patterns, drains and manholes.
7. **Neighbouring blocks.** The photo shows five-storey panel blocks with ribbed
   pitched roofs and balcony rows: add panel joints, balcony strips and the roof
   shape to the mapped neighbours near the site.
8. **Lighting at night.** Lit lobby and shop fronts casting light on the paving,
   courtyard lamps with pools, facade wash lights at the tower crowns.
9. **Sun study polish.** Warm sky colours near sunrise and sunset, and long soft
   shadows at low sun.
10. **Performance budget.** Target 60 fps on a laptop and 30 fps on a mid phone:
    profile draw calls, merge static dressing, lazy-load the interior code, and
    compress textures.

## Not code: needed from the client

- A site plan, to place towers B and C and the roads exactly (now read off a photo).
- Real apartment numbering, prices and statuses (placeholders now).
- Interior finish references, if the inside view should match the real fit-out.
