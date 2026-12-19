import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { formatArea, loadCatalog, refreshSales, STATUS, type Catalog } from "../catalog/catalog";
import type { Apartment, Status } from "../catalog/types";
import { API_URL } from "../config";
import { formatPriceIn, LANGS, planNote, roomName, setLang, useLang, useT } from "../i18n";
import { useUrlParam } from "../useUrlParam";
import "./levels.css";

// The pre-rendered catalog: every level is a still render from Blender with
// clickable outlines over it (web/levels/, packed by blender/package_levels.py).
// Location → Masterplan (towers and their floors) → Floor (apartments) → Unit
// (rooms). Statuses and prices come from the same data as the 3D catalog.

type Pt = [number, number];
interface Shot { image: string; width: number; height: number }
interface LevelsFile {
  location: Shot & { project: Pt[]; landmarks: { label: string; label_az?: string; kind: string; at: Pt }[] };
  masterplan: Shot & { towers: { id: string; outline: Pt[]; label: Pt; floors: { floor: number; outline: Pt[] }[] }[] };
  floor: Shot & { apartments: { type: string; points: Pt[]; label: Pt }[] };
  units: Record<string, Shot & { rooms: { name: string; name_en: string; kind: string; area_m2: number; points: Pt[]; label: Pt }[] }>;
}

type Level = "location" | "masterplan" | "floor" | "unit";
const LEVELS: Level[] = ["location", "masterplan", "floor", "unit"];
const BASE = "/levels/";
const pts = (p: Pt[]) => p.map(([x, y]) => `${x},${y}`).join(" ");
const aptId = (tower: string, floor: number, type: string) => `${tower}-F${String(floor).padStart(2, "0")}-${type}`;

function useLevels() {
  const [data, setData] = useState<LevelsFile | null>(null);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, bump] = useState(0);
  useEffect(() => {
    fetch(`${BASE}levels.json`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`levels.json ${r.status}`))))
      .then(setData, (e: Error) => setError(e.message));
    loadCatalog("/", API_URL).then(setCatalog, (e: Error) => setError(e.message));
  }, []);
  // Live statuses and prices, refreshed when the tab comes back and every minute.
  useEffect(() => {
    if (!catalog?.live) return;
    const refresh = () => {
      if (document.visibilityState === "visible") refreshSales(catalog, API_URL).then((changed) => changed && bump((n) => n + 1));
    };
    const timer = setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [catalog]);
  return { data, catalog, error };
}

/** A render with its outlines: one SVG, so the shapes scale with the picture. */
function Stage({ shot, turned, children }: { shot: Shot; turned?: boolean; children: ReactNode }) {
  return (
    <svg className="lv-stage" viewBox={`0 0 ${shot.width} ${shot.height}`} preserveAspectRatio="xMidYMid meet">
      <g transform={turned ? `rotate(180 ${shot.width / 2} ${shot.height / 2})` : undefined}>
        <image href={BASE + shot.image} width={shot.width} height={shot.height} />
        {children}
      </g>
    </svg>
  );
}

