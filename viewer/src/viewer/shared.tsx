import type { ReactNode, RefObject } from "react";
import type { Apartment, LandmarkKind, RoomKind } from "../catalog/types";

// What the catalog's interface needs from the 3D scene without loading it:
// types, names and small helpers, free of three.js. The scene itself
// (BuildingViewer and everything under it) is fetched only when the visitor
// opens 3D; the modules it comes from re-export these, so either import works.

export interface PointerInfo {
  x: number;
  y: number;
}

/** What the pointer is on: a whole tower (complex view, or another tower than
 *  the focused one), or a floor of the focused tower and the apartment there
 *  (null over the core or the shops). */
export interface Hover {
  tower: string;
  floor: number | null;
  apt: Apartment | null;
}

export type PickKind = "click" | "double";

/** Camera views on the buttons under the scene (and `?view=` in the address bar). */
export type CameraPreset = "front" | "back" | "top" | "courtyard";
export const CAMERA_PRESETS: CameraPreset[] = ["front", "back", "top", "courtyard"];

/** Requests from the camera buttons; each counter goes up once per press. */
export interface CameraCommands {
  preset: CameraPreset | null;
  reset: number;
  north: number;
  /** Slow turn round the complex until the visitor first touches anything. */
  autoRotate: boolean;
  /** The compass needle, turned every frame to point north on screen. */
  needle: RefObject<SVGGElement>;
  /** The visitor moved the camera by hand. */
  onUserMove: () => void;
  /** The mini plan's "you are here" marker, moved every frame while standing in the apartment. */
  marker: RefObject<SVGGElement>;
}

/** The inside view: the dollhouse, a room (its index) or the balcony. */
export type InsideMode = "dollhouse" | "balcony" | number;

export const balconyOf = (apt: Apartment) => apt.rooms.findIndex((r) => r.kind === "balcony");

export type Finish = "light" | "dark";

/** Floor colours of the dark package (the light one is ROOM_FILL): walnut, slate, dark ceramic. */
export const DARK_FLOORS: Record<RoomKind, string> = {
  living: "#7a5a3f", bedroom: "#83634a", hall: "#6e523b", kitchen: "#5f5c57", bathroom: "#6b7073", balcony: "#8a7a62",
};

export const LANDMARK_COLOUR: Record<LandmarkKind, string> = {
  park: "#23743d", school: "#d18f00", kindergarten: "#d9487f", mall: "#7247c9", government: "#1d7a58",
};

export const LANDMARK_ICON: Record<LandmarkKind, ReactNode> = {
  park: <path d="M12 1 5 10h3l-5 6h3l-3 3h8v4h2v-4h8l-3-3h3l-5-6h3z" />,
  school: <path d="M12 4 2 9l10 5 8-4v6h2V9L12 4zm-6 8.2V16c0 1.7 2.7 3 6 3s6-1.3 6-3v-3.8l-6 3-6-3z" />,
  kindergarten: <path d="M12 3a3 3 0 1 1 0 6 3 3 0 0 1 0-6zm-5 7h10l-1.5 5H14l-.6 6h-2.8l-.6-6H8.5L7 10z" />,
  mall: <path d="M7 7V6a5 5 0 0 1 10 0v1h3l-1 14H5L4 7h3zm2 0h6V6a3 3 0 0 0-6 0v1z" />,
  government: <path d="M12 2 2 7v2h20V7L12 2zM4 10v8h3v-8H4zm6.5 0v8h3v-8h-3zM17 10v8h3v-8h-3zM2 20v2h20v-2H2z" />,
};

// The brochure's picture of the scene: asked for here, taken by <Snapshot/> in
// the scene's next frame (Snapshot.tsx).
export const snapshotRequest: {
  wanted: ((url: string | null) => void) | null;
  redraw: (() => void) | null;     // the scene draws on demand: ask for the frame the picture is taken in
} = { wanted: null, redraw: null };

/** The current view as a JPEG data URL (null if the scene isn't running). */
export function takeSnapshot(): Promise<string | null> {
  return new Promise((resolve) => {
    snapshotRequest.wanted = resolve;
    snapshotRequest.redraw?.();
    setTimeout(() => {
      if (snapshotRequest.wanted === resolve) {
        snapshotRequest.wanted = null;
        resolve(null);
      }
    }, 3000);
  });
}
