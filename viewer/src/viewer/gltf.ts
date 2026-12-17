import "./retry";             // three's loaders try a dropped request again (before anything loads)
import { shared } from "../assetBase";
import { useGLTF as useDreiGLTF } from "@react-three/drei";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";

// Every model goes through here: the meshes are Draco-compressed, and the
// decoder (three's own, copied to web/draco/) is served by the site itself,
// not fetched from a CDN. It starts downloading as soon as the 3D code runs,
// alongside the building model, rather than once the model has arrived.

const draco = new DRACOLoader().setDecoderPath(shared("draco/"));
draco.preload();

type Extend = NonNullable<Parameters<typeof useDreiGLTF>[3]>;
const extend: Extend = (loader) => loader.setDRACOLoader(draco as unknown as Parameters<typeof loader.setDRACOLoader>[0]);

/** drei's useGLTF with this site's Draco decoder (a second argument, as drei
 *  takes, is ignored: Draco is always on). */
export function useGLTF(path: string, _draco?: boolean) {
  return useDreiGLTF(path, false, true, extend);
}
useGLTF.preload = (path: string) => useDreiGLTF.preload(path, false, true, extend);
/** Forget a model (after its download failed), so the next use fetches it again. */
useGLTF.clear = (path: string) => useDreiGLTF.clear(path);
