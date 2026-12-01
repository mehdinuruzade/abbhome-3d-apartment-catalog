import type { CSSProperties } from "react";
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
  // Flip to the left of the pointer near the right edge, and above it near the bottom, so it stays on screen.
  const wide = !!apt;
  const left = x > innerWidth - (wide ? 340 : 250), up = y > innerHeight - (wide ? 250 : 170);
  const style = {
    left: Math.max(8, x + (left ? -14 : 14)), top: y + (up ? -14 : 14),
    transform: `translate(${left ? "-100%" : "0"}, ${up ? "-100%" : "0"})`,
  };
  const isTower = hover.floor === null;
  const sun = apt && apartmentSun(catalog, apt, day);

  return (
    <div className={["tooltip", pinned && "pinned", apt && "apt-card"].filter(Boolean).join(" ")} style={style}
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
