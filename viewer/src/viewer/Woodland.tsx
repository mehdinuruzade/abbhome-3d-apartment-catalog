import { useLayoutEffect, useMemo, useRef } from "react";
import {
  BufferGeometry, Color, DoubleSide, Float32BufferAttribute, InstancedMesh, Matrix4,
  MeshStandardMaterial, type Texture, Vector3,
} from "three";
import type { Dressing, Landmark } from "../catalog/types";
import { distanceToSegment, insidePolygon, type Pt } from "./shapes";
import { LOW_POWER } from "./assets";

// Distant woodland shares the scanned leaf atlas. Three intersecting foliage
// cards and a tapered trunk read as a pine even from the upper floors.
function pineGeometry() {
  const positions: number[] = [], uv: number[] = [], colors: number[] = [];
  const ids: number[] = [];
  for (let i = 0; i < 3; i++) {
    const a = i * Math.PI / 3, c = Math.cos(a), s = Math.sin(a);
    const base = positions.length / 3;
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      const x = u - 0.5, y = (v - 0.5) * (i === 2 ? 0.95 : 0.28);
      positions.push(c * x - s * y, s * x + c * y, i === 2 ? 0.72 + 0.12 * v : 0.28 + 0.72 * v);
      uv.push((i + u) / 4, (3 - v) / 4);
      const k = i === 2 ? 1 : 0.46 + v * 0.8;
      colors.push(k, k, k);
    }
    ids.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  for (const [dx, dy] of [[0.032, 0], [0, 0.032]]) {
    const base = positions.length / 3;
    positions.push(-dx, -dy, 0, dx, dy, 0, 0, 0, 0.78);
    for (let i = 0; i < 3; i++) {
      uv.push(-1, 0); // solid bark
      colors.push(0.12, 0.074, 0.043);
    }
    ids.push(base, base + 1, base + 2);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(positions, 3));
  g.setAttribute("color", new Float32BufferAttribute(colors, 3));
  g.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  g.setIndex(ids);
  g.computeVertexNormals();
  return g;
}

function pineMaterial(atlas: Texture) {
  const mat = new MeshStandardMaterial({ map: atlas, alphaTest: 0.32, side: DoubleSide, vertexColors: true, roughness: 1 });
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", `
      vec4 leaves = texture2D(map, vMapUv);
      if (vMapUv.x >= 0.0) diffuseColor *= vec4(leaves.rgb * vec3(1.24, 1.48, 1.29), leaves.a * 1.7);
    `);
  };
  return mat;
}

function grove(park: Landmark, existing: Dressing["trees"]) {
  const bounds = park.grounds!;
  const xs = bounds.map(p => p[0]), ys = bounds.map(p => p[1]);
  const minX = Math.min(...xs), minY = Math.min(...ys), maxX = Math.max(...xs), maxY = Math.max(...ys);
  const paths = (park.paths ?? []).flatMap(({ width, points }) =>
    points.slice(1).map((b, i) => ({ a: points[i], b, width })));
  const nearby = existing.filter(([x, y]) => x >= minX - 5 && y >= minY - 5 && x <= maxX + 5 && y <= maxY + 5);
  // Reproducible stands and clearings. Keep a gap along each track and
  // wherever the original site already has a detailed tree.
  let seed = 154661609;
  const rand = () => (seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296;
  const trees = [];
  const step = Math.max(LOW_POWER ? 16 : 13, Math.sqrt((maxX - minX) * (maxY - minY) / 4500));
  for (let u = minX; u < maxX; u += step) for (let v = minY; v < maxY; v += step) {
    const x = u + rand() * step, y = v + rand() * step;
    if (!insidePolygon(x, y, bounds)) continue;
    if (Math.sin(x / 32) + Math.cos(y / 43) + rand() < -0.83 || rand() < 0.12) continue;
    if (paths.some(({ a, b, width }) => distanceToSegment(x, y, a, b) < width / 2 + 4)) continue;
    if (nearby.some(([a, b]) => (x - a) ** 2 + (y - b) ** 2 < 36)) continue;
    const h = 8 + 6 * rand(), w = h * (0.65 + 0.35 * rand());
    trees.push({ x, y, w, h, turn: rand() * Math.PI, shade: 0.68 + 0.54 * rand() });
  }

  // One static mesh for the paths and soft contact shade under the crowns.
  const pos: number[] = [], rgba: number[] = [], ids: number[] = [];
  const vertex = (x: number, y: number, z: number, color: Color, alpha: number) => {
    pos.push(x, y, z);
    rgba.push(color.r, color.g, color.b, alpha);
  };
  const shade = new Color("#142719");
  for (const { x, y, w } of trees) {
    const base = pos.length / 3;
    vertex(x, y, 0.075, shade, 0.85);
    for (let k = 0; k < 5; k++) {
      const a = k * Math.PI * 2 / 5;
      vertex(x + w * Math.cos(a), y + w * Math.sin(a), 0.075, shade, 0);
      ids.push(base, base + 1 + k, base + 1 + (k + 1) % 5);
    }
  }
  for (const { a, b, width } of paths) {
    const base = pos.length / 3;
    const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const offset: Pt = [-Math.sin(angle) * width / 2, Math.cos(angle) * width / 2];
    const earth = new Color(width < 4 ? "#bfa67c" : "#939182");
    for (const [x, y] of [a, b]) for (const side of [-1, 1]) {
      vertex(x + side * offset[0], y + side * offset[1], 0.09, earth, 0.94);
    }
    ids.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
  }
  const floor = new BufferGeometry();
  floor.setAttribute("position", new Float32BufferAttribute(pos, 3));
  floor.setAttribute("color", new Float32BufferAttribute(rgba, 4));
  floor.setIndex(ids);
  floor.computeVertexNormals();
  return { trees, floor };
}

export function Woodland({ park, existing, atlas }: { park: Landmark; existing: Dressing["trees"]; atlas: Texture }) {
  const { trees, floor } = useMemo(() => grove(park, existing), [park, existing]);
  const geometry = useMemo(pineGeometry, []);
  const material = useMemo(() => pineMaterial(atlas), [atlas]);
  const ref = useRef<InstancedMesh>(null!);
  useLayoutEffect(() => {
    const mesh = ref.current, m = new Matrix4(), scale = new Vector3(), color = new Color();
    trees.forEach(({ x, y, w, h, turn, shade }, i) => {
      mesh.setMatrixAt(i, m.makeRotationZ(turn).scale(scale.set(w, w, h)).setPosition(x, y, 0));
      mesh.setColorAt(i, color.setScalar(shade));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [trees]);
  return <>
    <instancedMesh ref={ref} args={[geometry, material, trees.length]} />
    <mesh geometry={floor}>
      <meshLambertMaterial transparent vertexColors depthWrite={false} />
    </mesh>
  </>;
}
