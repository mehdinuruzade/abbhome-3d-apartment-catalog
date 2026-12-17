// Environment assets exported from Blender into ../web (served at the site root
// in development, next to building.glb on the host): see blender/export_trees.py,
// blender/export_cars.py and blender/export_sky.py.

import { shared } from "../assetBase";

export const TREES_URL = () => shared("trees.glb");
export const LEAVES_URL = () => shared("trees_leaves.webp");
export const CARS_URL = () => shared("cars.glb");
export const SKY_URL = () => shared("env/sky.webp");
export const GROUND_URL = (name: string) => shared(`env/${name}.jpg`);

/** What this device can do in live 3D, measured once: "none" (no WebGL 2, or
 *  only software drawing), "low" (phones and tablets, few cores, little memory,
 *  or a slow test draw) or "high". `?q=low`, `?q=high` or `?q=none` in the
 *  address forces one. Low means: simpler trees, no tree shadows, smaller shadow maps, no post
 *  effects, fewer cars and people, a smaller far city, fewer pixels. */
function probe(): "none" | "low" | "high" {
  if (typeof document === "undefined" || typeof matchMedia === "undefined") return "high";
  const forced = new URLSearchParams(location.search).get("q");
  if (forced === "none") return "none";      // try the no-3D fallback (the renders) on any device
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 256;
    const gl = canvas.getContext("webgl2", { failIfMajorPerformanceCaveat: true });
    if (!gl) return "none";
    if (forced === "low" || forced === "high") return forced;
    const nav = navigator as Navigator & { deviceMemory?: number };
    if (matchMedia("(pointer: coarse)").matches || (nav.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) <= 4) return "low";
    // A test draw: a deliberately heavy shader over a small square, timed the second time (the first compiles it).
    const shader = (type: number, src: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      return sh;
    };
    const program = gl.createProgram()!;
    gl.attachShader(program, shader(gl.VERTEX_SHADER, "#version 300 es\nin vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }"));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, `#version 300 es
      precision highp float; out vec4 o;
      void main(){ float a = 0.0; for (int i = 0; i < 400; i++) a += sin(gl_FragCoord.x * 0.01 * float(i)) * cos(gl_FragCoord.y * 0.013 * float(i)); o = vec4(a); }`));
    gl.linkProgram(program);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const pixel = new Uint8Array(4);
    const draw = () => {
      const t0 = performance.now();
      for (let i = 0; i < 4; i++) gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);      // waits for the drawing to finish
      return performance.now() - t0;
    };
    draw();
    const ms = draw();
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return ms > 30 ? "low" : "high";
  } catch {
    return "none";
  }
}
export const GPU = probe();
export const LOW_POWER = GPU !== "high";

/** How much street life to draw (the site data lists more than a sales view needs). */
export const DENSITY = {
  parkedCars: LOW_POWER ? 0.3 : 0.5,     // share of the mapped parked cars kept
  movingCars: 0,                         // nothing moves: the scene is drawn only when the view changes
  people: LOW_POWER ? 0.25 : 0.5,        // share of the people kept
};
