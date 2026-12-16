// Where the package's files are served from (trees, cars, furniture, sky,
// baked light, backdrop, plan renders, the Draco decoder). The catalog sets it
// from its `assetsUrl` (or `dataUrl`) before anything is fetched, so a
// project's package can live on any host, apart from the page showing it.

let base: string = import.meta.env.BASE_URL ?? "/";

export function setAssetBase(url: string) {
  base = url.endsWith("/") ? url : `${url}/`;
}

/** The address of one of the package's files, e.g. asset("env/sky.webp"). */
export const asset = (path: string) => base + path;
