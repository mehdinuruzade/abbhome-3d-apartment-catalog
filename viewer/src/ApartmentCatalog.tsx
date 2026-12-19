import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { setAnalyticsUrl, track, trackFilters } from "./analytics";
import { loadCatalog, refreshSales, type Catalog } from "./catalog/catalog";
import { API_URL, ENQUIRY_URL, PARENT_ORIGIN } from "./config";
import { useFavourites } from "./catalog/favourites";
import { isFiltering, matches, openFilters, type Filters } from "./catalog/filters";
import type { Apartment } from "./catalog/types";
import { roomName, setLang, useLang, useT, type Lang } from "./i18n";
import {
  balconyOf, CAMERA_PRESETS, takeSnapshot, type CameraCommands, type CameraPreset, type Finish, type Hover, type InsideMode,
  type PickKind, type PointerInfo,
} from "./viewer/shared";
import type { BuildingViewerProps } from "./viewer/BuildingViewer";
import { Breadcrumb } from "./ui/Breadcrumb";
import { CameraBar } from "./ui/CameraBar";
import { ComparePanel } from "./ui/ComparePanel";
import { DetailsPanel, floorNeighbours, sameLayoutOn } from "./ui/DetailsPanel";
import { FilterPanel } from "./ui/FilterPanel";
import { FloorPicker } from "./ui/FloorPicker";
import { prefetchModel, useModelDownload } from "./ui/Loader";
import { InsideControls, MiniPlan } from "./ui/InsidePanel";
import { Tooltip } from "./ui/Tooltip";
import { AvailabilityGrid } from "./ui/AvailabilityGrid";
import { ModuleBar, type Module } from "./ui/ModuleBar";
import { LocationMap } from "./ui/LocationMap";
import { ApplyFlow, mockUser, type CatalogUser, type PurchaseRoute } from "./ui/ApplyFlow";
import { useUrlParam } from "./useUrlParam";
import { SHOT_KEY } from "./ui/brochureKey";
import { masterplanImage, useLevels } from "./levels/renders";
import { PlanStage } from "./levels/PlanStage";
import { Boundary } from "./ui/Boundary";
import { GPU } from "./viewer/assets";
import { setAssetBase } from "./assetBase";
import { importRetry, retryBrokenImages } from "./net";

export interface ApartmentCatalogProps {
  /** Folder holding cells.json and apartments.json, with a trailing slash. */
  dataUrl?: string;
  /** The model. Default: building.glb in `dataUrl`. */
  modelUrl?: string;
  /** Folder holding the shared kit, the same for every project (trees, cars,
   *  furniture, interior textures, sky, decoder). Default: `dataUrl`. */
  sharedUrl?: string;
  /** The live data API, with a trailing slash: GET <apiUrl>apartments gives
   *  statuses and prices, POST <apiUrl>events takes analytics. null: read-only
   *  from apartments.json. */
  apiUrl?: string | null;
  /** The logged-in ABB Home user, or null when logged out. Leave it out only
   *  in the standalone demo, where a mock login stands in. */
  user?: CatalogUser | null;
  /** Apply was pressed while logged out: show the site's login. Once the
   *  visitor is in, pass `user` and the Apply flow carries on where it was. */
  onLoginRequired?: (apt: Apartment) => void;
  /** The application: the apartment, cash or mortgage, and the user. The
   *  host takes it from there. Leave it out to post it to `enquiryUrl`. */
  onEnquire?: (apt: Apartment, route: PurchaseRoute, user: CatalogUser) => void;
  /** Where applications go without `onEnquire` (JSON POST). Default: <apiUrl>leads when that API answers. */
  enquiryUrl?: string | null;
  /** The language, set by the host (otherwise the visitor's choice, then the browser's). */
  lang?: Lang;
  /** An apartment was opened (or closed, null) in the catalog. */
  onApartmentChange?: (apt: Apartment | null) => void;
}

export type { CatalogUser, PurchaseRoute };

retryBrokenImages();
const Brochure = lazy(importRetry(() => import("./ui/Brochure")));
// The live 3D scene (three.js, react-three-fiber, drei and src/viewer/*) is its
// own chunk, fetched only when the visitor opens 3D, while the model downloads.
const loadScene = importRetry(() => import("./viewer/BuildingViewer"));
const BuildingViewer = lazy(() => loadScene().then((m) => ({ default: m.BuildingViewer })));

/** Which build of an apartment's inside is ready: standing in a room, or the dollhouse. */
const readyKey = (id: string, m: InsideMode) => `${id}:${m === "dollhouse" ? "doll" : "walk"}`;

/** The interactive catalog: drop this into a page that gives it a size. A
 *  loading screen covers it until the model is in the scene. With
 *  `?brochure=<id>` in the address it shows that apartment's printable page. */
