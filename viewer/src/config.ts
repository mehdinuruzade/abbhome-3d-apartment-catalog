// Build-time settings of the catalog. A page embedding the React component can
// override the data source and the enquiry target with props; an iframe build
// takes them from these values, set with Vite environment variables at build
// time (VITE_CATALOG_API=... npm run build). See README "Embedding".

const env = import.meta.env;

/** The host site, named on the brochure next to the apartment's link and its QR code. */
export const HOST_SITE = "abbhome.az";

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
