import { useEffect, useMemo, useRef, type CSSProperties } from "react";
import { STATUS, type Catalog } from "../catalog/catalog";
import type { Apartment } from "../catalog/types";
import { useT } from "../i18n";

interface Props {
  catalog: Catalog;
  /** The tower in focus, or null for the whole complex. */
  tower: string | null;
  onTower: (tower: string | null) => void;
  floor: number | null;
  onChange: (floor: number | null) => void;
  /** The open apartment's floor (in the focused tower), marked in the list. */
  openFloor: number | null;
  /** Apartments counted per tower and floor (available ones, or the filter results). */
  counted: Apartment[];
  countText: (n: number) => string;
  /** The pointer is on a tower or a floor in the list (null: on neither), so the
   *  building can show it. */
  onPreview: (tower: string | null, floor: number | null) => void;
}

/** Towers and floors. On a desktop a stack down the right edge: the complex,
 *  the towers side by side, then the focused tower's floors top first, each
 *  with a dot per apartment coloured by status (bright when it counts: on sale,
 *  or matching the filters). On a phone a native picker lists every floor
 *  alongside its count and keeps all three tower buttons available. */
export function FloorPicker({ catalog, tower, onTower, floor, onChange, openFloor, counted, countText, onPreview }: Props) {
  const t = useT();
  const counts = useMemo(() => new Set(counted.map((a) => a.id)), [counted]);
  const perTower = new Map<string, number>();
  for (const a of counted) perTower.set(a.tower, (perTower.get(a.tower) ?? 0) + 1);
  const byFloor = useMemo(() => {
    const map = new Map<number, Apartment[]>();
    for (const a of catalog.apartments) {
      if (a.tower !== tower) continue;
      map.set(a.floor, [...(map.get(a.floor) ?? []), a]);
    }
    for (const list of map.values()) list.sort((a, b) => a.number.localeCompare(b.number));
    return map;
  }, [catalog, tower]);
  const floors = [...catalog.floors].sort((a, b) => b.floor - a.floor);

  // Keep the pressed button in view in the desktop stack.
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const nav = ref.current;
      // The floor when one is open, else the tower (the tower's button comes first on the page).
      const el = nav?.querySelector<HTMLElement>(".floor-row[aria-pressed='true']")
        ?? nav?.querySelector<HTMLElement>(".tower-switch [aria-pressed='true']");
      if (!nav || !el) return;
      const r = el.getBoundingClientRect(), n = nav.getBoundingClientRect();
      if (getComputedStyle(nav).flexDirection !== "row" && (r.top < n.top || r.bottom > n.bottom)) {
        nav.scrollBy({ top: r.top + r.height / 2 - (n.top + n.height / 2) });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [tower, floor]);

  return (
    <nav ref={ref} className={["panel floors", tower !== null && "has-tower"].filter(Boolean).join(" ")}
      aria-label={t.towersAndFloors} onMouseLeave={() => onPreview(null, null)}>
      <button className="complex-button" aria-label={t.wholeComplex} aria-pressed={tower === null} onClick={() => onTower(null)} title={t.wholeComplex}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 21V9l5-3v15M8 21V4l7-2v19M15 21V8l6 2v11M2 21h20" /></svg>
        <span>{t.complex}</span>
      </button>
      <div className="tower-switch" role="group" aria-label={t.towerLegend}>
        {catalog.towers.map(({ id }) => {
          const count = perTower.get(id) ?? 0;
          return (
            <button key={id} aria-pressed={tower === id} onClick={() => onTower(id)}
              onMouseEnter={() => onPreview(id, null)} onFocus={() => onPreview(id, null)}
              title={`${t.tower(id)}: ${countText(count)}`} aria-label={`${t.tower(id)}: ${countText(count)}`}>
              <span>{id}</span>
              <small className={count === 0 ? "none" : undefined}>{count}</small>
            </button>
          );
        })}
      </div>
      {tower !== null && (
        <label className="mobile-floor">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 8 9-5 9 5-9 5zM3 12l9 5 9-5M3 16l9 5 9-5" /></svg>
          <span>{floor === null ? t.floorLegend : t.floor(floor)}</span>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
          <select value={floor ?? ""} aria-label={t.floorsOf(tower)}
            onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
            <option value="">{t.exterior}</option>
            {floors.map(({ floor: n }) => {
              const here = byFloor.get(n);
              return here?.length ? <option key={n} value={n}>
                {t.floor(n)} · {countText(here.filter((a) => counts.has(a.id)).length)}
              </option> : null;
            })}
          </select>
        </label>
      )}
      {tower !== null && (
        <div className="floor-list" role="group" aria-label={t.floorsOf(tower)}>
          <button aria-pressed={floor === null} onClick={() => onChange(null)} title={t.towerOutside(tower)}
            className="whole-tower" onMouseEnter={() => onPreview(tower, null)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 21V4h12v17M3 21h18M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2" /></svg>
            <span>{t.exterior}</span>
          </button>
          {floors.map(({ floor: n }) => {
            const here = byFloor.get(n) ?? [];
            const count = here.filter((a) => counts.has(a.id)).length;
            const label = here.length ? `${t.floor(n)}: ${countText(count)}` : `${t.floor(n)}: ${t.noFlats}`;
            return (
              <button
                key={n} className={n === openFloor ? "floor-row holds-open" : "floor-row"} aria-pressed={floor === n} disabled={!here.length} onClick={() => onChange(n)}
                onMouseEnter={() => here.length && onPreview(tower, n)} onFocus={() => here.length && onPreview(tower, n)}
                title={label} aria-label={label}
              >
                <span className="floor-no">{n}</span>
                {here.length ? (
                  <>
                    <span className="dots" aria-hidden="true">
                      {here.map((a) => (
                        <i key={a.id} className={counts.has(a.id) ? "on" : undefined}
                          style={{ "--status": STATUS[a.status].color } as CSSProperties} />
                      ))}
                    </span>
                    <small className={count === 0 ? "none" : undefined}>{count}</small>
                  </>
                ) : <span className="floor-none">{t.noFlatsShort}</span>}
              </button>
            );
          })}
        </div>
      )}
    </nav>
  );
}
