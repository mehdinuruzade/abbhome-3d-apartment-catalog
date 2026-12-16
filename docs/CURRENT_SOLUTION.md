# The current viewer on abbhome.az and how the new one fits it

Explored 16 Dec 2026 on the test site, read-only:
https://test.abbhome.az/partnyor-tikinti-sirketleri/avant-group/Green-by-Avant
(the page's HTML, its scripts, and two public GET endpoints; nothing was submitted).

That project, **Green by Avant, Ruhulla Axundov küçəsi 16**, is the same
complex this repository models.

## 1. What runs today

| Piece | What it is |
|---|---|
| Website | Next.js (pages router, Turbopack build), Chakra UI, i18n in az / ru / en |
| Page content | A headless CMS (Strapi-style `documentId`s): title, address, cover, gallery, video, "apartment plans" block, map pin, FAQ. Delivered server-side in the page's `__NEXT_DATA__` |
| Link to the viewer | `project.partnerPortalInfo.projectId` (here `3`). Separate from the CMS id (`231`) and `project.projectId` (`"110"`) |
| Viewer data | Service `abb-home-spin-viewer-bff` behind `https://api-test.abbhome.az/api/v1` (also `api-dev`, and `api.abbhome.az` in production) |
| Images | WebP on CloudFront `d1au0vdt2yxfgw.cloudfront.net` |
| Plans | `planUrl` points at Profitbase (`pb20871.profitbase.ru`), so the unit inventory appears to come from Profitbase |
| Login / applications | Keycloak-based IAM (`abb-estate-iam-ms`), cabinet at `kabinet(-test).abbhome.az` |

The viewer is a **pre-rendered image viewer with polygons**, not real-time 3D:
two levels, each a set of "views" (a still image, polygons over it, and a list
of frames played as a fly-by when turning to that view).

## 2. The viewer's API (public, GET, no auth)

Base: `{api}/abb-home-spin-viewer-bff`

### 2.1 Project top view
`GET /projects/{partnerPortalProjectId}/top-view/published-spin-viewer`

```json
{
  "views": [{
    "sideName": 1,
    "imageUrl": "https://…/projects/3/top-view/<uuid>.webp",
    "images": ["https://…/projects/3/top-view/<uuid>.webp"],
    "polygons": [{
      "id": 219,
      "buildingId": 13,
      "buildingName": "Block A",
      "imageId": 2,
      "coordinates": [{"x": 587.95, "y": 206.50}, …]
    }]
  }]
}
```

- One view, one image (1179 × 834 px), two building polygons: Block A (13) and
  Block B (14). **The third tower has no polygon** in the published data.
- A click on a building polygon loads level 2 with its `buildingId`.

### 2.2 Building spin viewer
`GET /buildings/{buildingId}/published-spin-viewer`

```json
{
  "buildingId": 13,
  "buildingName": "Block A",
  "views": [{
    "sideName": 1,
    "imageUrl": "https://…/publications/13/v8/<uuid>/1.webp",
    "images": ["…/1.webp", "…/2.webp", "… 25 frames"],
    "polygons": [{
      "id": 55,
      "coordinates": [{"x": 1233.57, "y": 1426.72}, …],
      "property": {
        "propertyId": 2532,
        "propertyNumber": "6",
        "propertyType": "residential",
        "status": "AVAILABLE",
        "area": 67.11,
        "roomCount": 1,
        "price": 155024,
        "planUrl": "https://pb20871.profitbase.ru/…/….jpeg",
        "floorNumber": "1"
      }
    }]
  }]
}
```

What the published data for building 13 holds:

| View (`sideName`) | Frames | Polygons |
|---|---|---|
| 1 | 25 (`1.webp`–`25.webp`) | 66 |
| 2 | 6 | 38 |
| 3 | 19 | 3 |
| 4 | 26 | 26 |
| 5 | 25 | 0 |

- Images are 1920 × 2082 px. **Polygon coordinates are pixels of the view's
  `imageUrl`** (x right, y down); the site reads the image's natural size and
  scales.
- A polygon is **one apartment on the facade** (mostly 4 points), carrying its
  property inline. 133 polygons cover 105 distinct properties (an apartment on a
  corner appears in two views).
- `status`: `AVAILABLE` 121, `SOLD` 12 seen; the site also has a colour for
  `RESERVED`. A polygon without a property is drawn as sold.
- `floorNumber` is a string; `price` is a number in manat; `planUrl` is a small
  JPEG thumbnail (240 px) and was missing on 2 of 133.
- `/publications/{buildingId}/v8/…` shows publications are **versioned**.

### 2.3 Applications (seen in the scripts, not called)
- `POST /applications`
- `POST /property-applications/otp/send`, `/otp/verify`, `/otp/resend`

The code that builds these requests is loaded only when the form opens, so the
request bodies are **not documented here**; they need the backend's spec.

### 2.4 How the site consumes it
```
view → { id: sideName, image: {src: imageUrl, w, h},
         units: polygons.map(p => ({ id: "floor-"+p.id, status, price,
                                     points: p.coordinates, properties: [p.property],
                                     buildingId: p.buildingId })),
         flybyTo: images.map(src => ({src})), frameRate: 30 }
```
Statuses shown: available (blue), reserved (#F79009), sold (#F04438).

## 3. What that means for the new viewer

The existing model is already "image + polygons + inline property", which is
exactly what the new pre-rendered levels need. The new viewer can be a
**new publication of the same kind with more levels**, rather than a new system.

| New level | Today | Fits the existing shape? |
|---|---|---|
| Location (clay map, landmarks) | none (a map pin from the CMS) | new view type: image + **points** with labels |
| Masterplan (towers) | project top view | yes, as is: image + building polygons |
| Building facade (floors) | building views, polygon = apartment | yes; add **floor** polygons, or keep apartments on the facade |
| Floor plan (apartments on a floor) | none | new: image per floor + polygon per apartment |
| Unit plan (rooms) | `planUrl` thumbnail | new: one render per apartment type, optional room polygons |

### 3.1 Smallest set of API changes to ask for
1. **A `level` (or `kind`) on each view**: `location | masterplan | facade | floor | unit`,
   so one viewer can tell them apart. Today the level is implied by the endpoint.
2. **A polygon may target a building, a floor, or a property.** Today it targets
   a building (top view) or a property (building view). Add an optional
   `floorNumber` target, and a floor-plan endpoint:
   `GET /buildings/{id}/floors/{n}/published-spin-viewer` → one view whose
   polygons carry `property` exactly as today.
3. **Image size in the response** (`width`, `height`), so the viewer need not
   load the image to learn it and polygons can be placed before it arrives.
4. **A stable key per polygon from the model**, e.g. `modelKey: "A-F07-2C"`.
   Our Blender export names every apartment this way; with the key stored, a new
   render of the same project re-attaches all properties automatically instead
   of being re-linked by hand in the admin.
5. **Unit plan image per property or per type**: `planImageUrl` at full size
   (our renders) alongside today's thumbnail.
6. Optional: `points` (landmarks) on a view: `{x, y, label, kind}`.

### 3.2 What our pipeline delivers per project (the hand-over package)
```
<project>/
  location.webp        location.json     # plot outline, landmark points
  masterplan.webp      masterplan.json   # polygon per tower (+ per floor)
  facade-<tower>-<side>.webp  + .json    # optional, for the existing spin views
  floor-<tower>.webp   floor-<tower>.json  # polygon per apartment, keyed A-F07-2C
  unit-<type>.webp     unit-<type>.json    # polygon per room
```
Every JSON gives `image`, `width`, `height` and polygons as `[x, y]` pixel
pairs of that image: the same convention as today's `coordinates`, so an
importer only has to reshape `[x, y]` into `{x, y}`.

The admin's work then becomes: upload the package, confirm the automatic match
of `modelKey` to `propertyId` (by tower, floor and number), publish.

## 4. Open questions for the backend team
1. Is the inventory source Profitbase, and which field is the apartment's
   number within its floor (to match `A-F07-2C` to `propertyId`)?
2. Request bodies of `POST /applications` and the OTP calls.
3. Can a publication hold more than the two existing levels, or is a new
   endpoint per level preferred?
4. Why the third tower is missing from project 3's top view (not yet on sale,
   or not yet drawn)?
5. Image limits: maximum size and count per publication on CloudFront.
6. Are `RESERVED` and other statuses in use, and are there non-residential
   `propertyType` values (shops, parking)?

## 5. A note on the current renders
The two images the site already shows for this project (the facade frame and
the aerial top view) are studio-quality photoreal renders. They set the quality
bar the new levels have to meet, and they are a better reference for this
building's real materials and surroundings than anything generated so far.

## 6. Second look, 16 Dec 2026 evening (the two requests the site makes)

Both calls need no login; the browser sends only ordinary headers (`Accept`,
`Origin: https://test.abbhome.az`, `Referer`). No token, no cookies.

| Call | Result |
|---|---|
| `GET /projects/3/top-view/published-spin-viewer` | 200. One view, one image, two polygons: `buildingId` 13 "Block A", 14 "Block B" |
| `GET /buildings/13/published-spin-viewer` | 200. 5 views, 133 polygons, 105 properties |
| `GET /buildings/14/published-spin-viewer` | 200. 4 views (25, 24, 27, 37 frames), but only 3 polygons, all on view 1: three 1-room apartments on floor 2 |
| `GET /buildings/15/published-spin-viewer` | 404 `DOWNSTREAM-SERVICE-ERROR-001`: there is no third building |

Things that changed between the morning and the evening of the same day:
- The top view's polygon ids went from 219/220 to 240/241 and its image has a
  new file name; building 14's images are under `/publications/14/v15/`.
  **Polygon ids and image URLs are not stable: they change with each
  publication.** Only `buildingId` and `propertyId` are safe to keep.
- Block A's status counts moved (121 available / 12 sold among polygons in the
  morning; 96 available / 9 sold among 105 distinct properties in the evening),
  so the data is live.

