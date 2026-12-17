// Build-time settings of the catalog. A page embedding the React component can
// override the data source and the enquiry target with props; an iframe build
// takes them from these values, set with Vite environment variables at build
// time (VITE_CATALOG_API=... npm run build). See README "Embedding".

const env = import.meta.env;

/** The host site, named on the brochure next to the apartment's link and its QR code. */
export const HOST_SITE = "abbhome.az";

/** Where the project's package is served from, with a trailing slash (the
 *  folder made by tools/package_project.py). Default: this site's own root. */
export const PACKAGE_URL: string = env.VITE_PACKAGE_URL ?? "/";
/** Where the shared kit is served from (the same for every project). Default: with the package. */
export const SHARED_URL: string = env.VITE_SHARED_URL ?? PACKAGE_URL;

/** Where live statuses and prices come from (GET <API_URL>apartments) and
 *  anonymous analytics go (POST <API_URL>events). If it doesn't answer, the
 *  catalog runs read-only from apartments.json. */
export const API_URL: string = env.VITE_CATALOG_API ?? "/api/";

/** Where the built-in enquiry form posts (JSON). Unset: <API_URL>leads, used
 *  only when that API answers. */
export const ENQUIRY_URL: string | null = env.VITE_ENQUIRY_URL ?? null;

/** In an iframe: the host page's origin (e.g. https://abbhome.az). When set,
 *  Enquire hands the apartment to the host page by postMessage instead of
 *  showing the form, and the host is told which apartment is open. */
export const PARENT_ORIGIN: string | null = env.VITE_PARENT_ORIGIN ?? null;

/** The Location module's map tiles ({z}/{x}/{y}), and the credit they need.
 *  OpenStreetMap's own tile servers are fine for a demo but their usage
 *  policy rules out production traffic: on abbhome.az set VITE_MAP_TILES (and
 *  VITE_MAP_ATTRIBUTION / VITE_MAP_ATTRIBUTION_URL) to the site's tile provider. */
export const MAP_TILES: string = env.VITE_MAP_TILES ?? "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const MAP_ATTRIBUTION: string = env.VITE_MAP_ATTRIBUTION ?? "© OpenStreetMap contributors";
export const MAP_ATTRIBUTION_URL: string = env.VITE_MAP_ATTRIBUTION_URL ?? "https://www.openstreetmap.org/copyright";

/** ABB Home's live apartment data (catalog/abb.ts): the base URL of its
 *  spin-viewer service, with a trailing slash, and which of its buildings each
 *  tower of this model is. That service only answers pages on abbhome.az
 *  directly; elsewhere (this demo) the catalog goes through a proxy on its own
 *  address, /abb-spin/ (vite.config.ts in development, a Netlify Function when
 *  deployed). On abbhome.az set VITE_ABB_SPIN_API to the service itself.
 *  VITE_ABB_SPIN_API=off turns it off; VITE_ABB_BUILDINGS is JSON, e.g. {"A":13,"B":14}. */
const abbApi: string = env.VITE_ABB_SPIN_API ?? "/abb-spin/";
export const ABB: { api: string; buildings: Record<string, number> } | null = abbApi === "off" ? null : {
  api: abbApi,
  buildings: env.VITE_ABB_BUILDINGS ? JSON.parse(env.VITE_ABB_BUILDINGS) : { A: 13, B: 14 },
};
