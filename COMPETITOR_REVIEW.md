# Competitor review: 3D sales platforms for new-build projects

Date: 23 Nov 2026. Sources are listed at the end. Almost all public information
on these products is the vendors' own marketing, so treat feature claims as
unverified until seen in a demo.

## Who the competitors are

The closest category is the "3D sales platform" for off-plan projects, not
general virtual-tour tools (Matterport scans finished rooms, so it can't sell a
building that isn't built).

| Product | Where | How it's delivered | What it's known for |
|---|---|---|---|
| LiveSite (Neezo Studios) | US, Canada | real-time 3D on gallery touch screens, browser, iPad | finish configuration, daylight by time of day, AR scale model |
| DisplaySweet | Australia, SE Asia, Europe | Unreal-engine model plus a presenter app | live inventory tools, interactive brochures after the visit |
| SmartPixel | Latin America | offline showroom app plus web | digital twin of the project, finishes, daylight |
| R2U | Brazil | browser, WebAR, Apple Vision Pro | unit selection with prices and filters, admin panel, 360 tours shared by WhatsApp |
| 3D Estate | Poland | browser, mobile-first | apartment search, 360 tours, 3D plans, dollhouse views, CRM sync |
| Prompto, Your Next Home, EyeSiteView, Aareas | Europe, UK, US | browser, kiosk | availability and lead management, finish choice, buyer portals |

The benchmark to beat is LiveSite or DisplaySweet for looks, and R2U or 3D Estate
for a browser product like ours.

## How we compare

| Area | Best competitors | Our viewer | Verdict |
|---|---|---|---|
| Picking tower → floor → unit | yes | yes, with breadcrumb, floor band, results list | level |
| Filters, favourites, compare | filters common; compare on some | all three | level or ahead |
| Furnished plans, dollhouse | yes (3D Estate) | yes, generated for all 351 units | level |
| Walking inside | 360 panoramas rendered offline (photoreal), or Unreal walkthrough | real-time walkthrough, simple shapes | behind on looks, ahead on freedom |
| View from each window | rare; usually a few drone photos | real surroundings from every unit and floor | ahead |
| Sun study | "daylight by time of day" | date, time, play, path, sun hours per unit | ahead |
| Real map, landmarks, streets | location page or map | built into the 3D scene | ahead |
| Visual realism of the exterior | photoreal renders or Unreal | stylised: low-poly trees, simple people and cars | behind |
| Finish configurator | 2–3 palettes up to full design centre | light / dark switch | behind |
| Prices, live availability, admin panel | standard | placeholders, no back office yet | **missing** |
| Lead capture, booking, CRM | standard | an Enquire hook only | **missing** |
| PDF brochure per unit, WhatsApp share | common | copy link only | missing |
| Amenities and common areas | yes (lobby, gym, parking tours) | courtyard only | missing |
| Analytics (what buyers look at) | some | none | missing |
| Sales-gallery touch screen / presenter mode | standard for the leaders | none | missing |
| VR / AR | R2U; AR scale models elsewhere | none | optional |
| Languages | often bilingual | AZ / EN / RU | level |
| Load speed | R2U claims under 2 s for its product viewer | 1.8 MB model, several seconds, not measured | unknown, needs testing |

## What to do, in order

1. **Make it a sales tool** (biggest gap, and what every competitor has):
   back office for prices and statuses, live availability, an enquiry form
   with "book a viewing" and WhatsApp, a PDF brochure per apartment, and
   simple analytics of which apartments get opened and saved.
2. **Close the realism gap where buyers look closest:**
   - pre-rendered 360 panoramas (from Blender, at high quality) for each of
     the 9 apartment types and the lobby, shown inside the existing walk-through
     as "photo quality" spots;
   - photoreal hero renders of the exterior for the loading screen and gallery;
   - better trees, cars and people, or fewer of them, so nothing looks toy-like.
3. **Speed:** measure first load on a mid-range phone on 4G; target a usable
   view within 3 seconds by showing a poster image at once, loading the towers
   first and the surroundings after, and compressing textures.
4. **Easier first use:** a 20-second guided intro (three tips), bigger tap
   targets on phones, and a "Find my apartment" start screen (rooms, budget,
   floor) that leads straight to results.
5. **Finish packages:** two or three named interior styles with real materials
   and prices, instead of the light / dark switch.
6. **Amenities and neighbourhood:** clickable hotspots on the lobby, parking,
   playground, shops, and walking times to the school, kindergarten and mall.
7. **Sales-office mode:** a full-screen touch layout for a TV or tablet, with
   an agent-led presentation link the buyer can follow remotely.

## What we should keep as our edge

Real surroundings from the map, the true view from every window, the sun study
with hours per apartment, and a fully real-time walk-through. None of the
compared products advertises all four.

## Sources

- https://r2u.io/en/blog/3d-sales-platform-comparison-livesite-smartpixel-displaysweet-r2u/ (by R2U, a vendor)
- https://www.yournexthome.app/resources/virtual-tour-software-for-real-estate-developers (by Your Next Home, a vendor)
- https://intwopixel.com/blog/3d-property-walkthrough-vs-matterport-real-estate-developers
- https://render-vision.com/apartment-selector
- https://vagon.io/blog/pixel-streaming-vs-webgl-vs-webgpu-the-best-solution-for-unreal-engine-web-deployment
