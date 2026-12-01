// Proof-of-concept back end for the apartment catalog: live statuses and
// prices (what the client's site, abbhome.az, will serve later), the demo
// enquiry form's submissions (stored and listed, nothing more: following them
// up is for the CRM to be built separately) and anonymous analytics, in JSON
// files under data/. Node built-ins only. Run: node server/index.mjs
// See server/README.md for the endpoints and what production needs.

import { createServer } from "node:http";
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { existsSync, createReadStream } from "node:fs";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createInterface } from "node:readline";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA = process.env.DATA_DIR ?? join(HERE, "data");
const APARTMENTS_FILE = process.env.APARTMENTS_FILE ?? join(HERE, "..", "web", "apartments.json");
const PORT = Number(process.env.PORT ?? 8787);
// The back-office password: ADMIN_PASSWORD, or the first line of a file kept
// outside the project (ADMIN_PASSWORD_FILE, by default ~/.config/catalog/admin-password).
const PASSWORD_FILE = process.env.ADMIN_PASSWORD_FILE ?? join(homedir(), ".config", "catalog", "admin-password");
const PASSWORD = process.env.ADMIN_PASSWORD
  ?? (existsSync(PASSWORD_FILE) ? (await readFile(PASSWORD_FILE, "utf8")).split("\n")[0].trim() : "");
const SECURE_COOKIE = process.env.COOKIE_SECURE === "1";      // set behind HTTPS
const SESSION_HOURS = 12;

const STATUSES = ["available", "reserved", "sold"];
const ROUTES = ["cash", "mortgage"];
const EVENT_TYPES = [
  "session_started", "apartment_opened", "apartment_saved", "inside_opened", "brochure_opened",
  "enquiry_started", "enquiry_sent", "filters_used",
];

// ------------------------------------------------------------------ storage --

const files = {
  sales: join(DATA, "sales.json"),
  leads: join(DATA, "leads.json"),
  events: join(DATA, "events.ndjson"),
};

/** The apartment plan file (geometry, rooms) is read, never written. */
const plan = JSON.parse(await readFile(APARTMENTS_FILE, "utf8"));
const ids = new Set(plan.apartments.map((a) => a.id));

async function readJson(path, fallback) {
  try { return JSON.parse(await readFile(path, "utf8")); } catch { return fallback; }
}

// Writes go one at a time, each to a temporary file then renamed over the old
// one, so a crash never leaves half a file.
let queue = Promise.resolve();
function save(path, value) {
  queue = queue.then(async () => {
    await writeFile(`${path}.tmp`, JSON.stringify(value, null, 1));
    await rename(`${path}.tmp`, path);
  });
  return queue;
}

await mkdir(DATA, { recursive: true });
/** Sales data per apartment ID: status, price (manat, or null for "on request"), note, when changed. */
const sales = await readJson(files.sales, null) ?? Object.fromEntries(plan.apartments.map((a) =>
  [a.id, { status: a.status, price: a.price, note: "", updated: null }]));
for (const a of plan.apartments) sales[a.id] ??= { status: a.status, price: a.price, note: "", updated: null };
if (!existsSync(files.sales)) await save(files.sales, sales);
const leads = await readJson(files.leads, []);

// ------------------------------------------------------------------- helpers --

function send(res, status, body, headers = {}) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": typeof body === "string" ? "text/plain; charset=utf-8" : "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...headers,
  });
  res.end(text);
}

/** The request's JSON body (at most `limit` bytes), or throws 400/413. State
 *  changes only accept JSON, which a plain cross-site form cannot send. */
async function body(req, limit = 16_000) {
  if (!(req.headers["content-type"] ?? "").startsWith("application/json")) throw httpError(415, "JSON only");
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw httpError(413, "Too large");
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { throw httpError(400, "Bad JSON"); }
}

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

const text = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// A few requests per minute per address on the public routes; enough for a
// visitor, not for a script. In memory: it resets when the server restarts.
const hits = new Map();
function limited(req, key, max, windowMs) {
  const ip = req.headers["x-forwarded-for"]?.split(",")[0].trim() || req.socket.remoteAddress || "?";
  const now = Date.now(), k = `${key}:${ip}`;
  const list = (hits.get(k) ?? []).filter((t) => now - t < windowMs);
  list.push(now);
  hits.set(k, list);
  return list.length > max;
}

