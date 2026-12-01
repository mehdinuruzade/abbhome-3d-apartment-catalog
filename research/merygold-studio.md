# Marygold Studio: how they sell apartments interactively

Researched 23 Nov 2026, read-only, public pages only. No forms were filled in.
I declined non-essential cookies on their site.

**Name check:** `merygold-studio.com` does not resolve. The studio is **Marygold
Studio**, at https://marygold-studio.com (London and Dubai). Its Behance,
Clutch and LinkedIn profiles list that domain.

## Summary

- **What they are:** an architect-led CGI and marketing agency. Their main
  products are renders, animation, branding and brochures. They added an
  "interactive sales platform", which they call a **real estate digital twin**.
- **What the platform is (observed in a live demo):** a white-labelled third-party
  SaaS product, **Flatshow** (`flat.show` / `flatshow.property`, files on
  `showfiles.net`). It is embedded in a **Webflow** site that Marygold builds per
  project. The tours and sun study are iframes from a sister service,
  `spin.show`. Marygold supplies the visuals and the wrapper site; the selector
  engine and admin panel are Flatshow's.
- **How the "3D" works:** it is not real-time 3D. The building "rotator" is a
  sequence of about 150–190 **pre-rendered 4000 × 2250 JPEG frames** along a
  camera path, with clickable unit areas drawn over the frames. Day and night is
  a second set of frames. Tours are 360° panoramas. Plans are pre-rendered 3D
  top-down images.
- **Strengths:** photoreal looks; a very simple flow (hover a unit on the
  building → card → unit page → "Request a call" / PDF); a chessboard
  availability grid; and a three-week delivery promise.
- **For us:** our real-time engine already covers more ground (any camera angle,
  true view from every window, sun study by date). What we should copy is their
  **sales packaging**: the chessboard grid, the unit card on hover, the unit page
  with PDF and call request, a lifestyle start screen, a gallery, film and map
  shell, and the module menu.

## 1. Offering and examples

