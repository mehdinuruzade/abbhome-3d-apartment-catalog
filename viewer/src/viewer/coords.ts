import { Vector3 } from "three";

/** Building coordinates (x east, y north, z up, metres) -> three.js world (y up).
 *  The exported .glb files already use this mapping; anything built from
 *  cells.json goes inside a group rotated by BUILDING_ROTATION instead. */
export const toWorld = (x: number, y: number, z: number) => new Vector3(x, z, -y);

export const BUILDING_ROTATION: [number, number, number] = [-Math.PI / 2, 0, 0];
