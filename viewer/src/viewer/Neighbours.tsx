import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import {
  BoxGeometry, BufferGeometry, Color, CylinderGeometry, DoubleSide, Float32BufferAttribute, InstancedMesh, Matrix4,
  MeshStandardMaterial, Quaternion, Vector3,
} from "three";
import type { Dressing } from "../catalog/types";
import { random } from "./Dressing";
import { distanceToSegment, insidePolygon, type Pt } from "./geometry";

// What the mapped neighbours carry beyond their walls: stair housings, water
// tanks, air conditioners and dishes on the roofs, air conditioners hung under
// the windows, and glazed balconies stacked up the long facades (some lit at
// night). Built from site.json `blocks`; building coordinates (z up), inside
// the group rotated by BUILDING_ROTATION.

const CENTRE = { x: 17.3, y: 13.5 };
const FLOOR = 3.0;                    // the neighbours' storey height (site_context LEVEL_HEIGHT)
const ROOF = 0.3;                     // their roof slab stands this far above the walls

/** A box: centre, size along/out/up, the direction it faces (radians from +x), and an optional colour. */
interface Piece { x: number; y: number; z: number; w: number; d: number; h: number; angle: number; colour?: string }
const PARAPETS = ["#e4ddcf", "#c9d0d4", "#d6c4ab", "#ece8e0", "#b8bfc4"];
// Window frames of the glazed balconies, one per building: white PVC mostly, some brown, some bare aluminium.
const FRAMES = ["#eeeeea", "#eeeeea", "#e6e4de", "#6e5442", "#b9bcbd"];
// The glazed part of a balcony: from the parapet's top (1.02 m) to just under the slab above.
const GLAZING = { z: 1.02, h: 1.88, w: 2.76, d: 0.96, panes: 4, transom: 1.45 };
type Kind = "housing" | "tank" | "unit" | "dish" | "parapet" | "glazing" | "glazingLit" | "slab";

/** The five-storey panel blocks near the site, as in the client's photo, have
 *  ribbed metal roofs pitched along their length: for a block whose outline
 *  is close to a rectangle, that rectangle (centre, long axis angle, length,
 *  width); otherwise null, and the block keeps its flat roof and plant. */
function pitched([, levels, outline]: NonNullable<Dressing["blocks"]>[number]) {
  const pts = outline as Pt[];
  if (levels !== 5 || !pts.some(([x, y]) => Math.hypot(x - CENTRE.x, y - CENTRE.y) < 260)) return null;
  const edges = pts.map((a, i) => [a, pts[(i + 1) % pts.length]] as [Pt, Pt]);
  const [la, lb] = edges.reduce((p, q) => (Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]) > Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]) ? q : p));
  const angle = Math.atan2(lb[1] - la[1], lb[0] - la[0]);
  const [ux, uy] = [Math.cos(angle), Math.sin(angle)];
  const us = pts.map(([x, y]) => x * ux + y * uy), vs = pts.map(([x, y]) => -x * uy + y * ux);
  const [u0, u1, v0, v1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
  let area = 0;
  edges.forEach(([[ax, ay], [bx, by]]) => { area += ax * by - bx * ay; });
  const length = u1 - u0, width = v1 - v0;
  if (Math.abs(area) / 2 < 0.85 * length * width || width > 16 || width < 6) return null;
  const [cu, cv] = [(u0 + u1) / 2, (v0 + v1) / 2];
  return { x: cu * ux - cv * uy, y: cu * uy + cv * ux, angle, length, width };
}

const ROOF_PAINT = ["#7d8783", "#8b6f62", "#6f7c86", "#8d8f8a"];

/** The pitched roofs as one mesh: two slopes and two gables each, 0.3 m of
 *  eaves all round, with the metal's ribs running down the slopes. */
