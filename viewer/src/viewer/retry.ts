import { FileLoader, ImageBitmapLoader, ImageLoader } from "three";
import { RETRY_DELAYS } from "../net";

// three's own loaders (models, the Draco decoder, every texture) with the same
// retries as fetchRetry (../net.ts): a load that fails is started again a
// little later, up to RETRY_DELAYS.length times, before its onError is called.
// Imported for its effect, before anything loads (gltf.ts, BuildingViewer.tsx).

type Load = (url: string, onLoad?: (data: never) => void, onProgress?: (e: ProgressEvent) => void, onError?: (err: unknown) => void) => unknown;

function withRetries(proto: { load: Load }) {
  const load = proto.load;
  if ((load as { retries?: boolean }).retries) return;
  const patched: Load = function (this: unknown, url, onLoad, onProgress, onError) {
    let attempt = 0;
    const start = (): unknown => load.call(this, url, onLoad, onProgress, (err) => {
      if (attempt < RETRY_DELAYS.length && !url.startsWith("data:")) setTimeout(start, RETRY_DELAYS[attempt++]);
      else onError?.(err);
    });
    return start();
  };
  (patched as { retries?: boolean }).retries = true;
  proto.load = patched;
}

for (const loader of [FileLoader, ImageLoader, ImageBitmapLoader]) withRetries(loader.prototype as unknown as { load: Load });
