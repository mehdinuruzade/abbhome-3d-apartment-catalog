import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { formatArea, STATUS, type Catalog } from "../catalog/catalog";
import { formatPriceIn, useT } from "../i18n";
import type { SunDay } from "../sun/solar";
import type { Hover } from "../viewer/BuildingViewer";
import { apartmentSun } from "./ComparePanel";
import { PlanThumb } from "./Units";

interface Props {
  catalog: Catalog;
  /** The day whose sun hours the card gives (today, or the sun study's date). */
  day: SunDay;
  hover: Hover;
  x: number;
  y: number;
  /** Available apartments in the hovered tower, or on the hovered floor (null: the floor has none). */
  available: number | null;
  /** A tap's preview: stays put and has buttons, since a phone has no hover. */
  pinned: boolean;
  onOpen: () => void;
  onOpenFloor: () => void;
}

/** What the pointer is on: a tower (its name and what is available), or an
 *  apartment as a card: its plan, number, rooms, area, floor, price, status
 *  and hours of sun, with what a click and a double-click do (on a phone's
 *  tap preview, buttons for them). Over the core or the shops: the floor. */
export function Tooltip({ catalog, day, hover, x, y, available, pinned, onOpen, onOpenFloor }: Props) {
  const t = useT();
  const { apt } = hover;
  // On a phone the card docks above the floor row and the menu, the full width,
  // where a thumb can reach its buttons and nothing covers it. Elsewhere it
  // follows the pointer: right of and below it, flipped where it would leave
  // the window, and always wholly inside it (measured, as its size varies).
  const docked = innerWidth < 720;
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (docked || !ref.current) return;
    const { width: w, height: h } = ref.current.getBoundingClientRect();
    const W = innerWidth, H = innerHeight, gap = 14, edge = 8;
    let left = x + gap;
    if (left + w > W - edge) left = x - gap - w;
    let top = y + gap;
    if (top + h > H - edge) top = y - gap - h;
    setPlace({
      left: Math.min(Math.max(edge, left), W - w - edge),
      top: Math.min(Math.max(edge, top), H - h - edge),
    });
  }, [x, y, docked, hover.tower, hover.floor, apt?.id, pinned]);
  const style: CSSProperties = docked ? {} : place ? { left: place.left, top: place.top } : { left: x + 14, top: y + 14, visibility: "hidden" };
  const isTower = hover.floor === null;
  const sun = apt && apartmentSun(catalog, apt, day);

  return (
    <div ref={ref} className={["tooltip", pinned && "pinned", apt && "apt-card", docked && "docked"].filter(Boolean).join(" ")} style={style}
      role={pinned ? "dialog" : "tooltip"}>
      {isTower ? (
        <>
          <strong>{t.tower(hover.tower)}</strong>
          {available !== null && <div>{t.available(available)}</div>}
          {!pinned && <div className="tip-hint">{t.clickTower}</div>}
        </>
      ) : apt ? (
        <div className="card-body">
          <PlanThumb catalog={catalog} apt={apt} />
          <div className="card-facts">
            <div className="card-head">
              <strong>{apt.number}</strong>
              <span className="status-pill" style={{ "--status": STATUS[apt.status].color } as CSSProperties}>{t.status[apt.status]}</span>
            </div>
            <span>{t.rooms(apt.room_count)} · {formatArea(apt.area_m2)}</span>
            <span className="muted">{t.floor(apt.floor)} · {t.tower(apt.tower)} · {apt.type}</span>
            <strong className="card-price">{formatPriceIn(apt.price, t)}</strong>
            {sun && sun.bearings.length > 0 && <span className="card-sun">☀ {t.sunHours(sun.hours.toFixed(1))}</span>}
          </div>
        </div>
      ) : (
        <div className="tip-floor">
          {t.floor(hover.floor!)} · {available === null ? t.shops : t.available(available)}
        </div>
      )}
      {apt && !pinned && (
        <div className="tip-keys"><span>{t.hintClickOpen}</span><span>{t.hintDoubleFloor}</span></div>
      )}
      {pinned && (
        <div className="tip-actions">
          {isTower
            ? <button className="primary" onClick={onOpen}>{t.tapTower}</button>
            : <>
              {apt && <button className="primary" onClick={onOpen}>{t.openDetails}</button>}
              {available !== null && <button onClick={onOpenFloor}>{t.openFloor}</button>}
            </>}
        </div>
      )}
    </div>
  );
}