function roofGeometry(blocks: NonNullable<Dressing["blocks"]>) {
  const pos: number[] = [], uv: number[] = [], col: number[] = [];
  const r = random(57);
  for (const block of blocks) {
    const p = pitched(block);
    if (!p) continue;
    const base = block[0] + ROOF, rise = 0.16 * p.width + 0.4;
    const [ux, uy] = [Math.cos(p.angle), Math.sin(p.angle)];
    const at = (u: number, v: number, z: number) => [p.x + u * ux - v * uy, p.y + u * uy + v * ux, z];
    const hl = p.length / 2 + 0.3, hw = p.width / 2 + 0.3;
    const c = ROOF_PAINT[Math.floor(r() * ROOF_PAINT.length)];
    const [cr, cg, cb] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);
    const tri = (a: number[], b: number[], d: number[], ua: number, ub: number, ud: number) => {
      pos.push(...a, ...b, ...d);
      uv.push(ua, 0, ub, 0, ud, 0);
      for (let k = 0; k < 3; k++) col.push(cr, cg, cb);
    };
    const [e0, e1, e2, e3] = [at(-hl, -hw, base - 0.1), at(hl, -hw, base - 0.1), at(hl, hw, base - 0.1), at(-hl, hw, base - 0.1)];
    const [r0, r1] = [at(-hl, 0, base + rise), at(hl, 0, base + rise)];
    tri(e0, e1, r1, -hl, hl, hl); tri(e0, r1, r0, -hl, hl, -hl);          // the slope on one side
    tri(e2, e3, r0, hl, -hl, -hl); tri(e2, r0, r1, hl, -hl, hl);          // and the other
    const gable = (a: number[], b: number[], top: number[]) => tri(a, b, top, 0, 0, 0);
    gable(e3, e0, r0); gable(e1, e2, r1);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  g.setAttribute("color", new Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

function roofMaterial() {
  const m = new MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.35, side: DoubleSide });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vRib;")
      .replace("#include <uv_vertex>", "#include <uv_vertex>\nvRib = uv.x;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vRib;")
      .replace("#include <color_fragment>", `#include <color_fragment>
        float rib = abs(fract(vRib / 0.35) - 0.5) * 2.0;
        float fine = 1.0 - smoothstep(0.08, 0.3, fwidth(vRib / 0.35));
        diffuseColor.rgb *= 1.0 - 0.18 * fine * smoothstep(0.55, 0.95, rib);`);
  };
  m.customProgramCacheKey = () => "neighbour-roof";
  return m;
}

function details(blocks: NonNullable<Dressing["blocks"]>) {
  const r = random(23);
  const out: Record<Kind, Piece[]> = { housing: [], tank: [], unit: [], dish: [], parapet: [], glazing: [], glazingLit: [], slab: [] };
  for (const block of blocks) {
    const [height, levels, outline] = block;
    const pts = outline as Pt[];
    const flat = pitched(block) === null;     // a pitched roof carries no plant
    if (!pts.some(([x, y]) => Math.hypot(x - CENTRE.x, y - CENTRE.y) < 320)) continue;
    const parapet = PARAPETS[Math.floor(r() * PARAPETS.length)];      // one balcony finish per building
    const frame = FRAMES[Math.floor(r() * FRAMES.length)];
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const edges = pts.map((a, i) => [a, pts[(i + 1) % pts.length]] as [Pt, Pt]);
    const onRoof = (margin: number) => {
      for (let tries = 0; tries < 12; tries++) {
        const x = Math.min(...xs) + r() * (Math.max(...xs) - Math.min(...xs));
        const y = Math.min(...ys) + r() * (Math.max(...ys) - Math.min(...ys));
        if (insidePolygon(x, y, pts) && edges.every(([a, b]) => distanceToSegment(x, y, a, b) > margin)) return [x, y];
      }
      return null;
    };
    // The longest wall sets the way rooftop plant lines up.
    const [la, lb] = edges.reduce((p, q) => (Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]) > Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]) ? q : p));
    const angle = Math.atan2(lb[1] - la[1], lb[0] - la[0]);
    const top = height + ROOF;
    if (levels >= 4 && flat) {
      const at = onRoof(2.2);
      if (at) out.housing.push({ x: at[0], y: at[1], z: top, w: 3.2, d: 2.6, h: 2.5, angle });
    }
    if (levels >= 2 && flat) {
      for (let k = 0, n = 1 + Math.floor(r() * 2); k < n; k++) {
        const at = onRoof(1.5);
        if (at) out.tank.push({ x: at[0], y: at[1], z: top, w: 1.4, d: 1.4, h: 1.3 + r() * 0.5, angle: 0 });
      }
      for (let k = 0, n = 2 + Math.floor(r() * 6); k < n; k++) {
        const at = onRoof(0.9);
        if (at) out.unit.push({ x: at[0], y: at[1], z: top, w: 0.95, d: 0.6, h: 0.75, angle: angle + (r() < 0.5 ? 0 : Math.PI / 2) });
      }
      for (let k = 0, n = Math.floor(r() * 3); k < n; k++) {
        const at = onRoof(0.8);
        if (at) out.dish.push({ x: at[0], y: at[1], z: top, w: 0.7, d: 0.7, h: 1.1, angle: r() * Math.PI * 2 });
      }
    }
    // Walls: air conditioners under some windows; glazed balconies up some bays of long walls.
    for (const [[ax, ay], [bx, by]] of edges) {
      const len = Math.hypot(bx - ax, by - ay);
      if (len < 4) continue;
      const ux = (bx - ax) / len, uy = (by - ay) / len, nx = uy, ny = -ux;      // outward for a counter-clockwise outline
      const face = Math.atan2(uy, ux);
      const at = (s: number, out: number): [number, number] => [ax + ux * s + nx * out, ay + uy * s + ny * out];
      const balconies = levels >= 4 && len >= 9;
      for (let s = 1.65; s < len - 1.2; s += 3.3) {
        const bay = Math.round((s - 1.65) / 3.3);
        const stack = balconies && bay % 2 === 1 && r() < 0.5;
        for (let f = 1; f < levels; f++) {
          if (stack && r() < 0.85) {
            const [x, y] = at(s, 0.55);
            const z = f * FLOOR;
            out.slab.push({ x, y, z: z - 0.05, w: 2.9, d: 1.1, h: 0.12, angle: face });
            out.parapet.push({ x, y, z: z + 0.07, w: 2.8, d: 1.0, h: 0.95, angle: face, colour: parapet });
            (r() < 0.3 ? out.glazingLit : out.glazing).push({
              x, y, z: z + GLAZING.z, w: GLAZING.w, d: GLAZING.d, h: GLAZING.h, angle: face, colour: frame,
            });
            // The glazing's head: closes the box where no balcony stands on the floor above.
            out.slab.push({ x, y, z: z + GLAZING.z + GLAZING.h, w: 2.9, d: 1.1, h: 0.07, angle: face });
          } else if (r() < 0.09) {
            const [x, y] = at(s + (r() - 0.5) * 0.8, 0.17);
            out.unit.push({ x, y, z: f * FLOOR + 0.35, w: 0.8, d: 0.3, h: 0.55, angle: face });
          }
        }
      }
    }
  }
  return out;
}

