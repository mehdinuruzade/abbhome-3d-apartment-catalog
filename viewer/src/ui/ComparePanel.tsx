import { useEffect, type CSSProperties } from "react";
import { formatArea, STATUS, type Catalog } from "../catalog/catalog";
import { toggleFavourite } from "../catalog/favourites";
import type { Apartment } from "../catalog/types";
import { formatPriceIn, useT } from "../i18n";

interface Props {
  catalog: Catalog;
  apartments: Apartment[];
  onSelect: (apt: Apartment) => void;
  onClose: () => void;
}

/** The saved apartments side by side: area, rooms, floor, price. */
export function ComparePanel({ apartments, onSelect, onClose }: Props) {
  const t = useT();
  useEffect(() => { if (!apartments.length) onClose(); }, [apartments.length, onClose]);
  const best = (values: number[]) => Math.max(...values);
  const areas = apartments.map((a) => a.area_m2);
  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className="panel compare" role="dialog" aria-modal="true" aria-label={t.compareTitle} tabIndex={-1}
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
                <th>{t.colPrice}</th><th>{t.colStatus}</th><th />
              </tr>
            </thead>
            <tbody>
              {apartments.map((a, i) => (
                <tr key={a.id}>
                  <td><button className="link" aria-label={`${t.openApartment} ${a.number}`} onClick={() => onSelect(a)}>{a.number} <span aria-hidden="true">›</span></button>
                    <div className="muted">{t.tower(a.tower)} · {a.type}</div></td>
                  <td data-label={t.colFloor}>{a.floor}</td>
                  <td data-label={t.colRooms}>{t.roomsShort(a.room_count)}</td>
                  <td data-label={t.colArea} className={areas[i] === best(areas) && apartments.length > 1 ? "best" : undefined}>{formatArea(a.area_m2)}</td>
                  <td data-label={t.colPrice}>{formatPriceIn(a.price, t)}</td>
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
