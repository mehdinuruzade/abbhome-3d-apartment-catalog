// The catalog's data API, independent of where it runs and where it keeps
// its data: live statuses and prices, the demo Apply flow's applications
// (stored and listed, nothing more: following them up is for the CRM to be
// built separately), anonymous analytics, and the back office. It takes a
// web-standard Request and gives a Response, so the same code serves the
// local Node server (index.mjs, data in files) and the Netlify Function
// (netlify/functions/api.mjs, data in Netlify Blobs). Node built-ins only.

import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";

const STATUSES = ["available", "reserved", "sold"];
const ROUTES = ["cash", "mortgage"];
const EVENT_TYPES = [
  "session_started", "apartment_opened", "apartment_saved", "inside_opened", "brochure_opened",
  "enquiry_started", "enquiry_sent", "filters_used",
];
const SESSION_HOURS = 12;

/**
 * A store keeps three things:
 *  - getSales() / setSales(map): the sales data per apartment ID (status, price, note, updated);
 *  - addLead(lead) / leads(): applications, oldest first;
 *  - addEvent(event) / events(): the analytics log, as an async iterable of events.
 */

/** @param {{ plan: { apartments: any[] }, store: any, password: string, sessionSecret?: string }} options */
export function createApi({ plan, store, password, sessionSecret }) {
  const ids = new Set(plan.apartments.map((a) => a.id));
  // Signs session cookies, so a login holds on any server instance (serverless included).
  const secret = sessionSecret || createHash("sha256").update(`catalog-session:${password}`).digest("hex");

  /** The sales data, with any apartment new to the plan filled in from it. */
  async function sales() {
    const s = (await store.getSales()) ?? {};
    let added = false;
    for (const a of plan.apartments) {
      if (!s[a.id]) {
        s[a.id] = { status: a.status, price: a.price, note: "", updated: null };
        added = true;
      }
    }
    if (added) await store.setSales(s);
    return s;
  }

  // ------------------------------------------------------------- helpers --

  const send = (status, body, headers = {}) => new Response(
    status === 204 ? null : typeof body === "string" ? body : JSON.stringify(body),
    {
      status,
      headers: {
        "Content-Type": typeof body === "string" ? "text/plain; charset=utf-8" : "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        ...headers,
      },
    },
  );

  const httpError = (status, message) => Object.assign(new Error(message), { status });

  /** The request's JSON body (at most `limit` bytes). State changes only
   *  accept JSON, which a plain cross-site form cannot send. */
  async function body(req, limit = 16_000) {
    if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) throw httpError(415, "JSON only");
    const raw = await req.text();
    if (raw.length > limit) throw httpError(413, "Too large");
    try { return JSON.parse(raw || "{}"); } catch { throw httpError(400, "Bad JSON"); }
  }

  const text = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");

  // A few requests per minute per address on the public routes. In memory,
  // so per server instance: enough to slow a script down in a demo.
  const hits = new Map();
  function limited(ip, key, max, windowMs) {
    const now = Date.now(), k = `${key}:${ip}`;
    const list = (hits.get(k) ?? []).filter((t) => now - t < windowMs);
    list.push(now);
    hits.set(k, list);
    return list.length > max;
  }

  // ---------------------------------------------------------------- admin --

  function passwordMatches(given) {
    // Compare hashes, so the comparison takes the same time whatever the length.
    const a = createHash("sha256").update(String(given)).digest();
    const b = createHash("sha256").update(password).digest();
    return password.length > 0 && timingSafeEqual(a, b);
  }

  const sign = (payload) => createHmac("sha256", secret).update(payload).digest("hex");

  /** A session token: when it expires and a random part, signed. */
  function newToken() {
    const payload = `${Date.now() + SESSION_HOURS * 3600_000}.${randomBytes(12).toString("hex")}`;
    return `${payload}.${sign(payload)}`;
  }

  function validToken(token) {
    if (!token) return false;
    const i = token.lastIndexOf(".");
    if (i < 0) return false;
    const payload = token.slice(0, i), mac = token.slice(i + 1);
    const expected = sign(payload);
    if (mac.length !== expected.length || !timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return false;
    return Number(payload.split(".")[0]) > Date.now();
  }

  const cookie = (req, name) => {
    const found = (req.headers.get("cookie") ?? "").split(";").map((c) => c.trim().split("=")).find(([k]) => k === name);
    return found?.[1] ?? null;
  };

  function admin(req) {
    if (!password) throw httpError(503, "Set ADMIN_PASSWORD to use the back office");
    if (!validToken(cookie(req, "catalog_admin"))) throw httpError(401, "Log in");
  }

  const sessionCookie = (req, token, maxAge) => {
    const secure = new URL(req.url).protocol === "https:" || process.env.COOKIE_SECURE === "1";
    return `catalog_admin=${token}; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
  };

  // ------------------------------------------------------------ analytics --

  /** Counts from the event log: per apartment views and saves, per day views
   *  and applications (last 30 days), and the funnel in distinct sessions. */
  async function summary() {
    const views = {}, saves = {}, days = {};
    const funnel = { visited: new Set(), opened: new Set(), saved: new Set(), inside: new Set(), started: new Set(), sent: new Set() };
    let filters = 0, brochures = 0;
    const routes = { cash: 0, mortgage: 0 };
    const since = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
    for await (const e of store.events()) {
      if (!e?.t) continue;
      const day = e.t.slice(0, 10);
      funnel.visited.add(e.sid);
      if (e.type === "apartment_opened" && e.apt) {
        views[e.apt] = (views[e.apt] ?? 0) + 1;
        funnel.opened.add(e.sid);
        if (day >= since) (days[day] ??= { views: 0, enquiries: 0 }).views++;
      } else if (e.type === "apartment_saved" && e.apt) {
        saves[e.apt] = (saves[e.apt] ?? 0) + 1;
        funnel.saved.add(e.sid);
      } else if (e.type === "inside_opened") funnel.inside.add(e.sid);
      else if (e.type === "enquiry_started") funnel.started.add(e.sid);
      else if (e.type === "enquiry_sent") {
        funnel.sent.add(e.sid);
        if (e.detail === "cash" || e.detail === "mortgage") routes[e.detail]++;
        if (day >= since) (days[day] ??= { views: 0, enquiries: 0 }).enquiries++;
      } else if (e.type === "filters_used") filters++;
      else if (e.type === "brochure_opened") brochures++;
    }
    const top = (counts) => Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([id, count]) => ({ id, count }));
    return {
      mostViewed: top(views), mostSaved: top(saves),
      perDay: Object.entries(days).sort().map(([day, c]) => ({ day, ...c })),
      funnel: Object.fromEntries(Object.entries(funnel).map(([k, v]) => [k, v.size])),
      totals: { filters, brochures, leads: (await store.leads()).length }, routes,
    };
  }

  // --------------------------------------------------------------- routes --

  const csvCell = (v) => {
    const s = v === null || v === undefined ? "" : String(v);
    // Quote everything, and defuse cells a spreadsheet would run as a formula
    // (a phone number like +994 50 ... is left alone).
    const formula = /^[=@]/.test(s) || (/^[+-]/.test(s) && !/^[+-][\d\s()-]*$/.test(s));
    return `"${(formula ? `'${s}` : s).replace(/"/g, '""')}"`;
  };

  async function route(req, ip) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, ""), method = req.method;

    // --- public
    if (method === "GET" && path === "/api/apartments") {
      // Only what changes: the viewer has the plans, rooms and cells from apartments.json.
      const s = await sales();
      return send(200, { apartments: plan.apartments.map((a) => ({ id: a.id, status: s[a.id].status, price: s[a.id].price })) });
    }
    if (method === "POST" && path === "/api/leads") {
      // An application from the demo's Apply flow: the apartment, cash or
      // mortgage, and the (mock) ABB Home user. On abbhome.az the site takes these itself.
      if (limited(ip, "lead", 10, 10 * 60_000)) throw httpError(429, "Too many applications, try again later");
      const b = await body(req);
      if (!ids.has(b.apartment)) throw httpError(400, "Unknown apartment");
      if (!ROUTES.includes(b.route)) throw httpError(400, "Route must be cash or mortgage");
      if ((await sales())[b.apartment].status === "sold") throw httpError(409, "Sold");
      const lead = {
        id: randomUUID(), created: new Date().toISOString(), apartment: b.apartment, route: b.route,
        user: { id: text(b.user?.id, 60), name: text(b.user?.name, 60) }, link: text(b.link, 500), lang: text(b.lang, 5),
      };
      await store.addLead(lead);
      return send(201, { ok: true, id: lead.id });
    }
    if (method === "POST" && path === "/api/events") {
      if (limited(ip, "event", 120, 60_000)) return send(204, "");
      const b = await body(req, 2_000);
      if (!EVENT_TYPES.includes(b.type) || typeof b.sid !== "string" || !/^[\w-]{8,64}$/.test(b.sid)) throw httpError(400, "Bad event");
      // Only these fields are kept: no personal data.
      const e = { t: new Date().toISOString(), sid: b.sid, type: b.type };
      if (ids.has(b.apt)) e.apt = b.apt;
      if (typeof b.detail === "string") e.detail = b.detail.slice(0, 40);
      await store.addEvent(e);
      return send(204, "");
    }

    // --- back office
    if (method === "POST" && path === "/api/admin/login") {
      if (!password) throw httpError(503, "Set ADMIN_PASSWORD to use the back office");
      if (limited(ip, "login", 8, 15 * 60_000)) throw httpError(429, "Too many attempts, wait a few minutes");
      const b = await body(req, 1_000);
      if (!passwordMatches(b.password ?? "")) throw httpError(401, "Wrong password");
      return send(200, { ok: true }, { "Set-Cookie": sessionCookie(req, newToken(), SESSION_HOURS * 3600) });
    }
    if (method === "POST" && path === "/api/admin/logout") {
      return send(200, { ok: true }, { "Set-Cookie": sessionCookie(req, "", 0) });
    }
    if (method === "GET" && path === "/api/admin/me") {
      // Always 200 (a 401 here would be logged as an error on every visit to the login page).
      let loggedIn = true;
      try { admin(req); } catch { loggedIn = false; }
      return send(200, { configured: password.length > 0, loggedIn });
    }
    if (!path.startsWith("/api/admin/")) throw httpError(404, "Not found");
    admin(req);

    if (method === "GET" && path === "/api/admin/apartments") {
      const s = await sales();
      return send(200, plan.apartments.map((a) => ({ ...a, status: s[a.id].status, price: s[a.id].price, note: s[a.id].note, updated: s[a.id].updated })));
    }
    if (method === "PATCH" && path === "/api/admin/apartments") {
      // { ids: [...], status?, price?, note? }: one apartment or many at once.
      const b = await body(req, 64_000);
      const list = Array.isArray(b.ids) ? b.ids.filter((id) => ids.has(id)) : [];
      if (!list.length) throw httpError(400, "No apartments");
      if (b.status !== undefined && !STATUSES.includes(b.status)) throw httpError(400, "Bad status");
      if (b.price !== undefined && b.price !== null && !(Number.isFinite(b.price) && b.price >= 0 && b.price < 1e9)) {
        throw httpError(400, "Bad price");
      }
      const s = await sales();
      const now = new Date().toISOString();
      for (const id of list) {
        if (b.status !== undefined) s[id].status = b.status;
        if (b.price !== undefined) s[id].price = b.price === null ? null : Math.round(b.price);
        if (b.note !== undefined) s[id].note = text(b.note, 500);
        s[id].updated = now;
      }
      await store.setSales(s);
      return send(200, { ok: true, updated: list.length });
    }
    if (method === "GET" && path === "/api/admin/leads") return send(200, [...await store.leads()].reverse());
    if (method === "GET" && path === "/api/admin/leads.csv") {
      const cols = ["created", "apartment", "route", "user_id", "user_name", "link", "lang"];
      const row = (l) => [l.created, l.apartment, l.route, l.user?.id, l.user?.name, l.link, l.lang];
      const csv = [cols.join(","), ...(await store.leads()).map((l) => row(l).map(csvCell).join(","))].join("\r\n");
      return send(200, "﻿" + csv, {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="leads-${new Date().toISOString().slice(0, 10)}.csv"`,
      });
    }
    if (method === "GET" && path === "/api/admin/analytics") return send(200, await summary());
    throw httpError(404, "Not found");
  }

  /** Answer one request. `ip` is the visitor's address (for the rate limits). */
  return async function handle(req, ip = "?") {
    try {
      return await route(req, ip);
    } catch (err) {
      if (!err.status) console.error(err);
      return send(err.status ?? 500, { error: err.status ? err.message : "Server error" });
    }
  };
}