const GEOMETRY: Record<Kind, () => BufferGeometry> = {
  housing: () => new BoxGeometry(1, 1, 1).translate(0, 0, 0.5),
  tank: () => new CylinderGeometry(0.5, 0.5, 1, 14).rotateX(Math.PI / 2).translate(0, 0, 0.5),
  unit: () => new BoxGeometry(1, 1, 1).translate(0, 0, 0.5),
  dish: () => new CylinderGeometry(0.5, 0.08, 0.15, 14).rotateX(Math.PI / 2).rotateY(0.9).translate(0, 0, 0.85),
  parapet: () => new BoxGeometry(1, 1, 1).translate(0, 0, 0.5),
  glazing: () => new BoxGeometry(1, 1, 1).translate(0, 0, 0.5),
  glazingLit: () => new BoxGeometry(1, 1, 1).translate(0, 0, 0.5),
  slab: () => new BoxGeometry(1, 1, 1).translate(0, 0, 0.5),
};

const LOOK: Record<Kind, { color: string; roughness: number; metalness?: number; glow?: string }> = {
  housing: { color: "#cfc9bd", roughness: 0.9 },
  tank: { color: "#d9dadb", roughness: 0.5, metalness: 0.4 },
  unit: { color: "#e6e6e2", roughness: 0.6 },
  dish: { color: "#f0f0ee", roughness: 0.5 },
  parapet: { color: "#e4ddcf", roughness: 0.9 },
  glazing: { color: "#33404c", roughness: 0.1, metalness: 0.7 },
  glazingLit: { color: "#3a4652", roughness: 0.1, metalness: 0.6, glow: "#ffb873" },
  slab: { color: "#bdb7ab", roughness: 0.9 },
};

/** Glazed balconies as one box each: the shader draws the frames (outer frame,
 *  mullions between GLAZING.panes panes on the long face, a transom), the glass
 *  between them (reflective, dark inside, a curtain in some panes) and, lit at
 *  night, the glow through the glass only. The frame colour is the instance's. */
