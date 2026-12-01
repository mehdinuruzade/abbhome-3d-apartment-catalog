import { useEffect, useRef, type CSSProperties } from "react";
import { cellsOf, formatArea, STATUS, type Catalog } from "../catalog/catalog";
import { toggleFavourite } from "../catalog/favourites";
import type { Apartment, Facade } from "../catalog/types";
import { formatPriceIn, shortDate, useT } from "../i18n";
import { sunHours, type SunDay } from "../sun/solar";
import { facadeBearing } from "../sun/study";

interface Props {
  catalog: Catalog;
  apartments: Apartment[];
  sun: { day: SunDay; date: string };
  onSelect: (apt: Apartment) => void;
  onClose: () => void;
}

/** Hours of direct sun on an apartment's own outside walls on the day. */
export function apartmentSun(catalog: Catalog, apt: Apartment, day: SunDay) {
  const faces = [...new Set(cellsOf(catalog, apt).flatMap((c) => c.faces))] as Facade[];
  const bearings = faces.map((f) => facadeBearing(catalog, f)).sort((a, b) => a - b);
  return { hours: sunHours(day, bearings), bearings };
}

/** The saved apartments side by side: area, rooms, floor, sun hours, price. */
export function ComparePanel({ catalog, apartments, sun, onSelect, onClose }: Props) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const best = (values: number[]) => Math.max(...values);
  const areas = apartments.map((a) => a.area_m2);
  const hours = apartments.map((a) => apartmentSun(catalog, a, sun.day).hours);
  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div ref={ref} className="panel compare" role="dialog" aria-modal="true" aria-label={t.compareTitle} tabIndex={-1}
        onClick={(e) => e.stopPropagation()} onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            onClose();
          }
        }}>
        <header>
          <h2>{t.compareTitle}</h2>
          <button className="icon" onClick={onClose} aria-label={t.close}>×</button>
        </header>
        <div className="compare-scroll">
          <table>
            <thead>
              <tr>
                <th>{t.colApartment}</th><th>{t.colFloor}</th><th>{t.colRooms}</th><th>{t.colArea}</th>
                <th>{t.colSun(shortDate(sun.date, t))}</th><th>{t.colPrice}</th><th>{t.colStatus}</th><th />
              </tr>
            </thead>
            <tbody>
              {apartments.map((a, i) => (
                <tr key={a.id}>
                  <td><button className="link" onClick={() => onSelect(a)}>{a.number}</button>
                    <div className="muted">{t.tower(a.tower)} · {a.type}</div></td>
                  <td>{a.floor}</td>
                  <td>{t.roomsShort(a.room_count)}</td>
                  <td className={areas[i] === best(areas) && apartments.length > 1 ? "best" : undefined}>{formatArea(a.area_m2)}</td>
                  <td className={hours[i] === best(hours) && apartments.length > 1 ? "best" : undefined}>{hours[i].toFixed(1)} {t.hoursShort}</td>
                  <td>{formatPriceIn(a.price, t)}</td>
                  <td><span className="status-pill" style={{ "--status": STATUS[a.status].color } as CSSProperties}>
                    {t.status[a.status]}</span></td>
                  <td><button className="icon small" onClick={() => toggleFavourite(a.id)} aria-label={`${t.remove} ${a.number}`}
                    title={t.remove}>×</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
