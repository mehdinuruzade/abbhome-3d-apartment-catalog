import { CanvasTexture, NoColorSpace, RepeatWrapping, SRGBColorSpace, type Texture } from "three";

// Surface textures drawn in the browser, so the 3D files stay small. Every
// texture tiles seamlessly and is seeded, so it looks the same on each visit.

type RGB = [number, number, number];

function random(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function canvas(width: number, height = width): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  return [c, c.getContext("2d")!];
}

function texture(c: HTMLCanvasElement, colour = true): CanvasTexture {
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.colorSpace = colour ? SRGBColorSpace : NoColorSpace;
  t.anisotropy = 8;
  return t;
}

const rgb = (c: RGB, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const shade = (c: RGB, d: number): RGB => [c[0] + d, c[1] + d, c[2] + d];

/** Soft blotches over a base colour, drawn wrapped so the edges meet. */
function blotches(g: CanvasRenderingContext2D, size: number, base: RGB, spread: number, count: number, r: () => number) {
  g.fillStyle = rgb(base);
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < count; i++) {
    const x = r() * size, y = r() * size, radius = (0.03 + r() * 0.13) * size;
    const c = shade(base, (r() - 0.5) * 2 * spread);
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const grad = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, radius);
        grad.addColorStop(0, rgb(c, 0.32));
        grad.addColorStop(1, rgb(c, 0));
        g.fillStyle = grad;
        g.fillRect(x + ox - radius, y + oy - radius, radius * 2, radius * 2);
      }
    }
  }
}

function grain(g: CanvasRenderingContext2D, width: number, height: number, amount: number, r: () => number) {
  const img = g.getImageData(0, 0, width, height);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (r() - 0.5) * 255 * amount;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
}

/** Soil, asphalt, grass, roofing: blotchy colour with fine grain. */
export function speckle(base: RGB, spread: number, seed: number, grainAmount = 0.1, size = 512): Texture {
  const [c, g] = canvas(size);
  const r = random(seed);
  blotches(g, size, base, spread, 150, r);
  grain(g, size, size, grainAmount, r);
  return texture(c);
}

/** Square paving slabs with slightly different tones and dark joints. */
export function slabs(base: RGB, per: number, seed: number, size = 512): Texture {
  const [c, g] = canvas(size);
  const r = random(seed);
  blotches(g, size, base, 8, 60, r);
  const step = size / per;
  for (let i = 0; i < per; i++) {
    for (let j = 0; j < per; j++) {
      g.fillStyle = rgb(shade(base, (r() - 0.5) * 16), 0.45);
      g.fillRect(i * step + 1, j * step + 1, step - 2, step - 2);
    }
  }
  g.strokeStyle = rgb(shade(base, -48), 0.7);
  g.lineWidth = 2;
  for (let k = 0; k <= per; k++) {
    g.beginPath(); g.moveTo(k * step, 0); g.lineTo(k * step, size); g.stroke();
    g.beginPath(); g.moveTo(0, k * step); g.lineTo(size, k * step); g.stroke();
  }
  grain(g, size, size, 0.06, r);
  return texture(c);
}

// The window atlas is 8 x 4 tiles, each one window bay wide and one floor high
// (texture coordinates on the neighbours' walls count bays across, floors up).
export const WINDOW_COLS = 8;
export const WINDOW_ROWS = 4;

/** Facades of the neighbouring blocks: an atlas of window bays, some with glazed
 *  balconies or curtains, on light wall (tinted per building by vertex colour).
 *  Returns the colour map, a matching roughness map (glass glossy) and an
 *  emissive map with about 40% of the windows lit, for night. */