// ------------------------------------------------------------------- admin --

const sessions = new Map();    // token -> expiry (ms)

function passwordMatches(given) {
  // Compare hashes, so the comparison takes the same time whatever the length.
  const a = createHash("sha256").update(String(given)).digest();
  const b = createHash("sha256").update(PASSWORD).digest();
  return PASSWORD.length > 0 && timingSafeEqual(a, b);
}

function cookie(req, name) {
  const found = (req.headers.cookie ?? "").split(";").map((c) => c.trim().split("=")).find(([k]) => k === name);
  return found?.[1] ?? null;
}

function admin(req) {
  if (!PASSWORD) throw httpError(503, "Set ADMIN_PASSWORD to use the back office");
  const token = cookie(req, "catalog_admin");
  const expires = token && sessions.get(token);
  if (!expires || expires < Date.now()) throw httpError(401, "Log in");
}

const sessionCookie = (token, maxAge) =>
  `catalog_admin=${token}; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${SECURE_COOKIE ? "; Secure" : ""}`;

// ---------------------------------------------------------------- analytics --

/** Counts from the event log: per apartment views and saves, per day views
 *  and enquiries (last 30 days), and the funnel in distinct sessions. */
async function summary() {
  const views = {}, saves = {}, days = {}, funnel = { visited: new Set(), opened: new Set(), saved: new Set(), inside: new Set(),
    started: new Set(), sent: new Set() };
  let filters = 0, brochures = 0;
  const routes = { cash: 0, mortgage: 0 };
  const since = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
  if (existsSync(files.events)) {
    const lines = createInterface({ input: createReadStream(files.events), crlfDelay: Infinity });
    for await (const line of lines) {
      let e;
      try { e = JSON.parse(line); } catch { continue; }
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
  }
  const top = (counts) => Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([id, count]) => ({ id, count }));
  return {
    mostViewed: top(views), mostSaved: top(saves),
    perDay: Object.entries(days).sort().map(([day, c]) => ({ day, ...c })),
    funnel: Object.fromEntries(Object.entries(funnel).map(([k, v]) => [k, v.size])),
    totals: { filters, brochures, leads: leads.length }, routes,
  };
}

// ------------------------------------------------------------------ routes --

const csvCell = (v) => {
  const s = v === null || v === undefined ? "" : String(v);
  // Quote everything, and defuse cells a spreadsheet would run as a formula.
  // (a phone number like +994 50 ... is left alone).
  const formula = /^[=@]/.test(s) || (/^[+-]/.test(s) && !/^[+-][\d\s()-]*$/.test(s));
  return `"${(formula ? `'${s}` : s).replace(/"/g, '""')}"`;
};

function apartmentsWithSales() {
  return plan.apartments.map((a) => {
    const s = sales[a.id];
    return { ...a, status: s.status, price: s.price, note: s.note, updated: s.updated };
  });
}

