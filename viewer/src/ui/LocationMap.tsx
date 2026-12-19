import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Catalog } from "../catalog/catalog";
import { geoOf, type LatLon } from "../catalog/geo";
import { MAP_ATTRIBUTION, MAP_ATTRIBUTION_URL, MAP_TILES } from "../config";
import { useLang, useT } from "../i18n";
import { LANDMARK_COLOUR, LANDMARK_ICON } from "../viewer/shared";

// The Location module: a plain 2D map of the area from map tiles (OpenStreetMap
// by default, MAP_TILES in config.ts), written by hand rather than with a map
// library: square 256-pixel tiles in the Web Mercator projection, whole zoom
// levels, dragged, wheeled, pinched or buttoned. On it: the three towers'
// footprints, a pin for the complex, the landmarks, and rings for 5 and 10
// minutes on foot. Beside it (below it on phones), the landmarks as a list.

const TILE = 256;
const MIN_ZOOM = 12, MAX_ZOOM = 19;
const RINGS = [5, 10];                       // minutes on foot

/** Walking time at 80 m a minute, with a quarter more for the way round blocks. */
export const walkMinutes = (metres: number) => Math.max(1, Math.round((metres * 1.25) / 80));
/** The straight-line distance a ring of `min` minutes stands for (the inverse of walkMinutes). */
const ringMetres = (min: number) => (min * 80) / 1.25;