export function windowAtlas(seed: number, tile = 256): { map: Texture; roughness: Texture; emissive: Texture } {
  const w = tile * WINDOW_COLS, h = tile * WINDOW_ROWS;
  const [c, g] = canvas(w, h);
  const [rc, rg] = canvas(w, h);
  const [ec, eg] = canvas(w, h);
  const r = random(seed);
  const lit = random(seed + 101);
  const t = tile;
  g.fillStyle = rgb([240, 238, 233]);
  g.fillRect(0, 0, w, h);
  rg.fillStyle = "rgb(235,235,235)";
  rg.fillRect(0, 0, w, h);
  eg.fillStyle = "#000";
  eg.fillRect(0, 0, w, h);
  grain(g, w, h, 0.05, r);

  for (let i = 0; i < WINDOW_COLS; i++) {
    for (let j = 0; j < WINDOW_ROWS; j++) {
      const x = i * t, y = j * t;
      // Floor line under each storey (the canvas top is the top of the floor).
      g.fillStyle = rgb([214, 210, 202]);
      g.fillRect(x, y + t * 0.94, t, t * 0.06);
      const balcony = r() < 0.28;
      const [wx0, wx1] = balcony ? [0.1, 0.9] : [0.22, 0.78];
      const [wy0, wy1] = balcony ? [0.12, 0.92] : [0.22, 0.68];
      // Glass: dark with a soft sky-coloured gradient, sometimes a curtain.
      const glass = g.createLinearGradient(0, y + t * wy0, 0, y + t * wy1);
      glass.addColorStop(0, rgb([88, 104, 122]));
      glass.addColorStop(1, rgb([38, 46, 56]));
      g.fillStyle = glass;
      g.fillRect(x + t * wx0, y + t * wy0, t * (wx1 - wx0), t * (wy1 - wy0));
      const curtain = r() < 0.35 ? 0.25 + r() * 0.5 : 0;
      if (curtain) {
        g.fillStyle = rgb([212, 200, 176], 0.75);
        g.fillRect(x + t * wx0, y + t * wy0, t * (wx1 - wx0) * curtain, t * (wy1 - wy0));
      }
      rg.fillStyle = "rgb(18,18,18)";
      rg.fillRect(x + t * wx0, y + t * wy0, t * (wx1 - wx0), t * (wy1 - wy0));
      // Night: a warm glow in some windows, brighter through a curtain.
      if (lit() < 0.42) {
        const warmth = lit();
        const glow = eg.createLinearGradient(0, y + t * wy0, 0, y + t * wy1);
        glow.addColorStop(0, rgb([255, 214 - warmth * 40, 150 - warmth * 50]));
        glow.addColorStop(1, rgb([230, 150 - warmth * 30, 80 - warmth * 30]));
        eg.fillStyle = glow;
        eg.fillRect(x + t * wx0, y + t * wy0, t * (wx1 - wx0), t * (wy1 - wy0));
        if (curtain) {
          eg.fillStyle = rgb([255, 224, 170], 0.85);
          eg.fillRect(x + t * wx0, y + t * wy0, t * (wx1 - wx0) * curtain, t * (wy1 - wy0));
        }
      }
      // Frames and mullions (dark in the glow map too).
      g.strokeStyle = rgb(r() < 0.7 ? [236, 236, 232] : [120, 92, 70]);
      g.lineWidth = eg.lineWidth = t * 0.025;
      eg.strokeStyle = "#000";
      const mullions = balcony ? 3 : 1;
      for (const ctx of [g, eg]) {
        ctx.strokeRect(x + t * wx0, y + t * wy0, t * (wx1 - wx0), t * (wy1 - wy0));
        for (let m = 1; m <= mullions; m++) {
          const mx = x + t * (wx0 + ((wx1 - wx0) * m) / (mullions + 1));
          ctx.beginPath(); ctx.moveTo(mx, y + t * wy0); ctx.lineTo(mx, y + t * wy1); ctx.stroke();
        }
      }
      if (balcony) {
        // Solid parapet across the bottom of the glazed balcony.
        g.fillStyle = rgb([226, 222, 214]);
        g.fillRect(x + t * wx0, y + t * 0.62, t * (wx1 - wx0), t * 0.3);
        rg.fillStyle = "rgb(200,200,200)";
        rg.fillRect(x + t * wx0, y + t * 0.62, t * (wx1 - wx0), t * 0.3);
        eg.fillStyle = "#000";
        eg.fillRect(x + t * wx0, y + t * 0.62, t * (wx1 - wx0), t * 0.3);
      }
    }
  }
  return { map: texture(c), roughness: texture(rc, false), emissive: texture(ec) };
}

/** A soft round pool of light, for under street lamps at night. */
export function lightPool(size = 256): Texture {
  const [c, g] = canvas(size);
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.35, "rgba(255,255,255,0.45)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return texture(c);
}
