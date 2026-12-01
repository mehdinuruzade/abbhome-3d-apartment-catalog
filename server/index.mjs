// The catalog's data API on this computer: api.mjs with its data in JSON files
// under data/. Node built-ins only (Node 18 or newer). Run: node server/index.mjs
// Online the same API runs as a Netlify Function with its data in Netlify
// Blobs (netlify/functions/api.mjs). See server/README.md.

import { createServer } from "node:http";
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { createReadStream, existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { createApi } from "./api.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA = process.env.DATA_DIR ?? join(HERE, "data");
const APARTMENTS_FILE = process.env.APARTMENTS_FILE ?? join(HERE, "..", "web", "apartments.json");
const PORT = Number(process.env.PORT ?? 8787);
// The back-office password: ADMIN_PASSWORD, or the first line of a file kept
// outside the project (ADMIN_PASSWORD_FILE, by default ~/.config/catalog/admin-password).
const PASSWORD_FILE = process.env.ADMIN_PASSWORD_FILE ?? join(homedir(), ".config", "catalog", "admin-password");
const PASSWORD = process.env.ADMIN_PASSWORD
  ?? (existsSync(PASSWORD_FILE) ? (await readFile(PASSWORD_FILE, "utf8")).split("\n")[0].trim() : "");

const files = {
  sales: join(DATA, "sales.json"),
  leads: join(DATA, "leads.json"),
  events: join(DATA, "events.ndjson"),
};
await mkdir(DATA, { recursive: true });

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

let sales = await readJson(files.sales, null);
const leads = await readJson(files.leads, []);

/** The file store (see api.mjs for what a store does). */
const store = {
  getSales: async () => sales,
  setSales: async (value) => { sales = value; await save(files.sales, value); },
  leads: async () => leads,
  addLead: async (lead) => { leads.push(lead); await save(files.leads, leads); },
  addEvent: (e) => appendFile(files.events, JSON.stringify(e) + "\n"),
  events: async function* () {
    if (!existsSync(files.events)) return;
    const lines = createInterface({ input: createReadStream(files.events), crlfDelay: Infinity });
    for await (const line of lines) {
      try { yield JSON.parse(line); } catch { /* a broken line */ }
    }
  },
};

const plan = JSON.parse(await readFile(APARTMENTS_FILE, "utf8"));
const handle = createApi({ plan, store, password: PASSWORD });

// Node's request in, a web Request to the API, its Response back out.
createServer(async (req, res) => {
  const ip = req.headers["x-forwarded-for"]?.split(",")[0].trim() || req.socket.remoteAddress || "?";
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const request = new Request(`http://localhost:${PORT}${req.url}`, {
    method: req.method,
    headers: Object.entries(req.headers).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => [k, x]) : v === undefined ? [] : [[k, v]])),
    body: hasBody ? Readable.toWeb(req) : undefined,
    duplex: hasBody ? "half" : undefined,
  });
  const response = await handle(request, ip);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(PORT, () => {
  console.log(`Catalog API on http://localhost:${PORT}/api (data in ${DATA})${PASSWORD ? "" : " - back office off: set ADMIN_PASSWORD"}`);
});
