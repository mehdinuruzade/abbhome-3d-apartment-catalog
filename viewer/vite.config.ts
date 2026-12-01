import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

// The 3D files and data come straight from ../web (the Blender export) and are
// served at the site root: /building.glb, /cells.json, /apartments.json. The
// sales API (../server, port 8787) answers under /api.
export default defineConfig({
  plugins: [react()],
  publicDir: fileURLToPath(new URL("../web", import.meta.url)),
  server: { port: 5173, proxy: { "/api": "http://localhost:8787" } },
});
