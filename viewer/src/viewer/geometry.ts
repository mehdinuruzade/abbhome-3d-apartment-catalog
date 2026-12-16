import { BufferGeometry, Float32BufferAttribute, InstancedMesh, Matrix4 } from "three";

import { TOUCH, type Box } from "./shapes";

export * from "./shapes";

/** A translucent-highlight mesh for groups of cells, one group per apartment:
 *  every box face except those a cell shares with another cell of its own group,
 *  so the highlight reads as one volume with no seams inside. Building coordinates. */
export function shellGeometry(groups: { box: Box }[][]): BufferGeometry {
  const positions: number[] = [];
  for (const group of groups) {
    for (const cell of group) {
      for (let axis = 0; axis < 3; axis++) {
        for (const side of [0, 1] as const) {
          if (!sharedFace(cell.box, group, axis, side)) pushFace(positions, cell.box, axis, side);
        }
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  return geometry;
}

function sharedFace(box: Box, group: { box: Box }[], axis: number, side: 0 | 1): boolean {
  const plane = box[axis + 3 * side];
  return group.some(({ box: other }) => {
    if (other === box || Math.abs(other[axis + 3 * (1 - side)] - plane) > TOUCH) return false;
    return [0, 1, 2].every((a) => a === axis || overlap(box, other, a) > 0.9 * (box[a + 3] - box[a]));
  });
}

const overlap = (a: Box, b: Box, axis: number) =>
  Math.min(a[axis + 3], b[axis + 3]) - Math.max(a[axis], b[axis]);

function pushFace(out: number[], box: Box, axis: number, side: 0 | 1) {
  // (u, v) span the face; (axis, u, v) is right-handed, so this corner order
  // winds counter-clockwise seen from outside the +axis face.
  const u = (axis + 1) % 3;
  const v = (axis + 2) % 3;
  const corners: [number, number][] = [
    [box[u], box[v]], [box[u + 3], box[v]], [box[u + 3], box[v + 3]], [box[u], box[v + 3]],
  ];
  if (side === 0) corners.reverse();
  const points = corners.map(([cu, cv]) => {
    const p = [0, 0, 0];
    p[axis] = box[axis + 3 * side];
    p[u] = cu;
    p[v] = cv;
    return p;
  });
  for (const i of [0, 1, 2, 0, 2, 3]) out.push(...points[i]);
}

/** Positions one unit-box instance per entry of `boxes`. */
export function placeBoxes(mesh: InstancedMesh, boxes: Box[]) {
  const m = new Matrix4();
  boxes.forEach(([x0, y0, z0, x1, y1, z1], i) => {
    m.makeScale(x1 - x0, y1 - y0, z1 - z0).setPosition((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    mesh.setMatrixAt(i, m);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
}