### The real inventory against our model (Block A)
| | Live data | Our model |
|---|---|---|
| Residential floors | 2–14, plus one apartment on floor 1 | 2–14 |
| Apartments per floor | **8** | **9** |
| Numbering | one running number per building: 6, 8, 10 … 124 (`propertyNumber`) | `A-701` style, invented |
| A typical floor (7) | 3-room 108.53 · 1-room 53.94 · 2-room 90.91 · 2-room 95 · 2-room 90.91 · 3-room 108.81 · 1-room 65.06 · 1-room 65.41 | the same eight, **plus a second 1-room of 53.06** |
| Areas | 53.94, 65.06, 65.41, 90.91, 95, 108.53, 108.81 (top floor differs: 53.75, 65.1, 65.42, 105.1, 105.84) | 53.06, 65.06, 65.41, 90.91, 95, 108.67, 108.68 |
| Price | 129,456–270,514 ₼, about 2,090–2,920 ₼/m², rising with the floor | none |

So the model has one apartment too many on each floor (one of the two 53 m²
one-room units is not for sale as a separate apartment, or does not exist),
slightly different areas for the 1-room and 3-room types, and a different top
floor. Seven of the eight match by rooms and area and can be linked
automatically; the numbering must come from the API.

### What this means for connecting the 3D catalog
1. **Linking key.** Each 3D apartment needs the API's `propertyId`. The match
   can be computed once per building: same floor, same room count, nearest
   area, then by position round the floor for the two identical 90.91 m² units
   (the API does not say which is which: this pair needs a rule or a manual
   pick in the admin).
2. **What the 3D catalog needs from the API** is less than what it returns
   today: per building, a flat list of `{propertyId, propertyNumber, floorNumber,
   roomCount, area, price, status, planUrl}`. The polygons, images and frames
   are for the picture viewer only. A lighter endpoint, e.g.
   `GET /buildings/{id}/properties`, would be ideal; until then the catalog can
   read the existing response and ignore the polygons.
3. **Building identity.** The catalog's towers A, B, C must map to `buildingId`
   13, 14 and a third id that does not exist yet.
4. **Statuses** arrive as `AVAILABLE` / `SOLD` (and presumably `RESERVED`);
   the catalog uses the same three in lower case.