export function ApartmentCatalog(props: ApartmentCatalogProps) {
  useEffect(() => { if (props.lang) setLang(props.lang); }, [props.lang]);
  const brochure = useMemo(() => new URLSearchParams(location.search).get("brochure"), []);
  return brochure ? <BrochurePage {...props} id={brochure} /> : <CatalogLoader key={JSON.stringify([props.dataUrl, props.sharedUrl, props.modelUrl])} {...props} />;
}

function useCatalog(dataUrl: string, apiUrl: string | null) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setAnalyticsUrl(null);
    loadCatalog(dataUrl, apiUrl).then(
      (c) => {
        // Without an answer from the API: read-only, and no events sent into the void.
        if (c.live) setAnalyticsUrl(apiUrl);
        if (live) setCatalog(c);
      },
      (e: Error) => live && setError(e.message),
    );
    return () => { live = false; };
  }, [dataUrl, apiUrl]);
  return { catalog, error };
}

function BrochurePage({ dataUrl = "/", sharedUrl = dataUrl, apiUrl = API_URL, id }: ApartmentCatalogProps & { id: string }) {
  setAssetBase(dataUrl, sharedUrl);
  const { catalog, error } = useCatalog(dataUrl, apiUrl);
  if (error) return <div className="catalog-status">{error}</div>;
  return catalog && <Suspense fallback={null}><Brochure catalog={catalog} id={id} /></Suspense>;
}

function CatalogLoader({ dataUrl = "/", modelUrl = `${dataUrl}building.glb`, sharedUrl = dataUrl, apiUrl = API_URL,
  enquiryUrl = ENQUIRY_URL, ...host }: ApartmentCatalogProps) {
  // Before the first fetch of anything from the package, this render included.
  setAssetBase(dataUrl, sharedUrl);
  const { catalog, error } = useCatalog(dataUrl, apiUrl);
  const t = useT();
  // A device that will show 3D starts on the scene's code and the model at
  // once, alongside the apartment data, rather than after it.
  useEffect(() => {
    if (GPU === "none") return;
    void loadScene();
    prefetchModel(modelUrl);
  }, [modelUrl]);
  return (
    <div className="catalog-root">
      {catalog ? (
        <CatalogView catalog={catalog} modelUrl={modelUrl} host={host}
          api={catalog.live ? apiUrl : null} enquiryUrl={enquiryUrl ?? (catalog.live && apiUrl ? `${apiUrl}leads` : null)} />
      ) : <div className="catalog-status">{error ? t.loadError(error) : `${t.loadingData}…`}</div>}
    </div>
  );
}

/** The live 3D scene, fetched and started only when the visitor asks for it:
 *  the model downloads with a progress note over the stage. */
function Scene3D({ modelUrl, poster, ...props }: Omit<BuildingViewerProps, "onReady"> & { poster?: string | null }) {
  const t = useT();
  const model = useModelDownload(modelUrl);
  useEffect(() => void loadScene(), []);     // the scene's code downloads alongside the model
  const [ready, setReady] = useState(false);
  const onReady = useCallback(() => setReady(true), []);
  const pct = model.progress === null ? null : Math.round(model.progress * 100);
  return (
    <>
      {model.url && <Suspense fallback={null}><BuildingViewer {...props} modelUrl={model.url} onReady={onReady} /></Suspense>}
      {!ready && (
        <div className={poster ? "scene-loading with-poster" : "scene-loading"} role="status">
          {poster && <img className="scene-poster" src={poster} alt="" />}
          <span>{model.url ? t.preparing : t.loadingModel}{pct !== null && !model.url ? ` ${pct}%` : ""}</span>
          <div className={pct === null || model.url ? "loading-bar busy" : "loading-bar"}><i style={{ width: `${model.url ? 100 : pct ?? 100}%` }} /></div>
        </div>
      )}
    </>
  );
}

const TOUCH = typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches;
const TOUCH_HINT_KEY = "catalog-touch-hint";

const sameTarget = (a: Hover | null, b: Hover) =>
  !!a && a.tower === b.tower && a.floor === b.floor && (a.apt?.id ?? null) === (b.apt?.id ?? null);

