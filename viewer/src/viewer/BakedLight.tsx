import { useEffect } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { BAKED, bakeLightAll, loadBaked, onBakedLoad } from "./baked";
import { isRoomLit } from "./roomLight";
import type { Rect } from "./geometry";

/** Keeps the baked daylight (baked.ts) on everything lit in the scene: loads
 *  the maps, gives materials added later (trees, cars, the neighbours, roof
 *  plant) the baked sun shadows, turns the sun maps off at night and during a
 *  sun study (the sun is elsewhere then), and leaves out the tower cut open
 *  (`cut`, its plan rectangle), whose upper floors are gone. */
export function BakedLight({ night, study, cut }: { night: boolean; study: boolean; cut: Rect | null }) {
  const invalidate = useThree((s) => s.invalidate);
  const scene = useThree((s) => s.scene);
  useEffect(() => {
    if (import.meta.env.DEV) Object.assign(window, { __baked: BAKED });   // for tuning in the console
    loadBaked();
    return onBakedLoad(() => invalidate());
  }, [invalidate]);
  useEffect(() => {
    BAKED.uBakedDay.value = night || study ? 0 : 1;
    BAKED.uCutOn.value = cut ? 1 : 0;
    if (cut) BAKED.uCut.value.set(cut[0] - 0.6, cut[1] - 0.6, cut[2] + 0.6, cut[3] + 0.6);
    invalidate();
  }, [night, study, cut, invalidate]);
  // Materials arrive with the parts of the scene that load on their own; a
  // look over the scene graph before each frame is far cheaper than drawing it.
  useFrame(() => {
    if (bakeLightAll(scene, isRoomLit)) invalidate();
  });
  return null;
}