export default function LevelsViewer() {
  const { data, catalog, error } = useLevels();
  const t = useT();
  const lang = useLang();
  const [levelParam, setLevel] = useUrlParam("level");
  const [towerParam, setTower] = useUrlParam("tower");
  const [floorParam, setFloor] = useUrlParam("floor");
  const [typeParam, setType] = useUrlParam("type");
  const [hint, setHint] = useState<string | null>(null);
  const [hovered, setHovered] = useState<Apartment | null>(null);

  const towers = catalog?.towers ?? [];
  const tower = towers.find((x) => x.id === towerParam) ?? towers[0];
  const floors = useMemo(() => {
    if (!catalog || !tower) return [];
    return [...new Set(catalog.apartments.filter((a) => a.tower === tower.id).map((a) => a.floor))].sort((a, b) => b - a);
  }, [catalog, tower]);
  const floor = floors.includes(Number(floorParam)) ? Number(floorParam) : floors[floors.length - 1];
  const level: Level = (LEVELS as string[]).includes(levelParam ?? "") ? (levelParam as Level) : "masterplan";
  const selected = catalog && tower && typeParam ? catalog.apartmentById.get(aptId(tower.id, floor, typeParam)) ?? null : null;

  if (error) return <div className="lv-status">{t.loadError(error)}</div>;
  if (!data || !catalog || !tower) return <div className="lv-status">{t.loadingData}…</div>;

  const onFloor = (id: string, n: number) => catalog.apartments.filter((a) => a.tower === id && a.floor === n);
  const free = (list: Apartment[]) => list.filter((a) => a.status === "available").length;
  const go = (l: Level) => { setLevel(l === "masterplan" ? null : l); setHint(null); setHovered(null); };
  const openFloor = (id: string, n: number) => { setTower(id); setFloor(String(n)); setType(null); go("floor"); };
  const openUnit = (a: Apartment) => { setTower(a.tower); setFloor(String(a.floor)); setType(a.type); go("unit"); };
  const labels: Record<Level, string> = { location: t.modLocation, masterplan: t.complex, floor: t.floorLegend, unit: t.apartmentWord };
  const unit = selected ? data.units[selected.type] : null;
  const shown = hovered ?? (level === "unit" ? selected : null);

  return (
    <div className="lv">
      <header className="lv-top">
        <div className="lv-brand"><strong>{t.project}</strong><span>{t.address}</span></div>
        <div className="lv-lang" role="group" aria-label={t.language}>
          {LANGS.map((l) => <button key={l} aria-pressed={lang === l} onClick={() => setLang(l)}>{l.toUpperCase()}</button>)}
        </div>
        <a className="lv-3d" href="/">3D</a>
      </header>

      <main className="lv-main">
        {level === "location" && (
          <Stage shot={data.location}>
            <polygon className="lv-shape project" points={pts(data.location.project)} onClick={() => go("masterplan")}
              onMouseEnter={() => setHint(t.project)} onMouseLeave={() => setHint(null)} />
            {data.location.landmarks.filter((l) => l.at[0] > 0 && l.at[1] > 0 && l.at[0] < data.location.width && l.at[1] < data.location.height)
              .map((l) => (
                <g key={l.label} className={`lv-pin ${l.kind}`} transform={`translate(${l.at[0]} ${l.at[1]})`}>
                  <circle r="13" />
                  <text x="22" y="8">{lang === "az" ? l.label_az ?? l.label : l.label}</text>
                </g>
              ))}
          </Stage>
        )}

        {level === "masterplan" && (
          <Stage shot={data.masterplan}>
            {data.masterplan.towers.map((tw) => (
              <g key={tw.id} className="lv-tower">
                <polygon className="lv-shape outline" points={pts(tw.outline)} />
                {tw.floors.map((f) => {
                  const list = onFloor(tw.id, f.floor);
                  return (
                    <polygon key={f.floor} className={list.length ? "lv-shape band" : "lv-shape band none"} points={pts(f.outline)}
                      onMouseEnter={() => setHint(`${t.tower(tw.id)} · ${t.floor(f.floor)}${list.length ? ` · ${t.available(free(list))}` : ""}`)}
                      onMouseLeave={() => setHint(null)}
                      onClick={() => list.length && openFloor(tw.id, f.floor)} />
                  );
                })}
                <g className="lv-badge" transform={`translate(${tw.label[0]} ${tw.label[1]})`} onClick={() => openFloor(tw.id, floor)}>
                  <circle r="34" /><text y="13">{tw.id}</text>
                </g>
              </g>
            ))}
          </Stage>
        )}

        {level === "floor" && (
          <Stage shot={data.floor} turned={tower.turn}>
            {data.floor.apartments.map((p) => {
              const a = catalog.apartmentById.get(aptId(tower.id, floor, p.type));
              if (!a) return null;
              return (
                <g key={p.type}>
                  <polygon className="lv-shape unit" points={pts(p.points)} style={{ "--status": STATUS[a.status].color } as CSSProperties}
                    onMouseEnter={() => setHovered(a)} onMouseLeave={() => setHovered(null)} onClick={() => openUnit(a)} />
                  <g className="lv-tag" style={{ "--status": STATUS[a.status].color } as CSSProperties} transform={`translate(${p.label[0]} ${p.label[1]})${tower.turn ? " rotate(180)" : ""}`}>
                    <rect x="-52" y="-26" width="104" height="52" rx="12" />
                    <text y="-3">{a.number}</text>
                    <text className="sub" y="17">{a.area_m2.toFixed(1)} m²</text>
                  </g>
                </g>
              );
            })}
          </Stage>
        )}

        {level === "unit" && (unit && selected ? (
          <Stage shot={unit} turned={tower.turn}>
            {unit.rooms.map((r, i) => (
              <g key={i} className="lv-room">
                <polygon className="lv-shape room" points={pts(r.points)} />
                <g transform={`translate(${r.label[0]} ${r.label[1]})${tower.turn ? " rotate(180)" : ""}`}>
                  <text>{selected.rooms[i] ? roomName(selected.rooms[i], t) : r.name_en}</text>
                  <text className="sub" y={34}>{r.area_m2.toFixed(1)} m²</text>
                </g>
              </g>
            ))}
          </Stage>
        ) : <p className="lv-status">{t.pickToGoInside}</p>)}

        {hint && <div className="lv-hint">{hint}</div>}
      </main>

      {(level === "floor" || level === "unit") && (
        <aside className="lv-floors" aria-label={t.towersAndFloors}>
          <div className="lv-towers">
            {towers.map((x) => <button key={x.id} aria-pressed={x.id === tower.id} onClick={() => { setTower(x.id); setType(null); if (level === "unit") go("floor"); }}>{x.id}</button>)}
          </div>
          {floors.map((n) => (
            <button key={n} aria-pressed={n === floor} title={t.available(free(onFloor(tower.id, n)))}
              onClick={() => { setFloor(String(n)); if (level === "unit" && typeParam && !catalog.apartmentById.has(aptId(tower.id, n, typeParam))) go("floor"); }}>
              {n}
            </button>
          ))}
        </aside>
      )}

      {shown && (
        <aside className="lv-card">
          <p className="lv-eyebrow">{t.eyebrow(shown.tower, shown.floor, shown.type)}</p>
          <h2>{t.apartment(shown.number)}</h2>
          <span className="lv-pill" style={{ "--status": STATUS[shown.status].color } as CSSProperties}>{t.status[shown.status as Status]}</span>
          <dl>
            <div><dt>{t.factArea}</dt><dd>{formatArea(shown.area_m2)}</dd></div>
            <div><dt>{t.factRooms}</dt><dd>{shown.room_count}</dd></div>
            <div><dt>{t.factPrice}</dt><dd>{formatPriceIn(shown.price, t)}</dd></div>
          </dl>
          {level === "unit" && <small>{planNote(shown, t)}</small>}
          {level === "unit" && (
            <div className="lv-actions">
              <a className="primary" href={`/?tower=${shown.tower}&apt=${shown.id}`}>{t.viewInside}</a>
              <button onClick={() => go("floor")}>{t.back}</button>
            </div>
          )}
        </aside>
      )}

      <nav className="lv-tabs" aria-label={t.modules}>
        {LEVELS.map((l) => (
          <button key={l} aria-pressed={level === l} disabled={l === "unit" && !selected} onClick={() => go(l)}>{labels[l]}</button>
        ))}
      </nav>
      {level === "floor" && (
        <ul className="lv-legend">
          {(Object.keys(STATUS) as Status[]).map((s) => <li key={s} style={{ "--status": STATUS[s].color } as CSSProperties}><i />{t.status[s]}</li>)}
        </ul>
      )}
    </div>
  );
}