/** Keys typed into a field are the field's, not the catalog's. */
const typing = (e: KeyboardEvent) => {
  const el = e.target as HTMLElement | null;
  return !!el && (el.isContentEditable || ["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName));
};

/** In an iframe on the host page (PARENT_ORIGIN set): a message to it, about an apartment. */
const inHost = PARENT_ORIGIN !== null && window.parent !== window;
function tellHost(type: "enquire" | "open", apt: Apartment) {
  window.parent.postMessage({
    type: `catalog:${type}`,
    apartment: { id: apt.id, number: apt.number, tower: apt.tower, floor: apt.floor, type: apt.type,
      area_m2: apt.area_m2, rooms: apt.room_count, status: apt.status, price: apt.price },
    link: location.href,
  }, PARENT_ORIGIN!);
}

type HostProps = Pick<ApartmentCatalogProps, "user" | "onLoginRequired" | "onEnquire" | "onApartmentChange">;

function CatalogView({ catalog, modelUrl, host, api, enquiryUrl }: {
  catalog: Catalog; modelUrl: string; host: HostProps; api: string | null; enquiryUrl: string | null;
}) {
  const { onEnquire, onLoginRequired, onApartmentChange } = host;
  const t = useT();
  const lang = useLang();
  // Live statuses and prices: fetched again when the tab comes back into view
  // and every minute; a change bumps `sales`, which everything that shows a
  // status or price depends on.
  const [sales, setSales] = useState(0);
  useEffect(() => {
    if (!api && !catalog.abb) return;
    const refresh = () => {
      if (document.visibilityState === "visible") refreshSales(catalog, api).then((changed) => changed && setSales((n) => n + 1));
    };
    const timer = setInterval(refresh, 60_000);
    addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [catalog, api]);
  useEffect(() => track("session_started"), []);
  // Applying: the apartment, and who is logged in: the host's user, or in the standalone demo a mock one.
  const [applying, setApplying] = useState<Apartment | null>(null);
  const [demoUser, setDemoUser] = useState<CatalogUser | null>(mockUser);
  const hostLogin = host.user !== undefined;
  const user = hostLogin ? host.user ?? null : demoUser;
  // What the pointer is on, where, and whether it's a tap's preview (phones).
  const [hover, setHover] = useState<Hover | null>(null);
  const [pointer, setPointer] = useState<PointerInfo | null>(null);
  const [pinned, setPinned] = useState(false);
  const [listHover, setListHover] = useState<Apartment | null>(null);
  // A tower or floor pointed at in the floor list: shown on the building like a hover there.
  const [stripHover, setStripHover] = useState<Hover | null>(null);
  const [selectedId, setSelectedId] = useUrlParam("apt");
  const [floorParam, setFloorParam] = useUrlParam("floor");
  const [towerParam, setTowerParam] = useUrlParam("tower");
  const [timeParam, setTimeParam] = useUrlParam("time");
  const [viewParam, setViewParam] = useUrlParam("view");
  const [comparing, setComparing] = useState(false);
  const [insideParam, setInsideParam] = useUrlParam("inside");
  const [finishParam, setFinishParam] = useUrlParam("finish");

  // Day or night. (The sun study is gone: the developer doesn't publish which
  // apartments get how much sun.)
  const time = timeParam === "night" ? "night" : "day";

  const open = useMemo(() => openFilters(catalog.apartments), [catalog]);
  const [filters, setFilters] = useState<Filters>(open);
  const [showStatus, setShowStatus] = useState(false);

  const selected = (selectedId && catalog.apartmentById.get(selectedId)) || null;
  // Inside the selected apartment: `?inside=dollhouse`, `balcony` or a room's index.
  const inside: InsideMode | null = GPU === "none" || !selected || !selected.rooms.length || insideParam === null ? null
    : insideParam === "dollhouse" ? "dollhouse"
      : insideParam === "balcony" ? (balconyOf(selected) >= 0 ? "balcony" : "dollhouse")
        : /^\d+$/.test(insideParam) && +insideParam < selected.rooms.length ? +insideParam : null;
  const finish: Finish = finishParam === "dark" ? "dark" : "light";
  // The catalog is the live, interactive 3D scene. Only a device that cannot
  // draw 3D at all (no WebGL 2, or software drawing) falls back to the renders
  // with outlines, so those visitors can still choose an apartment.
  const levels = useLevels();
  const can3d = GPU !== "none";
  const three = can3d || levels === null;
  const setInside = useCallback((m: InsideMode | null) => {
    setInsideParam(m === null ? null : String(m));
    setHover(null);
  }, [setInsideParam]);
  const insideRef = useRef(inside);
  insideRef.current = inside;

  // ---- the step inside, without a freeze. Building an apartment's inside
  // (geometry, pictures, shaders) is heavy on a phone: it is built hidden
  // while the apartment's panel is open, then shown at once. A step in before
  // it is ready waits for it, the button showing so, and further taps do nothing.
  const [prepareId, setPrepareId] = useState<string | null>(null);
  // What is built and ready: "<apartment id>:walk" (standing in a room) or ":doll" (the dollhouse).
  const [readyId, setReadyId] = useState<string | null>(null);
  const [opening, setOpening] = useState<{ id: string; mode: InsideMode } | null>(null);
  useEffect(() => {
    if (!selected || !selected.rooms.length || GPU === "none") return;
    if (inside !== null) { setPrepareId(selected.id); return; }       // kept ready to step back in
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData) return;
    // Once the camera has settled on the apartment and the visitor is reading.
    const id = setTimeout(() => setPrepareId(selected.id), 1200);
    return () => clearTimeout(id);
  }, [selected?.id, inside !== null]);
  const onInsideReady = useCallback((id: string, walk: boolean) => setReadyId(`${id}:${walk ? "walk" : "doll"}`), []);
  const enterInside = useCallback((apt: Apartment, m: InsideMode) => {
    // Nothing is built ahead without a graphics card: step straight in, as before.
    if (insideRef.current !== null || GPU === "none" || readyId === readyKey(apt.id, m)) {
      setOpening(null);                          // any step still waiting gives way to this one
      setInside(m);
    } else setOpening((o) => o ?? { id: apt.id, mode: m });
  }, [readyId, setInside]);
  useEffect(() => {
    if (!opening) return;
    if (selected?.id !== opening.id) { setOpening(null); return; }
    const go = () => { setOpening(null); setInside(opening.mode); };
    if (readyId === readyKey(opening.id, opening.mode)) { go(); return; }
    const id = setTimeout(go, 12000);            // never stuck: past this, step in as before
    return () => clearTimeout(id);
  }, [opening, readyId, selected?.id, setInside]);
  const prepareInside: InsideMode | null = !selected || inside !== null || GPU === "none" ? null
    : opening?.id === selected.id ? opening.mode : prepareId === selected.id ? "dollhouse" : null;
  // Nothing built hidden (and nothing shown): nothing is ready.
  const warmGone = prepareInside === null && inside === null;
  useEffect(() => { if (warmGone) setReadyId(null); }, [warmGone]);
  // The tower in focus; a floor view needs one (the selected apartment's, else tower A).
  const tower = selected?.tower ?? (catalog.towerById.has(towerParam ?? "") ? towerParam
    : floorParam ? catalog.towers[0].id : null);
  const level = catalog.floors.find((f) => String(f.floor) === floorParam) ?? null;
  const floor = tower !== null && level ? selected?.floor ?? level.floor : null;
  const sorted = useMemo(() => [...catalog.apartments].sort((a, b) =>
    a.tower.localeCompare(b.tower) || a.floor - b.floor || a.number.localeCompare(b.number)), [catalog]);
  const matching = useMemo(() => sorted.filter((a) => matches(a, filters)), [sorted, filters, sales]);
  const filtering = isFiltering(filters, open);
  const highlighted = filtering || showStatus ? matching : null;
  const favourites = useFavourites();
  const saved = useMemo(() => favourites.flatMap((id) => catalog.apartmentById.get(id) ?? []), [catalog, favourites]);
  const preset = (CAMERA_PRESETS as string[]).includes(viewParam ?? "") ? viewParam as CameraPreset : null;
  // The availability grid (opened to pick an apartment to look inside, or not), and the Location module.
  const [grid, setGrid] = useState<null | "browse" | "inside">(null);
  const [locating, setLocating] = useState(false);
  // A step inside still waiting is called off when the visitor turns to
  // something else meanwhile (the floor, another tower, the map, the grid, the
  // Apply flow, a comparison): it would otherwise pull them in later. Turning
  // the camera is not something else (it only clears a camera preset).
  const elsewhere = `${floorParam}|${towerParam}|${locating}|${grid}|${applying?.id ?? ""}|${comparing}`;
  const askedFrom = useRef<string | null>(null);
  useEffect(() => {
    if (!opening) { askedFrom.current = null; return; }
    if (askedFrom.current === null) askedFrom.current = elsewhere;     // as it stood when the step was asked for
    else if (askedFrom.current !== elsewhere) setOpening(null);
  }, [opening, elsewhere]);

  // ---- sales: enquiries, the brochure, and what the visitor does (analytics)
  // Apply: in an iframe the host page takes over at once; otherwise the Apply
  // flow (login, cash or mortgage) runs here and hands the result to
  // onEnquire, or posts it to enquiryUrl. With neither, no button.
  const enquire = inHost && !onEnquire
    ? (apt: Apartment) => { track("enquiry_started", apt.id, "host"); tellHost("enquire", apt); }
    : onEnquire || enquiryUrl ? (apt: Apartment) => setApplying(apt) : undefined;
  const submitApplication = useCallback(async (apt: Apartment, route: PurchaseRoute, who: CatalogUser) => {
    if (onEnquire) {
      onEnquire(apt, route, who);
      return true;
    }
    try {
      const res = await fetch(enquiryUrl!, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apartment: apt.id, route, user: { id: who.id, name: who.name }, link: location.href, lang }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }, [onEnquire, enquiryUrl, lang]);
  const openBrochure = useCallback((apt: Apartment) => {
    // Open the tab at once (a pop-up blocker allows it only straight from the
    // click), then hand it a picture of the current view and the address.
    const tab = window.open("", "_blank");
    track("brochure_opened", apt.id);
    (three ? takeSnapshot() : Promise.resolve(null)).then((url) => {
      try { localStorage.setItem(SHOT_KEY, JSON.stringify({ id: apt.id, url })); } catch { /* too big or blocked */ }
      const u = new URL(location.href);
      for (const k of ["inside", "view", "study"]) u.searchParams.delete(k);
      u.searchParams.set("brochure", apt.id);
      u.searchParams.set("lang", lang);
      if (tab) tab.location.href = u.toString();
      else location.href = u.toString();
    });
  }, [lang, three]);
  const changeFilters = useCallback((f: Filters) => {
    setFilters(f);
    trackFilters((Object.keys(f) as (keyof Filters)[]).filter((k) => f[k] !== open[k]).join(","));
  }, [open]);
  useEffect(() => {
    onApartmentChange?.(selected);
    if (!selected) return;
    track("apartment_opened", selected.id);
    if (inHost) tellHost("open", selected);
  }, [selected?.id]);
  useEffect(() => { if (inside !== null && selected) track("inside_opened", selected.id, String(inside)); }, [inside === null, selected?.id]);
  const floorsWithFlats = useMemo(() => {
    const set = new Set<string>();
    for (const a of catalog.apartments) set.add(`${a.tower}${a.floor}`);
    return set;
  }, [catalog]);

  // ---- moving between levels: complex, tower, floor, apartment
  const floorRef = useRef(floor);
  floorRef.current = floor;
  const select = useCallback((apt: Apartment) => {
    setSelectedId(apt.id);
    setTowerParam(apt.tower);
    if (floorRef.current !== null) setFloorParam(String(apt.floor));   // floor view follows to its floor
    setListHover(null);
    setInsideParam(null);
  }, [setSelectedId, setTowerParam, setFloorParam, setInsideParam]);
  const focusTower = useCallback((id: string | null) => {
    setInsideParam(null);
    setSelectedId(null);
    setTowerParam(id);
    setFloorParam(null);
  }, [setSelectedId, setTowerParam, setFloorParam, setInsideParam]);
  const showFloor = useCallback((n: number | null, id?: string) => {
    setInsideParam(null);
    if (id) setTowerParam(id);
    setFloorParam(n === null ? null : String(n));
  }, [setTowerParam, setFloorParam, setInsideParam]);
  const pickFloor = useCallback((n: number | null) => {
    if (selected && selected.floor !== n) setSelectedId(null);
    showFloor(n);
  }, [selected, setSelectedId, showFloor]);
  const back = useCallback(() => {
    if (inside !== null) setInside(inside === "dollhouse" ? null : "dollhouse");
    else if (selected) setSelectedId(null);
    else if (floor !== null) setFloorParam(null);
    else if (tower !== null) focusTower(null);
  }, [inside, setInside, selected, floor, tower, setSelectedId, setFloorParam, focusTower]);
  // The host page can open an apartment without reloading the 3D: postMessage
  // { type: "catalog:show", id: "B-F07-2A" } from PARENT_ORIGIN (others are ignored).
  useEffect(() => {
    if (!inHost) return;
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== PARENT_ORIGIN || e.data?.type !== "catalog:show") return;
      const apt = catalog.apartmentById.get(String(e.data.id));
      if (apt) select(apt);
    };
    addEventListener("message", onMessage);
    return () => removeEventListener("message", onMessage);
  }, [catalog, select]);

  // ---- hover and picks in the scene
  const pinnedRef = useRef(false);
  pinnedRef.current = pinned;
  const hoverRef = useRef<Hover | null>(null);
  hoverRef.current = hover;
  const [touchHint, setTouchHint] = useState(() => {
    try { return TOUCH && !localStorage.getItem(TOUCH_HINT_KEY); } catch { return false; }
  });
  const dismissTouchHint = useCallback(() => {
    setTouchHint(false);
    try { localStorage.setItem(TOUCH_HINT_KEY, "1"); } catch { /* storage blocked */ }
  }, []);
  const onHover = useCallback((h: Hover | null, p: PointerInfo | null) => {
    setPinned(false);
    setHover(h);
    setPointer(p);
  }, []);
  const openTarget = useCallback((h: Hover, kind: PickKind) => {
    if (h.floor === null) focusTower(h.tower);
    else if (kind === "double") {
      if (h.apt) select(h.apt);
      if (floorsWithFlats.has(`${h.tower}${h.floor}`)) showFloor(h.floor, h.tower);
    } else if (h.apt) select(h.apt);
  }, [focusTower, select, showFloor, floorsWithFlats]);
  const onPick = useCallback((h: Hover, kind: PickKind, p: PointerInfo, touch: boolean) => {
    // Tapping a tower or a labelled floor plan opens it directly. The small
    // targets on a façade still get a preview to confirm the apartment.
    if (touch && h.floor !== null && floor === null && !(pinnedRef.current && sameTarget(hoverRef.current, h))) {
      setHover(h);
      setPointer(p);
      setPinned(true);
      return;
    }
    setPinned(false);
    setHover(null);
    openTarget(h, kind);
  }, [floor, openTarget]);
  useEffect(() => {
    setPinned(false);
    setHover(null);
  }, [tower, floor, selected?.id, locating, grid]);
  const closeTip = () => {
    setPinned(false);
    setHover(null);
  };

  // ---- the camera
  const [reset, setReset] = useState(0);
  const [north, setNorth] = useState(0);
  const needle = useRef<SVGGElement>(null);
  const marker = useRef<SVGGElement>(null);
  useEffect(() => {
    if (!touchHint || tower || locating || grid) return;
    const events = ["pointerdown", "wheel", "keydown"] as const;
    events.forEach((e) => addEventListener(e, dismissTouchHint, { once: true, passive: true }));
    return () => events.forEach((e) => removeEventListener(e, dismissTouchHint));
  }, [touchHint, dismissTouchHint, tower, locating, grid]);
  // Moving the camera by hand leaves the preset's view, so a copied link no longer claims it.
  const onUserMove = useCallback(() => setViewParam(null), [setViewParam]);
  const camera: CameraCommands = useMemo(() => ({
    preset, reset, north, needle, onUserMove, marker,
    autoRotate: false,          // nothing moves by itself: the scene is drawn only when the view changes
  }), [preset, reset, north, onUserMove]);

  // ---- the keyboard: Escape steps back; arrows step floors and apartments.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (applying || typing(e) || e.altKey || e.ctrlKey || e.metaKey || comparing || grid) return;
      if (locating) {
        if (e.key === "Escape") setLocating(false);
        return;
      }
      if (e.key === "Escape") {
        if (pinnedRef.current) closeTip();
        else back();
        return;
      }
      const dir = { ArrowUp: 1, ArrowDown: -1, ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (dir === undefined || insideRef.current !== null) return;
      const vertical = e.key === "ArrowUp" || e.key === "ArrowDown";
      e.preventDefault();
      if (vertical) {
        if (selected) {
          const other = sameLayoutOn(catalog, selected, selected.floor + dir);
          if (other) select(other);
        } else if (tower !== null) {
          const floors = catalog.floors.map((f) => f.floor).filter((n) => floorsWithFlats.has(`${tower}${n}`));
          const next = floor === null ? (dir > 0 ? floors[0] : floors[floors.length - 1]) : floor + dir;
          if (floors.includes(next)) showFloor(next);
        }
      } else if (selected) {
        const { prev, next } = floorNeighbours(catalog, selected);
        select(dir > 0 ? next : prev);
      } else if (floor !== null && tower !== null) {
        const here = sorted.filter((a) => a.tower === tower && a.floor === floor);
        if (here.length) select(dir > 0 ? here[0] : here[here.length - 1]);
      } else {
        const ids = catalog.towers.map((x) => x.id);
        const i = tower === null ? (dir > 0 ? -1 : ids.length) : ids.indexOf(tower);
        focusTower(ids[(i + dir + ids.length) % ids.length]);
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [catalog, sorted, selected, floor, tower, back, select, showFloor, focusTower, floorsWithFlats, comparing, grid, locating, applying]);

  // ---- counts for the strip and the tooltip
  const counted = useMemo(() => (filtering ? matching : catalog.apartments.filter((a) => a.status === "available")),
    [filtering, matching, catalog, sales]);
  const availableIn = useCallback((h: Hover) => {
    const list = catalog.apartments.filter((a) => a.tower === h.tower && (h.floor === null || a.floor === h.floor));
    if (h.floor !== null && list.length === 0) return null;
    return list.filter((a) => a.status === "available").length;
  }, [catalog]);
  const sceneHover = useMemo(
    () => (listHover ? { tower: listHover.tower, floor: listHover.floor, apt: listHover } : stripHover ?? hover),
    [listHover, stripHover, hover]);
  const previewStrip = useCallback((id: string | null, n: number | null) =>
    setStripHover(id === null ? null : { tower: id, floor: n, apt: null }), []);
  // A tap on a phone has no pointer leaving afterwards: the preview ends with the move it made.
  useEffect(() => setStripHover(null), [tower, floor]);

  const level3 = selected ? "apartment" : floor !== null ? "floor" : tower !== null ? "tower" : "complex";
  const hint = inside === "balcony" ? t.hintBalcony : inside !== null ? (inside === "dollhouse" ? t.hintDollhouse : t.hintWalk)
    : level3 === "complex" ? t.hintComplex : level3 === "tower" ? t.hintTower : level3 === "floor" ? t.hintFloor : null;
  const insideLabel = inside === null || !selected ? null : inside === "dollhouse" ? t.inside
    : inside === "balcony" ? t.balconyView : roomName(selected.rooms[inside], t);
  const onInsideRoom = useCallback((i: number) => {
    const apt = insideRef.current !== null && selected;
    if (apt) setInside(apt.rooms[i].kind === "balcony" ? "balcony" : i);
  }, [selected, setInside]);
  // ---- the module menu
  const leaveLocation = () => setLocating(false);
  const activeModule: Module = grid === "inside" ? "inside" : grid ? "grid" : locating ? "location" : inside !== null ? "inside" : "building";
  const onModule = (m: Module) => {
    setGrid(null);
    if (m !== "location") leaveLocation();
    if (m === "building") {
      focusTower(null);
      setViewParam(null);
      setReset((n) => n + 1);
    } else if (m === "grid") {
      setGrid("browse");
    } else if (m === "inside") {
      // Into the open apartment; without one, the grid to choose it from.
      if (selected && selected.rooms.length) enterInside(selected, inside ?? "dollhouse");
      else setGrid("inside");
    } else {
      setInside(null);
      setLocating(true);
    }
  };
  const openFromGrid = (apt: Apartment) => {
    const toInside = grid === "inside";
    setGrid(null);
    leaveLocation();
    select(apt);
    if (toInside && apt.rooms.length) enterInside(apt, "dollhouse");
  };
  // A balcony floor change selects a real catalog entry, including its
  // status and URL. Never move to a different layout to fill a missing floor.
  const balconies = useMemo(() => inside === "balcony" && selected
    ? sorted.filter((a) => a.tower === selected.tower && a.type === selected.type && balconyOf(a) >= 0)
    : [], [inside, selected, sorted]);
  const matchingIds = useMemo(() => (filtering ? new Set(matching.map((a) => a.id)) : null), [filtering, matching]);

  return (
    <div className={["catalog", three && "three-on", selected && inside === null && "details-open", inside !== null && "inside-on", inside === "balcony" && "balcony-on", locating && "locating"]
      .filter(Boolean).join(" ")}>
      {three ? (
        // If the 3D scene fails (a file that did not arrive), try again, then offer the plans instead of a blank page.
        <Boundary retries={1} fallback={(retry) => (
          <>
            {levels && (
              <PlanStage catalog={catalog} levels={levels} tower={tower} floor={floor} selected={selected} hover={sceneHover}
                highlighted={highlighted} onHover={onHover} onTower={(id) => { closeTip(); focusTower(id); }}
                onFloor={(n, id) => { closeTip(); showFloor(n, id); }} onApartment={(apt) => { closeTip(); select(apt); }} />
            )}
            <div className="panel scene-failed" role="alert">
              <span>{t.sceneFailed}</span>
              <button className="primary" onClick={retry}>{t.tryAgain}</button>
            </div>
          </>
        )}>
        <Scene3D
          catalog={catalog} modelUrl={modelUrl} hover={sceneHover} selected={selected}
          highlighted={highlighted} tower={tower} floor={floor} time={time} onHover={onHover} onPick={onPick}
          sunStudy={null} onTower={focusTower} camera={camera}
          inside={inside} finish={finish} onInsideRoom={onInsideRoom} salesVersion={sales}
          prepareInside={prepareInside} onInsideReady={onInsideReady}
          poster={levels && inside === null ? masterplanImage() : null}
        />
        </Boundary>
      ) : levels ? (
        <PlanStage catalog={catalog} levels={levels} tower={tower} floor={floor} selected={selected} hover={sceneHover}
          highlighted={highlighted} onHover={onHover} onTower={(id) => { closeTip(); focusTower(id); }}
          onFloor={(n, id) => { closeTip(); showFloor(n, id); }} onApartment={(apt) => { closeTip(); select(apt); }} />
      ) : null}
      <Breadcrumb
        tower={tower} floor={floor} selected={selected} onBack={back} legend={highlighted !== null && inside === null}
        inside={insideLabel} onApartment={() => setInside(null)}
        onComplex={() => focusTower(null)} onTower={focusTower}
        onFloor={(n, id) => { setSelectedId(null); showFloor(n, id); }}
      />
      <FilterPanel
        catalog={catalog} apartments={catalog.apartments} matching={matching} filters={filters} open={open} onChange={changeFilters}
        showStatus={showStatus} onShowStatus={setShowStatus} saved={saved} onCompare={() => setComparing(true)}
        onShowResults={() => {
          closeTip();
          setListHover(null);
          focusTower(filters.tower);
          setViewParam(null);
          setReset((n) => n + 1);
        }}
        onHoverApartment={setListHover} onSelect={select} selectedId={selected?.id ?? null}
        fold={inside !== null || (!!selected && innerWidth <= 1180)}
      />
      {inside !== "balcony" && <FloorPicker
        catalog={catalog} tower={tower} onTower={focusTower} floor={floor} onChange={pickFloor}
        openFloor={selected && selected.tower === tower ? selected.floor : null}
        counted={counted} countText={filtering ? t.matching : t.available} onPreview={previewStrip}
      />}
      {three && <CameraBar preset={preset} onPreset={(p) => setViewParam(p)} floorView={floor !== null}
        night={time === "night"} onNight={(on) => setTimeParam(on ? "night" : null)}
        onReset={() => { setViewParam(null); setReset((n) => n + 1); }} onNorth={() => setNorth((n) => n + 1)} needle={needle}>
        {inside !== null && selected ? (
          <InsideControls apt={selected} balconies={balconies}
            onBalconyChange={(apt) => { select(apt); setInside("balcony"); }}
            night={time === "night"} toggleNight={() => setTimeParam(time === "night" ? null : "night")}
            mode={inside} onMode={setInside} onReset={() => setReset((n) => n + 1)} finish={finish}
            onFinish={(f) => setFinishParam(f === "dark" ? "dark" : null)} onLeave={() => setInside(null)} />
        ) : null}
      </CameraBar>}
      {inside === "balcony" && (
        <div className="balcony-note">{t.simulatedView} · <a href="https://www.openstreetmap.org/copyright"
          target="_blank" rel="noreferrer">© OpenStreetMap</a></div>
      )}
      {inside !== null && selected && (
        <MiniPlan catalog={catalog} apt={selected} mode={inside} finish={finish} onRoom={onInsideRoom} marker={marker} />
      )}
      {selected && inside === null && (
        <DetailsPanel
          catalog={catalog} apt={selected} inFloorView={!three || (floor === selected.floor && tower === selected.tower)}
          onClose={() => setSelectedId(null)} onShowFloor={three ? showFloor : () => focusTower(selected.tower)} onEnquire={enquire} onSelect={select}
          onInside={can3d ? (m) => enterInside(selected, m) : undefined} opening={opening?.id === selected.id ? opening.mode : null}
          onBrochure={openBrochure}
        />
      )}
      {applying && (
        <ApplyFlow apt={applying} user={user} onMockUser={setDemoUser} closeWhenSent={!!onEnquire}
          onLoginRequired={hostLogin ? (apt) => onLoginRequired?.(apt) : undefined}
          onSubmit={(route, who) => submitApplication(applying, route, who)} onClose={() => setApplying(null)} />
      )}
      {comparing && (
        <ComparePanel catalog={catalog} apartments={saved} onClose={() => setComparing(false)}
          onSelect={(a) => { setComparing(false); select(a); }} />
      )}
      {hover && pointer && !listHover && (
        <Tooltip catalog={catalog} hover={hover} x={pointer.x} y={pointer.y} available={availableIn(hover)} pinned={pinned}
          onOpen={() => { closeTip(); openTarget(hover, "click"); }}
          onOpenFloor={() => { closeTip(); if (hover.floor !== null) showFloor(hover.floor, hover.tower); }} />
      )}
      <ModuleBar can3d={can3d} active={activeModule} onModule={onModule} />
      {locating && <LocationMap catalog={catalog} onClose={leaveLocation} />}
      {grid && (
        <AvailabilityGrid catalog={catalog} matching={matchingIds} selectedId={selected?.id ?? null} forInside={grid === "inside"}
          tower={selected?.tower ?? tower}
          onOpen={openFromGrid} onClose={() => setGrid(null)} />
      )}
      {three && hint && !TOUCH && !locating && <p className="hint">{hint}</p>}
      {three && touchHint && !tower && inside === null && !locating && !selected && !grid && (
        <div className="panel touch-hint" role="note">
          <p>{t.touchHint}</p>
          <button onClick={dismissTouchHint}>{t.gotIt}</button>
        </div>
      )}
    </div>
  );
}