async function route(req, res) {
  const url = new URL(req.url, "http://localhost");
  const path = url.pathname, method = req.method;

  // --- public
  if (method === "GET" && path === "/api/apartments") {
    // Only what changes: the viewer has the plans, rooms and cells from apartments.json.
    return send(res, 200, { apartments: plan.apartments.map((a) => ({ id: a.id, status: sales[a.id].status, price: sales[a.id].price })) });
  }
  if (method === "POST" && path === "/api/leads") {
    // An application from the demo's Apply flow: the apartment, cash or
    // mortgage, and the (mock) ABB Home user. On abbhome.az the site takes these itself.
    if (limited(req, "lead", 10, 10 * 60_000)) throw httpError(429, "Too many applications, try again later");
    const b = await body(req);
    if (!ids.has(b.apartment)) throw httpError(400, "Unknown apartment");
    if (!ROUTES.includes(b.route)) throw httpError(400, "Route must be cash or mortgage");
    if (sales[b.apartment].status === "sold") throw httpError(409, "Sold");
    const lead = {
      id: randomUUID(), created: new Date().toISOString(), apartment: b.apartment, route: b.route,
      user: { id: text(b.user?.id, 60), name: text(b.user?.name, 60) }, link: text(b.link, 500), lang: text(b.lang, 5),
    };
    leads.push(lead);
    await save(files.leads, leads);
    return send(res, 201, { ok: true, id: lead.id });
  }
  if (method === "POST" && path === "/api/events") {
    if (limited(req, "event", 120, 60_000)) return send(res, 204, "");
    const b = await body(req, 2_000);
    if (!EVENT_TYPES.includes(b.type) || typeof b.sid !== "string" || !/^[\w-]{8,64}$/.test(b.sid)) throw httpError(400, "Bad event");
    // Only these fields are kept: no personal data.
    const e = { t: new Date().toISOString(), sid: b.sid, type: b.type };
    if (ids.has(b.apt)) e.apt = b.apt;
    if (typeof b.detail === "string") e.detail = b.detail.slice(0, 40);
    await appendFile(files.events, JSON.stringify(e) + "\n");
    return send(res, 204, "");
  }

  // --- back office
  if (method === "POST" && path === "/api/admin/login") {
    if (!PASSWORD) throw httpError(503, "Set ADMIN_PASSWORD to use the back office");
    if (limited(req, "login", 8, 15 * 60_000)) throw httpError(429, "Too many attempts, wait a few minutes");
    const b = await body(req, 1_000);
    if (!passwordMatches(b.password ?? "")) throw httpError(401, "Wrong password");
    const token = randomBytes(32).toString("hex");
    sessions.set(token, Date.now() + SESSION_HOURS * 3600_000);
    return send(res, 200, { ok: true }, { "Set-Cookie": sessionCookie(token, SESSION_HOURS * 3600) });
  }
  if (method === "POST" && path === "/api/admin/logout") {
    sessions.delete(cookie(req, "catalog_admin"));
    return send(res, 200, { ok: true }, { "Set-Cookie": sessionCookie("", 0) });
  }
  if (method === "GET" && path === "/api/admin/me") {
    // Always 200 (a 401 here would be logged as an error on every visit to the login page).
    let loggedIn = true;
    try { admin(req); } catch { loggedIn = false; }
    return send(res, 200, { configured: PASSWORD.length > 0, loggedIn });
  }
  if (!path.startsWith("/api/admin/")) throw httpError(404, "Not found");
  admin(req);

  if (method === "GET" && path === "/api/admin/apartments") return send(res, 200, apartmentsWithSales());
  if (method === "PATCH" && path === "/api/admin/apartments") {
    // { ids: [...], status?, price?, note? }: one apartment or many at once.
    const b = await body(req, 64_000);
    const list = Array.isArray(b.ids) ? b.ids.filter((id) => ids.has(id)) : [];
    if (!list.length) throw httpError(400, "No apartments");
    if (b.status !== undefined && !STATUSES.includes(b.status)) throw httpError(400, "Bad status");
    if (b.price !== undefined && b.price !== null && !(Number.isFinite(b.price) && b.price >= 0 && b.price < 1e9)) {
      throw httpError(400, "Bad price");
    }
    const now = new Date().toISOString();
    for (const id of list) {
      const s = sales[id];
      if (b.status !== undefined) s.status = b.status;
      if (b.price !== undefined) s.price = b.price === null ? null : Math.round(b.price);
      if (b.note !== undefined) s.note = text(b.note, 500);
      s.updated = now;
    }
    await save(files.sales, sales);
    return send(res, 200, { ok: true, updated: list.length });
  }
  if (method === "GET" && path === "/api/admin/leads") return send(res, 200, [...leads].reverse());
  if (method === "GET" && path === "/api/admin/leads.csv") {
    const cols = ["created", "apartment", "route", "user_id", "user_name", "link", "lang"];
    const row = (l) => [l.created, l.apartment, l.route, l.user?.id, l.user?.name, l.link, l.lang];
    const csv = [cols.join(","), ...leads.map((l) => row(l).map(csvCell).join(","))].join("\r\n");
    return send(res, 200, "﻿" + csv, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="leads-${new Date().toISOString().slice(0, 10)}.csv"`,
    });
  }
  if (method === "GET" && path === "/api/admin/analytics") return send(res, 200, await summary());
  throw httpError(404, "Not found");
}

createServer((req, res) => {
  route(req, res).catch((err) => {
    if (!err.status) console.error(err);
    if (!res.headersSent) send(res, err.status ?? 500, { error: err.status ? err.message : "Server error" });
  });
}).listen(PORT, () => {
  console.log(`Catalog API on http://localhost:${PORT}/api (data in ${DATA})${PASSWORD ? "" : " - back office off: set ADMIN_PASSWORD"}`);
});
