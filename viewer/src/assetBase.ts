// Where the catalog's files are served from. Two places, so a site showing
// several projects downloads the common files once:
// - the project's package (model, data, baked light, backdrop, plan renders),
//   from the component's `dataUrl`;
// - the shared kit (trees, cars, furniture, interior textures, sky and ground
//   textures, the Draco decoder), the same for every project, from `sharedUrl`.
// The catalog sets both before anything is fetched.

const slash = (url: string) => (url.endsWith("/") ? url : `${url}/`);
let project: string = import.meta.env.BASE_URL ?? "/";
let kit: string = project;

export function setAssetBase(projectUrl: string, sharedUrl: string = projectUrl) {
  project = slash(projectUrl);
  kit = slash(sharedUrl);
}

/** The address of one of the project's files, e.g. asset("light/light.json"). */
export const asset = (path: string) => project + path;
/** The address of one of the shared kit's files, e.g. shared("env/sky.webp"). */
export const shared = (path: string) => kit + path;
