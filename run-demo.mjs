// The local demo in one step: the POC data server (port 8787) and the catalog
// (http://localhost:5173, back office at /admin), stopped together with Ctrl+C.
// Node built-ins only:   node run-demo.mjs
// (First time only: cd viewer && npm install.)

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const vite = join(here, "viewer", "node_modules", "vite", "bin", "vite.js");
if (!existsSync(vite)) {
  console.error("Run `npm install` in viewer/ once first.");
  process.exit(1);
}
const run = (name, args) => {
  const child = spawn(process.execPath, args, { cwd: here, stdio: "inherit" });
  child.on("exit", (code) => {
    console.log(`${name} stopped (${code ?? "signal"})`);
    shutdown();
  });
  return child;
};
const children = [
  run("server", [join(here, "server", "index.mjs")]),
  run("viewer", [vite, join(here, "viewer"), "--port", "5173"]),
];
let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  for (const c of children) if (c.exitCode === null) c.kill("SIGTERM");
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
console.log("Catalog: http://localhost:5173   Back office: http://localhost:5173/admin   Ctrl+C stops both.");
