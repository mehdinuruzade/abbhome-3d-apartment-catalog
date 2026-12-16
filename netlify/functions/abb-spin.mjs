// A read-only pass-through to ABB Home's apartment data for the demo site:
// that service answers only pages on abbhome.az, so the catalog asks through
// here (/abb-spin/buildings/<id>/published-spin-viewer and the project's top
// view; nothing else is forwarded). On abbhome.az itself the catalog calls the
// service directly (VITE_ABB_SPIN_API) and this function is not used.
// ABB_SPIN_API (optional) overrides the service's address.

const SERVICE = process.env.ABB_SPIN_API ?? "https://api-test.abbhome.az/api/v1/abb-home-spin-viewer-bff";
const ALLOWED = /^(buildings\/\d+\/published-spin-viewer|projects\/\d+\/top-view\/published-spin-viewer)$/;

export default async (req) => {
  const path = new URL(req.url).pathname.replace(/^\/abb-spin\//, "");
  if (req.method !== "GET" || !ALLOWED.test(path)) return new Response("Not found", { status: 404 });
  const res = await fetch(`${SERVICE}/${path}`, { headers: { Accept: "application/json" } });
  return new Response(await res.text(), {
    status: res.status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=60" },
  });
};

export const config = { path: "/abb-spin/*" };