/** Web Mercator: [lat, lon] to world pixels at zoom z. */
function project([lat, lon]: LatLon, z: number): [number, number] {
  const n = TILE * 2 ** z, phi = (lat * Math.PI) / 180;
  return [((lon + 180) / 360) * n, ((1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2) * n];
}
const metresPerPixel = (lat: number, z: number) => (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** z;

interface View { z: number; cx: number; cy: number }   // zoom, and the world pixel at the map's centre

export function LocationMap({ catalog, onClose }: { catalog: Catalog; onClose: () => void }) {
  const t = useT();
  const lang = useLang();
  const geo = useMemo(() => geoOf(catalog), [catalog]);
  const centre = useMemo(() => geo(catalog.centre), [geo, catalog]);
  const towers = useMemo(() => catalog.towers.map((tw) => {
    const [x0, y0, x1, y1] = tw.rect;
    return { id: tw.id, corners: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map((p) => geo(p as [number, number])),
      mid: geo([(x0 + x1) / 2, (y0 + y1) / 2]) };
  }), [catalog, geo]);
  const places = useMemo(() => (catalog.landmarks?.landmarks ?? [])
    .map((l) => {
      const distance = Math.hypot(l.at[0] - catalog.centre[0], l.at[1] - catalog.centre[1]);
      return { ...l, ll: geo(l.at), boundary: l.kind === "park" ? l.grounds?.map(geo) : undefined, distance, minutes: walkMinutes(distance) };
    })
    .sort((a, b) => a.distance - b.distance), [catalog, geo]);

  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLElement>(null);
  const [size, setSize] = useState<[number, number] | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const [tiles, setTiles] = useState({ loaded: 0, failed: 0 });

  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => setSize([el.clientWidth, el.clientHeight]);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /** The part of the map the list leaves free: [top, right, bottom, left] in pixels. */
  const padding = useCallback((): [number, number, number, number] => {
    const map = box.current?.getBoundingClientRect(), l = list.current?.getBoundingClientRect();
    if (!map || !l) return [60, 60, 60, 60];
    const phone = l.top > map.top + map.height / 3;     // the list is a sheet along the bottom
    return phone ? [64, 24, map.bottom - l.top + 102, 24] : [64, map.right - l.left + 32, 146, 48];
  }, []);

  /** The largest whole zoom that shows the complex and every landmark in the free part of the map. */
  const fit = useCallback((park?: LatLon[]) => {
    if (!size) return;
    const [top, right, bottom, left] = padding();
    // Keep the nearest pins distinct on phones. Selecting the park then
    // frames its entire boundary and the project together.
    const compact = size[0] < 720;
    const pts = [centre, ...(park ?? places.flatMap((p) => !compact && p.boundary ? p.boundary : [p.ll]))];
    // Leave room for the project caption on the right of this western park.
    const leftInset = compact && !park && places.some((p) => p.boundary) ? left + 36 : left;
    const rightInset = compact && park ? Math.max(92, right) : right;
    const w = Math.max(80, size[0] - leftInset - rightInset), h = Math.max(80, size[1] - top - bottom);
    let z = MAX_ZOOM - 1;
    for (; z > MIN_ZOOM; z--) {
      const px = pts.map((p) => project(p, z));
      const xs = px.map((p) => p[0]), ys = px.map((p) => p[1]);
      if (Math.max(...xs) - Math.min(...xs) <= w && Math.max(...ys) - Math.min(...ys) <= h) break;
    }
    const px = pts.map((p) => project(p, z));
    const xs = px.map((p) => p[0]), ys = px.map((p) => p[1]);
    setView({
      z, cx: (Math.min(...xs) + Math.max(...xs)) / 2 + (rightInset - leftInset) / 2,
      cy: (Math.min(...ys) + Math.max(...ys)) / 2 + (bottom - top) / 2,
    });
  }, [size, padding, centre, places]);
  useEffect(() => { fit(); }, [fit]);

  /** Zoom by `dz` whole levels, keeping the point under (sx, sy) where it is. */
  const zoomAt = useCallback((dz: number, sx?: number, sy?: number) => {
    setView((v) => {
      if (!v || !size) return v;
      const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.z + dz));
      if (z === v.z) return v;
      const ox = (sx ?? size[0] / 2) - size[0] / 2, oy = (sy ?? size[1] / 2) - size[1] / 2;
      const k = 2 ** (z - v.z);
      return { z, cx: (v.cx + ox) * k - ox, cy: (v.cy + oy) * k - oy };
    });
  }, [size]);
  const panBy = useCallback((dx: number, dy: number) => setView((v) => v && { ...v, cx: v.cx - dx, cy: v.cy - dy }), []);

  // Dragging (one pointer) and pinching (two).
  const pointers = useRef(new Map<number, [number, number]>());
  const pinch = useRef<number | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button, a")) return;
    box.current!.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, [e.clientX, e.clientY]);
    pinch.current = null;
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const p = pointers.current.get(e.pointerId);
    if (!p) return;
    const all = pointers.current;
    if (all.size === 1) {
      panBy(e.clientX - p[0], e.clientY - p[1]);
      all.set(e.pointerId, [e.clientX, e.clientY]);
      return;
    }
    all.set(e.pointerId, [e.clientX, e.clientY]);
    const [a, b] = [...all.values()];
    const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (pinch.current === null) pinch.current = d;
    const r = box.current!.getBoundingClientRect();
    const mx = (a[0] + b[0]) / 2 - r.left, my = (a[1] + b[1]) / 2 - r.top;
    if (d / pinch.current > 1.45) { zoomAt(1, mx, my); pinch.current = d; }
    else if (d / pinch.current < 0.69) { zoomAt(-1, mx, my); pinch.current = d; }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    pinch.current = null;
  };
  // The wheel: one level per notch, at most one every 180 ms (trackpads send many small steps).
  useEffect(() => {
    const el = box.current!;
    let last = 0, sum = 0;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      sum += e.deltaY;
      const now = performance.now();
      if (Math.abs(sum) < 40 || now - last < 180) return;
      const r = el.getBoundingClientRect();
      zoomAt(sum < 0 ? 1 : -1, e.clientX - r.left, e.clientY - r.top);
      last = now;
      sum = 0;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  const focusPlace = (i: number) => {
    setActive(i);
    if (places[i].boundary) return fit(places[i].boundary);
    setView((v) => {
      if (!v || !size) return v;
      const [top, right, bottom, left] = padding();
      const [x, y] = project(places[i].ll, v.z);
      return { ...v, cx: x + (right - left) / 2, cy: y + (bottom - top) / 2 };
    });
  };

  // ---- drawing
  const ready = view && size;
  const toScreen = (ll: LatLon): [number, number] => {
    const [x, y] = project(ll, view!.z);
    return [x - view!.cx + size![0] / 2, y - view!.cy + size![1] / 2];
  };
  const tileImgs = [];
  if (ready) {
    const { z, cx, cy } = view;
    const n = 2 ** z;
    const x0 = Math.floor((cx - size[0] / 2) / TILE), x1 = Math.floor((cx + size[0] / 2) / TILE);
    const y0 = Math.max(0, Math.floor((cy - size[1] / 2) / TILE)), y1 = Math.min(n - 1, Math.floor((cy + size[1] / 2) / TILE));
    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        const wx = ((tx % n) + n) % n;
        const src = MAP_TILES.replace("{z}", String(z)).replace("{x}", String(wx)).replace("{y}", String(ty));
        tileImgs.push(
          <img key={`${z}/${tx}/${ty}`} src={src} alt="" draggable={false} className="map-tile"
            style={{ left: tx * TILE - cx + size[0] / 2, top: ty * TILE - cy + size[1] / 2 }}
            onLoad={() => setTiles((s) => ({ ...s, loaded: s.loaded + 1 }))}
            onError={() => setTiles((s) => ({ ...s, failed: s.failed + 1 }))} />,
        );
      }
    }
  }
  const offline = tiles.failed > 0 && tiles.loaded === 0;
  const mpp = ready ? metresPerPixel(centre[0], view.z) : 1;
  const here = ready ? toScreen(centre) : [0, 0];
  const padRight = ready ? padding()[1] : 0;

  return (
    <div className="loc-map" role="region" aria-label={t.mapLabel}>
      <div ref={box} className={offline ? "map-view offline" : "map-view"} tabIndex={0}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
        onKeyDown={(e) => {
          const step = { ArrowLeft: [80, 0], ArrowRight: [-80, 0], ArrowUp: [0, 80], ArrowDown: [0, -80] }[e.key];
          if (step) { e.preventDefault(); panBy(step[0], step[1]); }
          else if (e.key === "+" || e.key === "=") zoomAt(1);
          else if (e.key === "-") zoomAt(-1);
        }}>
        {ready && (
          <>
            <div className="map-tiles" aria-hidden="true">{!offline && tileImgs}</div>
            <svg className="map-shapes" width={size[0]} height={size[1]} aria-hidden="true">
              {places.map((p, i) => p.boundary && (
                <polygon key={p.label} points={p.boundary.map((v) => toScreen(v).join(",")).join(" ")}
                  fill={LANDMARK_COLOUR.park} fillOpacity={active === i ? 0.28 : 0.12}
                  stroke={LANDMARK_COLOUR.park} strokeWidth={active === i ? 2.5 : 1.25} />
              ))}
              {RINGS.map((min) => {
                const r = ringMetres(min) / mpp;
                return (
                  <g key={min}>
                    <circle cx={here[0]} cy={here[1]} r={r} className="map-ring" />
                    <text x={here[0]} y={here[1] - r - 5} textAnchor="middle" className="map-ring-label">{t.mapRing(min)}</text>
                  </g>
                );
              })}
              {towers.map((tw) => (
                <polygon key={tw.id} points={tw.corners.map((c) => toScreen(c).join(",")).join(" ")} className="map-tower" />
              ))}
              {towers.map((tw) => {
                const [x, y] = toScreen(tw.mid);
                return view.z >= 17 && <text key={tw.id} x={x} y={y + 4} textAnchor="middle" className="map-tower-label">{tw.id}</text>;
              })}
            </svg>
            <div className="map-pin" style={{ left: here[0], top: here[1] }}>
              <span className="map-pin-label">
                <svg viewBox="0 0 48 48" aria-hidden="true">
                  <rect x="6" y="14" width="10" height="28" rx="1.5" /><rect x="19" y="6" width="10" height="36" rx="1.5" />
                  <rect x="32" y="14" width="10" height="28" rx="1.5" />
                </svg>
                {t.project}
              </span>
            </div>
            {places.map((p, i) => {
              const [x, y] = toScreen(p.ll);
              const flip = p.boundary ? x > 130 : x + 200 > size[0] - padRight;
              const compact = view.z < 16 || size[0] < 720;
              const iconOnly = compact && active !== i && !(p.boundary && active === null && x > 130);
              return (
                <button key={p.label} className={["map-place", i === active && "active", flip && "flip", iconOnly && "icon-only"].filter(Boolean).join(" ")}
                  style={{ left: x, top: y, "--lm": LANDMARK_COLOUR[p.kind] } as CSSProperties}
                  onClick={() => focusPlace(i)} onMouseEnter={() => setActive(i)} onFocus={() => setActive(i)}
                  aria-label={`${lang === "az" ? p.label_az : p.label}, ${t.away(p.distance)}`}>
                  <span className="landmark-icon"><svg viewBox="0 0 24 24" aria-hidden="true">{LANDMARK_ICON[p.kind]}</svg></span>
                  <span className="map-place-label">
                    <strong>{lang === "az" ? p.label_az : p.label}</strong>
                    <small>{t.away(p.distance)}{!p.boundary && ` · ${t.walk(p.minutes)}`}</small>
                  </span>
                </button>
              );
            })}
          </>
        )}
        {offline && <p className="map-offline" role="status">{t.mapOffline}</p>}
      </div>

      <div className="map-controls">
        <button className="map-back" onClick={onClose}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>{t.mapBack}
        </button>
      </div>
      <div className="map-zoom" role="group" aria-label={t.mapLabel}>
        <button onClick={() => zoomAt(1)} aria-label={t.zoomIn} title={t.zoomIn}>+</button>
        <button onClick={() => zoomAt(-1)} aria-label={t.zoomOut} title={t.zoomOut}>−</button>
        <button onClick={() => { setActive(null); fit(); }} aria-label={t.mapFit} title={t.mapFit} className="map-fit">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" /></svg>
        </button>
      </div>
      <p className="map-credit">
        <a href={MAP_ATTRIBUTION_URL} target="_blank" rel="noreferrer">{MAP_ATTRIBUTION}</a>
      </p>

      <section ref={list} className="panel location" aria-label={t.nearby}>
        <header>
          <div>
            <h2>{t.nearby}</h2>
            <p className="muted">{t.address}</p>
          </div>
          <button className="icon" onClick={onClose} aria-label={t.close}>×</button>
        </header>
        <ul onMouseLeave={() => setActive(null)}>
          {places.map((p, i) => (
            <li key={p.label} style={{ "--lm": LANDMARK_COLOUR[p.kind] } as CSSProperties}>
              <button aria-pressed={i === active} onClick={() => focusPlace(i)} onMouseEnter={() => setActive(i)}>
                <span className="landmark-icon"><svg viewBox="0 0 24 24" aria-hidden="true">{LANDMARK_ICON[p.kind]}</svg></span>
                <span>
                  <strong>{lang === "az" ? p.label_az : p.label}</strong>
                  {p.alias && <small className="muted">{p.alias}</small>}
                  <small className="muted">{t.away(p.distance)}{!p.boundary && ` · ${t.walk(p.minutes)}`}</small>
                </span>
              </button>
            </li>
          ))}
        </ul>
        <p className="muted map-help">{t.mapHelp}</p>
      </section>
    </div>
  );
}
