import { useMemo } from "react";
import { AdditiveBlending, BufferGeometry, Float32BufferAttribute, ShaderMaterial } from "three";
import type { Catalog } from "../catalog/catalog";

// At night the shops and lobbies on the ground floors are lit, and their light
// spills onto the paving in front: a warm band along each tower's ground floor
// and along the podium's shopfront, fading out over a few metres. Drawn, not
// lit (dozens of real lights would cost too much). Building coordinates, inside
// the group rotated by BUILDING_ROTATION.

const DEPTH = 5.0;     // how far the light reaches from the glass, metres
const Z = 0.18;        // just over the paving

const material = new ShaderMaterial({
  vertexShader: /* glsl */ `
    attribute float aFade;
    varying float vFade;
    varying vec3 vPos;
    void main() {
      vFade = aFade;
      vPos = position;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    varying float vFade;
    varying vec3 vPos;
    void main() {
      // Brightest at the glass, gone by DEPTH; brighter in front of each 6 m shopfront.
      float bays = 0.7 + 0.3 * pow(0.5 + 0.5 * cos(6.2832 * (vPos.x + vPos.y) / 6.0), 2.0);
      float a = pow(1.0 - vFade, 2.2) * bays;
      gl_FragColor = vec4(vec3(1.0, 0.74, 0.45) * a * 0.42, 1.0);
    }`,
  transparent: true, depthWrite: false, blending: AdditiveBlending, toneMapped: false,
});

export function NightGlow({ catalog, visible }: { catalog: Catalog; visible: boolean }) {
  const geometry = useMemo(() => {
    const pos: number[] = [], fade: number[] = [];
    // A band in front of the edge a-b, on the side the outward normal (nx, ny) points to.
    const band = (ax: number, ay: number, bx: number, by: number, nx: number, ny: number) => {
      const quad = [[ax, ay, 0], [bx, by, 0], [bx + nx * DEPTH, by + ny * DEPTH, 1], [ax + nx * DEPTH, ay + ny * DEPTH, 1]];
      for (const i of [0, 1, 2, 0, 2, 3]) {
        pos.push(quad[i][0], quad[i][1], Z);
        fade.push(quad[i][2]);
      }
    };
    for (const t of catalog.towers) {
      const [x0, y0, x1, y1] = t.rect;
      band(x0, y0, x1, y0, 0, -1);
      band(x1, y1, x0, y1, 0, 1);
      band(x0, y1, x0, y0, -1, 0);
      band(x1, y0, x1, y1, 1, 0);
    }
    // The podium's shopfront between A and B, on the street.
    const [a, b] = [catalog.towerById.get("A"), catalog.towerById.get("B")];
    if (a && b) band(a.rect[2], a.rect[1] + 1.5, b.rect[0], b.rect[1] + 1.5, 0, -1);
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(pos, 3));
    g.setAttribute("aFade", new Float32BufferAttribute(fade, 1));
    return g;
  }, [catalog]);
  return <mesh geometry={geometry} material={material} visible={visible} renderOrder={1} frustumCulled={false} />;
}
