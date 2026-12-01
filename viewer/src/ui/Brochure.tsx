import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { formatArea, STATUS, type Catalog } from "../catalog/catalog";
import { HOST_SITE } from "../config";
import { compassPoint, formatPriceIn, roomName, shortDate, useT } from "../i18n";
import { localNow, sunDay } from "../sun/solar";
import { apartmentSun } from "./ComparePanel";
import { ApartmentPlan, FloorMiniMap } from "./DetailsPanel";
import { SHOT_KEY } from "./brochureKey";
import { qrMatrix } from "./qr";
import "./brochure.css";


/** One apartment on an A4 page, for the browser's "Save as PDF": the building
 *  with the apartment picked out (a snapshot of the catalog's view), the facts
 *  and price, hours of sun today, the plan, the rooms, where it is on the
 *  floor, and the sales office. Opened as `?brochure=<id>`. */
export default function Brochure({ catalog, id }: { catalog: Catalog; id: string }) {
  const t = useT();
  const apt = catalog.apartmentById.get(id);
  const today = useMemo(() => localNow().date, []);
  const day = useMemo(() => sunDay(today, catalog.site.pin[0], catalog.site.pin[1]), [today, catalog]);
  const [shot] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(SHOT_KEY) ?? "null");
      return saved?.id === id ? (saved.url as string) : null;
    } catch { return null; }
  });
  // The link back to the apartment in the catalog, without the brochure part.
  const link = useMemo(() => {
    const u = new URL(location.href);
    u.searchParams.delete("brochure");
    u.searchParams.delete("noprint");
    u.searchParams.set("apt", id);
    return u.toString();
  }, [id]);
  useEffect(() => {
    if (!apt) return;
    document.title = `${t.apartment(apt.number)} · ${t.project}`;
    if (new URLSearchParams(location.search).has("noprint")) return;
    const timer = setTimeout(() => window.print(), 700);     // once the plan and picture are laid out
    return () => clearTimeout(timer);
  }, [apt, t]);
  if (!apt) return <div className="catalog-status">{id}?</div>;
  const light = apartmentSun(catalog, apt, day);
  const sides = light.bearings.map((b) => compassPoint(b, t));

  return (
    <article className="brochure">
      <button className="primary print-button" onClick={() => window.print()}>{t.printPdf}</button>
      <p className="print-button hint-line">{t.printHint}</p>
      <header>
        <div>
          <p className="eyebrow">{t.project} · {t.address}</p>
          <h1>{t.apartment(apt.number)}</h1>
          <p>{t.eyebrow(apt.tower, apt.floor, apt.type)}</p>
        </div>
        <div className="brochure-price">
          <strong>{formatPriceIn(apt.price, t)}</strong>
          <span className="status-pill" style={{ "--status": STATUS[apt.status].color } as CSSProperties}>{t.status[apt.status]}</span>
        </div>
      </header>

      <section className="brochure-top">
        {shot && (
          <figure>
            <img src={shot} alt={t.buildingView} />
            <figcaption>{t.buildingView}</figcaption>
          </figure>
        )}
        <dl className="facts">
          <div><dt>{t.factRooms}</dt><dd>{t.rooms(apt.room_count)}</dd></div>
          <div><dt>{t.factBedrooms}</dt><dd>{apt.bedrooms}</dd></div>
          <div><dt>{t.factArea}</dt><dd>{formatArea(apt.area_m2)}</dd></div>
          <div><dt>{t.factPrice}</dt><dd>{formatPriceIn(apt.price, t)}</dd></div>
          <div className="wide"><dt>☀</dt><dd>{sides.length
            ? t.sunLine(light.hours.toFixed(1), shortDate(today, t), sides.join(` ${t.and} `), sides.length > 1)
            : t.noOutsideWalls}</dd></div>
        </dl>
      </section>

      <section className="brochure-plan">
        <h2>{t.plan}</h2>
        <ApartmentPlan catalog={catalog} apt={apt} />
        <p className="plan-note">{t.illustrative}</p>
      </section>

      <section className="brochure-bottom">
        <div>
          <h2>{t.roomsTitle}</h2>
          <table className="rooms">
            <tbody>
              {apt.rooms.map((r, i) => (
                <tr key={i}><td>{roomName(r, t)}</td><td>{formatArea(r.area_m2)}</td></tr>
              ))}
              <tr className="total"><td>{t.factArea}</td><td>{formatArea(apt.area_m2)}</td></tr>
            </tbody>
          </table>
        </div>
        <div>
          <h2>{t.onTheFloor}</h2>
          <FloorMiniMap catalog={catalog} apt={apt} />
        </div>
      </section>

      <footer>
        <div className="brochure-apply">
          <h2>{t.brochureApply}</h2>
          <p className="brochure-link">{link}</p>
          <p className="muted">{HOST_SITE} · {t.brochureNote} {shortDate(today, t)}</p>
        </div>
        <QrCode text={link} />
      </footer>
    </article>
  );
}

/** The link as a QR code (qr.ts), with its quiet zone; nothing if the link is too long for one. */
function QrCode({ text }: { text: string }) {
  const matrix = useMemo(() => qrMatrix(text), [text]);
  if (!matrix) return null;
  const n = matrix.length;
  const d = matrix.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x + 4} ${y + 4}h1v1h-1z` : ""))).join("");
  return (
    <svg className="brochure-qr" viewBox={`0 0 ${n + 8} ${n + 8}`} role="img" aria-label={text} shapeRendering="crispEdges">
      <rect width={n + 8} height={n + 8} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}
