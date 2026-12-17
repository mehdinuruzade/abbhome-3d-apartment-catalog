// The catalog's data API on Netlify: server/api.mjs with its data in Netlify
// Blobs (the "catalog" store), at /api/* on the same site as the catalog.
// Settings, in the site's environment variables:
//   ADMIN_PASSWORD  the back-office password (without it the back office is off)
//   SESSION_SECRET  optional: signs back-office logins (default: derived from the password)
// See server/README.md "On Netlify".

import { getStore } from "@netlify/blobs";
import { createApi } from "../../server/api.mjs";
import plan from "../../web/apartments.json" with { type: "json" };

/** The store, opened on every call: its access token comes with each request
 *  and expires, so one opened when the module loaded fails ("Token expired")
 *  once a warm function has run longer than the token lives. */
const blobs = () => getStore({ name: "catalog", consistency: "strong" });

/** Every value under a prefix, in key order (keys start with the time, so oldest first). */
async function all(prefix) {
  const store = blobs();
  const { blobs: keys } = await store.list({ prefix });
  keys.sort((a, b) => a.key.localeCompare(b.key));
  const out = [];
  for (let i = 0; i < keys.length; i += 50) {
    const batch = await Promise.all(keys.slice(i, i + 50).map((k) => store.get(k.key, { type: "json" })));
    out.push(...batch.filter(Boolean));
  }
  return out;
}

const stamp = () => `${new Date().toISOString()}-${Math.random().toString(36).slice(2, 10)}`;

/** The Blobs store (see api.mjs for what a store does). Sales data is one
 *  value; each application and each analytics event is its own key, so
 *  visitors writing at the same moment never overwrite each other. */
const store = {
  getSales: () => blobs().get("sales", { type: "json" }),
  setSales: (value) => blobs().setJSON("sales", value),
  leads: () => all("leads/"),
  addLead: (lead) => blobs().setJSON(`leads/${stamp()}`, lead),
  addEvent: (e) => blobs().setJSON(`events/${stamp()}`, e),
  events: async function* () {
    yield* await all("events/");
  },
};

const handle = createApi({
  plan, store, password: process.env.ADMIN_PASSWORD ?? "", sessionSecret: process.env.SESSION_SECRET,
});

export default async (req, context) => handle(req, context.ip ?? "?");

export const config = { path: "/api/*" };
