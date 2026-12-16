import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

// The 3D files and data come straight from ../web (the Blender export) and are
// served at the site root: /building.glb, /cells.json, /apartments.json. The
// sales API (../server, port 8787) answers under /api.
export default defineConfig({
  plugins: [react()],
  publicDir: fileURLToPath(new URL("../web", import.meta.url)),
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:8787",
      // ABB Home's live apartment data: its service answers only pages on abbhome.az, so the demo asks through here.
      "/abb-spin": {
        target: "https://api-test.abbhome.az", changeOrigin: true,
        rewrite: (path) => path.replace(/^\/abb-spin/, "/api/v1/abb-home-spin-viewer-bff"),
        headers: { Origin: "https://test.abbhome.az", Referer: "https://test.abbhome.az/" },
      },
    },
  },
});