function glazingMaterial(lit: boolean) {
  const m = new MeshStandardMaterial({ color: "#ffffff", roughness: 0.5, metalness: 0, emissive: lit ? "#ffb873" : "#000000" });
  const { w, d, h, panes, transom } = GLAZING;
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vBoxN;\nvarying vec3 vBoxP;\nvarying float vBoxSeed;")
      .replace("#include <uv_vertex>", `#include <uv_vertex>
        vBoxN = normal; vBoxP = position;      // the unit box: x, y in [-0.5, 0.5], z in [0, 1]
        #ifdef USE_INSTANCING
          vBoxSeed = float(gl_InstanceID);
        #else
          vBoxSeed = 0.0;
        #endif`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>
        varying vec3 vBoxN;
        varying vec3 vBoxP;
        varying float vBoxSeed;
        float boxHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        // Face of the box: long (along the wall), short (the ends) or the top and bottom.
        bool longFace = abs(vBoxN.y) > 0.5, endFace = abs(vBoxN.x) > 0.5;
        float faceW = longFace ? ${w.toFixed(2)} : ${d.toFixed(2)};
        float panes = longFace ? ${panes.toFixed(1)} : 1.0;
        // Metres across the face and up from the parapet.
        vec2 mm = vec2(((longFace ? vBoxP.x : vBoxP.y) + 0.5) * faceW, vBoxP.z * ${h.toFixed(2)});
        float paneW = faceW / panes;
        float px = mod(mm.x, paneW);
        float dist = min(min(px, paneW - px), min(mm.y, ${h.toFixed(2)} - mm.y));
        dist = min(dist, abs(mm.y - ${transom.toFixed(2)}));
        float aa = max(fwidth(dist), 1e-4);
        float gFrame = (longFace || endFace) ? 1.0 - smoothstep(0.035 - aa, 0.035 + aa, dist) : 1.0;
        // Glass: dark rooms behind it, each pane a little different, some with a pale curtain.
        float pane = floor(mm.x / paneW) + (mm.y > ${transom.toFixed(2)} ? 7.0 : 0.0) + (endFace ? 13.0 : 0.0);
        float hv = boxHash(vec2(vBoxSeed, pane));
        vec3 glass = vec3(0.045, 0.055, 0.065) * (0.75 + 0.5 * hv);
        float curtain = step(0.62, hv) * step(mm.y, ${transom.toFixed(2)});
        glass = mix(glass, vec3(0.42, 0.38, 0.31), curtain * 0.8);
        vec3 frameColour = diffuseColor.rgb;                                     // the instance's colour
        diffuseColor.rgb = mix(glass, frameColour, gFrame);`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
        roughnessFactor = mix(mix(0.05, 0.6, curtain), 0.55, gFrame);`)
      .replace("#include <metalnessmap_fragment>", `#include <metalnessmap_fragment>
        metalnessFactor = mix(mix(0.6, 0.0, curtain), 0.0, gFrame);`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        totalEmissiveRadiance *= (1.0 - gFrame) * (0.55 + 0.9 * hv) * (1.0 + curtain);`);
  };
  m.customProgramCacheKey = () => (lit ? "neighbour-glazing-lit" : "neighbour-glazing");
  return m;
}

function Pieces({ kind, pieces, night, castShadows }: { kind: Kind; pieces: Piece[]; night: boolean; castShadows: boolean }) {
  const ref = useRef<InstancedMesh>(null!);
  const geometry = useMemo(GEOMETRY[kind], [kind]);
  const material = useMemo(() => {
    if (kind === "glazing" || kind === "glazingLit") return glazingMaterial(kind === "glazingLit");
    const { color, roughness, metalness = 0, glow } = LOOK[kind];
    // Pieces with their own colours take it from the instance; the rest from the material.
    return new MeshStandardMaterial({ color: kind === "parapet" ? "#ffffff" : color, roughness, metalness, emissive: glow ?? "#000000" });
  }, [kind]);
  useEffect(() => { material.emissiveIntensity = night ? 1.6 : 0; }, [material, night]);
  useLayoutEffect(() => {
    const m = new Matrix4(), q = new Quaternion(), z = new Vector3(0, 0, 1), c = new Color();
    pieces.forEach(({ x, y, z: h, w, d, h: tall, angle, colour }, i) => {
      m.compose(new Vector3(x, y, h), q.setFromAxisAngle(z, angle), new Vector3(w, d, tall));
      ref.current.setMatrixAt(i, m);
      if (colour) ref.current.setColorAt(i, c.set(colour));
    });
    ref.current.instanceMatrix.needsUpdate = true;
    if (ref.current.instanceColor) ref.current.instanceColor.needsUpdate = true;
    ref.current.computeBoundingSphere();
  }, [pieces]);
  return (
    <instancedMesh ref={ref} args={[geometry, material, pieces.length]} castShadow={castShadows} receiveShadow frustumCulled={false} />
  );
}

export function Neighbours({ dressing, night, castShadows }: { dressing: Dressing; night: boolean; castShadows: boolean }) {
  const pieces = useMemo(() => details(dressing.blocks ?? []), [dressing]);
  const roofs = useMemo(() => roofGeometry(dressing.blocks ?? []), [dressing]);
  const roofLook = useMemo(roofMaterial, []);
  return (
    <>
      <mesh geometry={roofs} material={roofLook} castShadow={castShadows} receiveShadow />
      {(Object.keys(pieces) as Kind[]).map((kind) => pieces[kind].length > 0 && (
        <Pieces key={kind} kind={kind} pieces={pieces[kind]} night={night} castShadows={castShadows} />
      ))}
    </>
  );
}