| Product | What it is | Evidence |
|---|---|---|
| 3D renderings, animation, reels | Their core business: still images, CGI films, social clips | Services menu, all case studies |
| 3D walkthrough / virtual tours | 360° tours of apartments and amenities, "switch finishes" claimed | [service page](https://marygold-studio.com/service/3d-walkthrough-services); live demo's "Live Tours" |
| 3D floor plans | Furnished top-down 3D plans per unit type | [service page](https://marygold-studio.com/service/real-estate-floor-plan-service); seen in demo |
| **Real Estate Digital Twin / Interactive Sales Platform** | One-link web platform with modules: 360° rotator with unit picking, sun study, virtual tours, render gallery, brand film, neighbourhood map, inventory admin with CRM link | [service page](https://marygold-studio.com/service/real-estate-digital-twin-services) |
| Brochures, branding | Print/PDF sales brochures, project identity | Services menu |

**Projects tagged "Real Estate Digital Twin"** on
[their case studies](https://marygold-studio.com/case-studies): House of Well,
Kusto Aura (AYS Developers and Kusto Home, Dubai Production City, 10 storeys),
Regatta Residences, Wentone (all Dubai), Ramada Nusa Dua and Radisson Maldives
(hotels, Bali and Maldives). The case-study pages show only a gallery, the
client and service tags. They have **no live links** to the platforms.

**Live demo found:** https://house-of-well.webflow.io. I found its address in a
phone mock-up on their service page. It is a Dubai seafront building with 8
floors plus parking and 73 units.

**Baku connection:** they made renders and animation for **Bilgah Sunset
Villas** (PMD Group, Bilgah, Baku) ([case study](https://marygold-studio.com/case-study/bilgah-sunset)).
That job had no interactive platform. So they already sell to Azerbaijani
developers and are a plausible competitor for the abbhome.az project.

## 2. The buyer flow (observed in the House of Well demo)

1. **Start screen:** a full-screen lifestyle video (a yacht at sunset) with the
   logo and one "Start experience" button. A second visit shows an interior
   render instead.
2. **Left icon rail:** six modules are always visible: 360° View, Sun Study,
   3D Walkthrough, Images, Film, Neighbourhood map. A "Get in touch" button
   sits top right.
3. **360° View ("Master plan")**
   - Shows a photoreal aerial view of the building in its context.
   - ← → buttons step the camera round the building; a moon button switches to
     night.
   - A switch bottom right turns on unit overlays: available units are tinted
     green on the facade.
   - Hovering a unit opens a card with the plan thumbnail, type (1 BR), unit
     no. (#401), status, floor, area, a heart and a **More** button.
     Screenshot: `merygold/1-spinner-hover-unit-card.jpg`.
4. **Filters** (a "Show filters" tab)
   - Drop-downs: total area, type, floor, unit number, status.
   - Below them is a card grid ("showed 10 out of 73", Load more). Each card
     has a 3D plan image, type, number, status, floor and area, plus heart and
     eye icons. Screenshot: `merygold/2-filters-and-results.jpg`.
5. **Floors:** a floor selector (P2, 1–8) beside the floor plan with unit
   outlines, a compass and a key plan of the building.
   Screenshot: `merygold/4-floors-view.jpg`.
6. **Dashboard:** a "chessboard" grid of every unit by floor, coloured
   available or not available. It has a simple/listing toggle and zoom.
   Screenshot: `merygold/5-dashboard-chessboard.jpg`.
7. **Unit page**
   - Breadcrumb "Return to search / Unit page".
   - Furnished 3D plan with a gallery (‹ ›) and full-screen button, and a
     Layout / Exterior switch.
   - Side thumbnails: compass, position on the floor, and the building's
     orientation.
   - Title "2 Bedroom type 3P, Unit 407, Floor 4", with ft² and m².
   - A big **REQUEST A CALL** button, the status, features (private pool) and
     an area breakdown (total, living, balcony).
   - Top right: **Download PDF**, **Copy** (link) and **Save** (favourite).
   - Screenshot: `merygold/3-unit-page.jpg`.
8. **Neighbourhood map:** a Mapbox satellite map with a project pin and
   category checkboxes (Marina, Beaches, Hotels, Shopping, Restaurant).
   Screenshot: `merygold/6-neighbourhood-map.jpg`.
9. **Live tours:** a slider of three tours (gym, co-working, 3-bed apartment).
   Each opens a `spin.show` iframe.
10. **Sun study:** also a `spin.show` iframe.

**What did not work or was not seen:**
- The sun-study and all three tour iframes now return **404** from `spin.show`,
  and `/seasons` is a 404. The demo has partly expired.
- **No prices** are shown anywhere in this demo.
- Only English was seen. The Flatshow config call takes a `lang` parameter, so
  other languages are likely supported (inferred).
- No "view from the window" for each unit was seen. The unit page's Exterior
  tab showed nothing different.
- Mobile was not tested. Their marketing shows the same UI on a phone, with a
  bottom tab bar: Filters, 360 Master plan, Floors, Dashboard, Favorites.

## 3. Technology and delivery

| Aspect | What I saw | Observed / inferred |
|---|---|---|
| Wrapper site | Webflow site per project (`<name>.webflow.io`, `generator: Webflow`), GSAP animations, jQuery, Cloudflare Turnstile on forms | observed |
| Selector engine | iframe `/flatshow` loads `flatshow.property` (React bundle), `three.min.js`, `panorama.min.js`; data from `pro-api.flat.show/api/complexes/…`, `placement_types`, `complex_spinner_v2_views`, `complex_panorama_v2_views` | observed |
| "3D" building | **Pre-rendered image sequence**: `showfiles.net/…/spinner/original/058.jpg` and `…/mobile/071.jpg`, 4000 × 2250 px, about 0.9–1.8 MB each; about 185 frame requests in the first 10 s. Units are hotspot overlays on the frames, not geometry. | observed |
| Rendering engine | Offline renders (they say "the first preview takes up to 24 hours" for the "rotation spline"). No Unreal or Unity pixel streaming, and no real-time WebGL building. three.js is used only for 360 panoramas. | observed + inferred |
| Page weight | Webflow shell about 1.3 s to DOMContentLoaded. The spinner then pulls **very roughly 100–200 MB of JPEGs**. This is an estimate: cross-origin sizes are hidden, so it is frame count × sampled frame size. | estimated |
| Tours, sun study | Separate hosted viewer `spin.show/view/<id>` in an iframe (360 panoramas, inferred) | observed (iframes; content 404) |
| Map | Mapbox GL with satellite imagery | observed |
| Embedding | Delivered as "one link": a stand-alone Webflow site. The FAQ says it can be embedded in a website, landing page or CRM flow. Flatshow's own module is an iframe that could sit on the developer's site. | observed + their claim |
| Inventory / CRM | Their claim: an admin panel marks units available, reserved or sold, and changes show at once everywhere. Enquiries go to the CRM "with unit and browsing context". The demo reads status from Flatshow's API. | claim; API observed |
| Lead capture | "Get in touch", "Request a call" on each unit, PDF download per unit, favourites. WhatsApp is on Marygold's own site, not in the demo. | observed |
| Analytics | Their claim: 30–40 s average time on a normal site versus 90 s and more on a twin. No analytics script seen in the demo shell (not checked in depth). | claim |

**Process and timing (their service page):**
- Inputs: brand book, floor plans, a Google Maps link and a 3D model if one
  exists.
- Steps: aerial camera path (first preview within 24 h), then lighting and
  materials, then furnished 3D plans, then unit mapping and tours, then
  delivery.
- The rotator and core modules take **3 weeks**; the whole project takes
  **2–3 weeks**. Renders and the film run on their own schedule.
- A dedicated manager handles updates after launch.
- **No public prices.** The site says "send plans for an estimate".

## 4. Comparison with our catalog

| Area | Marygold / Flatshow (House of Well) | Our catalog (`viewer/`) | Verdict |
|---|---|---|---|
| Exterior look | Photoreal offline renders, day and night | Stylised real-time (low-poly trees, simple people and cars) | **they lead** |
| Camera freedom | Fixed path, about 150 frames, ← → steps | Free orbit, presets, compass, eye-height walk | **we lead** |
| Building → floor → unit | Hover or click on the facade, Floors tab, unit page | Complex → tower → floor → apartment with breadcrumb | level |
| Several towers | One building per spinner | Three towers, "All" view | we lead |
| Filters and results | Area, type, floor, number, status; card grid with plan thumbnails | Rooms, floor, area, status, price; text results list with hover-to-highlight | level; their cards are more visual |
| Availability overview | **Chessboard dashboard** (floor × unit grid) | Floor strip counts and tinting in 3D | **they lead** (grid missing for us) |
| Statuses and prices | Status from API; no prices shown | Live statuses and prices from our API | we lead |
| Plans | Pre-rendered 3D furnished plan images, key plan, compass | Generated furnished plans, dollhouse, plan sheet | level (theirs prettier, ours interactive) |
| Interiors | 360 panoramas for a few types and amenities (expired in demo) | Real-time walk-through of every unit | we lead on coverage, they lead on looks |
| View from the window | Not seen | Real surroundings from every window and balcony | **we lead** |
| Sun study | Module via spin.show (404 when tested); marketed as hour by hour, season by season | Date and time, play, sun hours per unit | we lead (and ours works) |
| Neighbourhood | Mapbox satellite map with category filters | Landmarks and streets in 3D with distances | different; a 2D category map is a cheap add |
| Gallery, film | Dedicated modules | None | **they lead** |
| Lead capture | Request a call per unit, Get in touch, PDF | Enquiry form, print-to-PDF brochure | level |
| Favourites, compare | Favourites (heart) | Favourites and compare table | we lead |
| Languages | English seen; `lang` parameter exists | AZ / EN / RU | we lead (for Baku) |
| Load | Light shell, very heavy JPEG sequence | 1.8 MB model plus code | we are lighter |
| Delivery | Webflow site per project plus SaaS iframe, 3 weeks | React component embeddable in the developer's site, own API | ours is more integrable |
| Back office / CRM | Flatshow admin; CRM sync claimed | POC admin and API; CRM planned later | they lead |

## 5. Ideas worth adopting (ranked)

| # | Idea | Why | Effort |
|---|---|---|---|
| 1 | **Chessboard availability grid**: a floor × unit table per tower, coloured by status, click → apartment | The view sales staff and brokers use most; we have the data already | S (1–2 days) |
| 2 | **Unit card on hover/tap in 3D** with plan thumbnail, type, no., status, floor, area, heart, "More" | Faster than our tooltip-then-panel; matches what buyers expect | S (1 day) |
| 3 | **Visual results cards** (plan thumbnail per card, "showing N of M", load more) instead of text rows | Easier to scan by layout; we can render thumbnails from our plan drawer | S–M (2–3 days) |
| 4 | **"Request a call" as the main button** on the apartment panel and in the PDF, with the apartment ID attached (later to the CRM) | Their primary CTA; cheap, high intent | S (½ day) |
| 5 | **Module rail / menu**: 3D, Sun, Inside, Gallery, Film, Map as top-level entries | Makes our hidden features (sun study, walk-through) findable; a "one link" sales platform | M (3–4 days) |
| 6 | **Lifestyle start screen**: a photoreal render or short film with one "Start" button, while the model loads behind it | Covers our load time and our stylised look at first sight | S (1 day plus a render) |
| 7 | **Photoreal "hero frames"**: a small pre-rendered set (e.g. 24–36 frames, day and night) from Blender, shown when the camera is idle at a preset, with 3D for interaction | Takes their visual advantage without losing freedom; far lighter than 150 × 4K frames | M–L (1–2 weeks incl. render time) |
| 8 | **Gallery and film module** (renders by category: exterior, interior, amenities, views, neighbourhood) | Cheap to add; sales teams ask for it | S (1–2 days) |
| 9 | **2D neighbourhood map with category filters** (schools, shops, transport, parks) as a complement to the 3D landmarks | Faster to read on phones; we have the landmark data | M (2–3 days; Mapbox or Leaflet with OSM tiles) |
| 10 | **Key plan and compass on the apartment panel** (position on floor and building orientation) | They show it on every unit page; we have a floor map, so only the compass is missing | S (½ day) |

**What not to copy:**
- The 100+ MB pre-rendered spinner.
- Depending on third-party iframes that expire: their tours and sun study now
  return 404.
- Hiding prices.
