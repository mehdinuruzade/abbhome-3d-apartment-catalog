# 3D apartment catalog

An interactive 3D catalog of the residential complex on Ruhulla Axundov street,
Baku (towers A, B and C): a proof of concept to connect to abbhome.az.

Start a new vendor model with the [project guide](docs/PROJECT_GUIDE.md). It covers the fixes made for Green by Avant, whole-catalog checks and the engineering handover.

Follow the [mandatory furnishing rules](AGENTS.md) for each layout. Run `npm run check:layouts` from the root with Node 24 and the viewer dependencies installed. The demo build runs this check before publishing.

- `viewer/`: the catalog (React and three.js). See `viewer/README.md`.
- `server/`: the data API (live statuses and prices, applications, analytics,
  the `/admin` back office). See `server/README.md`.
- `netlify/`, `netlify.toml`: the same API as a Netlify Function, data in Netlify Blobs.
- `blender/`: the 3D model and the scripts that build and export it to `web/`.
- `web/`: the exported model and data the catalog loads.
- `renders/`, `research/`, `references/`: screenshots, competitor research and reference images.

## Run it on this computer

```bash
npm install --prefix viewer
node run-demo.mjs
```

The catalog is at http://localhost:5173 and the back office at /admin. The
back-office password is read from `~/.config/catalog/admin-password` (or
`ADMIN_PASSWORD`); see `server/README.md`.

## Deploy to Netlify

Import this repository into Netlify, set `ADMIN_PASSWORD` in the site's
environment variables, and deploy. Details: `server/README.md`, "On Netlify".
