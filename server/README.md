# Catalog data API (proof of concept)

A deliberately thin server for the demo: live statuses and prices (what
abbhome.az will serve later, see `viewer/README.md` "Embedding"), the demo
Apply flow's applications (stored and listed read only; on abbhome.az the site
takes them, and a CRM will be built separately), anonymous analytics, and the
small back office at `/admin` to change statuses and prices during the demo.

The API itself is `api.mjs` (Node's built-in modules only). It runs in two places,
each with its own storage:

- **This computer:** `index.mjs`, data in JSON files under `data/`. Nothing to install.
- **Netlify:** `netlify/functions/api.mjs`, data in Netlify Blobs (see "On Netlify").

## On Netlify

The repository deploys to Netlify as it is: `netlify.toml` builds the catalog
(`viewer/dist`) and serves the API as a Netlify Function at `/api/*` on the same
site, keeping its data in Netlify Blobs (the store named `catalog`).

1. In Netlify: **Add new site → Import an existing project → GitHub**, and pick
   this repository. The build settings come from `netlify.toml`; leave them as
   they are.
2. Before the first deploy (or after it, then redeploy), open **Site configuration
   → Environment variables** and add `ADMIN_PASSWORD`: the back-office password.
   Use a new one, not the local one. Optionally add `SESSION_SECRET` (any long
   random text) to sign back-office logins; by default they are signed with a key
   derived from the password, so changing the password logs everyone out.
3. Deploy. The catalog is at the site's address, the back office at `/admin`.

What is kept where:

| Key in the `catalog` store | What |
|---|---|
| `sales` | statuses, prices and notes per apartment (filled from `web/apartments.json` on the first request) |
| `leads/<time>-<random>` | one application each |
| `events/<time>-<random>` | one anonymous analytics event each |

The data survives new deploys. It can be seen (and deleted) in the Netlify UI
under **Blobs**. Each application and event is its own key, so visitors writing
at the same moment never overwrite each other; the analytics page reads every
event, which is fine for a demo's thousands but would need daily totals for a
real site's traffic.

Notes for the demo site:
- It is public to anyone with the link, including the 3D model and the
  apartment data. Netlify can add a site password (a paid feature) if needed.
- The rate limits are per function instance, so they only slow a script down.
- The map tiles come from OpenStreetMap's servers, fine for a demo (see
  `viewer/README.md` for production).
- The local demo's data (`server/data/`) is not copied up: the online back office
  starts from the statuses and prices in `web/apartments.json`.

## Running the demo locally

From the project root, one step:

```bash
node run-demo.mjs
```

It starts this server (http://localhost:8787/api) and the catalog
(http://localhost:5173, back office at /admin); Ctrl+C stops both. The first
time, run `npm install` in `viewer/`. There is no deployment: the demo runs on
this computer. To run the two separately: `node server/index.mjs`, and `npm run
dev` in `viewer/` (Vite passes `/api` to the server); `.claude/launch.json` has
`server` and `viewer` entries for the same.

Without the server the catalog still works, read-only, from
`web/apartments.json`: no live prices, and no Apply button.

## Settings (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `ADMIN_PASSWORD` | – | The back-office password. If unset, the first line of `ADMIN_PASSWORD_FILE` is used. With neither, the back office is off (503). |
| `ADMIN_PASSWORD_FILE` | `~/.config/catalog/admin-password` | A file outside the project holding the password, so it never sits in the repository. |
| `PORT` | `8787` | |
| `DATA_DIR` | `server/data` | Where the data files live. |
| `APARTMENTS_FILE` | `web/apartments.json` | The apartment plan the sales data is laid over (read only). |
| `COOKIE_SECURE` | – | `1` adds `Secure` to the session cookie: set it once the site is on HTTPS. |

## Data files (`server/data/`, not in the repository)

- `sales.json`: per apartment ID, `status` (`available`, `reserved`, `sold`),
  `price` (manat, or `null` for "price on request"), `note` and `updated`.
  Created from `web/apartments.json` on the first start. Apartment and cell IDs
  and the geometry files are never changed.
- `leads.json`: every application from the demo's Apply flow: date,
  apartment, `route` (`cash` or `mortgage`), the mock ABB Home user's id and
  display name, the link and the language. No statuses or follow-up. Keep it
  out of version control, and clear it out after the demo.
- `events.ndjson`: one analytics event per line: time, an anonymous visit ID
  (random, per browser tab), the event type, the apartment ID if any, and a
  short detail. No names, phones, emails or addresses.

Every write goes to a temporary file that then replaces the old one, so a crash
never leaves half a file.

## Endpoints

Public:
- `GET /api/apartments`: `{ apartments: [{ id, status, price }] }`, the shape
  abbhome.az must serve too; the viewer lays it over `apartments.json`.
- `POST /api/leads`: `{ apartment, route: "cash" | "mortgage", user: { id, name },
  link, lang }` from the Apply flow; refused for a sold apartment. 10 per 10
  minutes per address.
- `POST /api/events`: `{ type, sid, apt?, detail? }`; types: `session_started`,
  `apartment_opened`, `apartment_saved`, `inside_opened`, `brochure_opened`,
  `enquiry_started`, `enquiry_sent`, `filters_used`.

Back office (session cookie `catalog_admin`: HttpOnly, SameSite=Strict, 12 h):
- `POST /api/admin/login` `{ password }` (8 tries per 15 minutes), `POST /api/admin/logout`, `GET /api/admin/me`
- `GET /api/admin/apartments`, `PATCH /api/admin/apartments` `{ ids: [...], status?, price?, note? }` (one or many)
- `GET /api/admin/leads`, `GET /api/admin/leads.csv` (read only; UTF-8 with BOM for Excel; cells a spreadsheet would run as formulas are defused)
- `GET /api/admin/analytics`: most viewed and saved apartments, views and applications per day (30 days), cash or mortgage, the funnel in visits

State-changing requests must be JSON, which a cross-site form cannot send; with
the SameSite cookie that keeps other sites from acting as a logged-in user.

## If it ever goes live

It is a proof of concept that runs locally: on abbhome.az the site's own back
end serves the live data and takes the applications. If this server were used
with real buyers instead, it would need:
- **HTTPS** in front (a reverse proxy such as nginx or Caddy, or the host's), and `COOKIE_SECURE=1`.
- **A real database** (PostgreSQL or similar) in place of the JSON files once
  more than one person edits at once or the event log grows large; the
  analytics summary reads the whole log on each request.
- **Backups** of `server/data/` (daily at least; the leads are the business).
- **Rate limiting at the proxy** too: the limits here are per process, in memory, and reset on restart.
- **Real login**: the demo's ABB Home login is a mock; applications must come from users the site has authenticated.
- **Accounts**: one shared password now; named users with their own passwords
  (and a log of who changed what) for a sales team.
- **Privacy**: what the site tells users about applications, and how long they are kept.
- **Production hosting** of the viewer: `/admin` must serve `index.html` (a
  rewrite rule), and `/api` must reach this server.
