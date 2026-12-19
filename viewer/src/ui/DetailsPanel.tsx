import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { cellsOf, formatArea, ROOM_FILL, roomAnchor, STATUS, type Catalog } from "../catalog/catalog";
import { track } from "../analytics";
import { toggleFavourite, useFavourites } from "../catalog/favourites";
import { interiorOf } from "../catalog/interior";
import type { Apartment } from "../catalog/types";
import type { InsideMode } from "../viewer/shared";
import { formatPriceIn, planNote, roomName, useLang, useT } from "../i18n";
import { UnitRender, useLevels } from "../levels/renders";
import { CoreDrawing, DoorsDrawing, FinishDefs, FurnitureDrawing, RoomFloors, WallsDrawing } from "./PlanDrawing";

interface Props {
  catalog: Catalog;
  apt: Apartment;
  inFloorView: boolean;
  onClose: () => void;
  onShowFloor: (floor: number | null, tower?: string) => void;
  onEnquire?: (apt: Apartment) => void;
  /** Another apartment: the next one on the floor, or the same layout on another floor. */
  onSelect: (apt: Apartment) => void;
  /** Go inside: the dollhouse, a room or the balcony. */
  onInside?: (mode: InsideMode) => void;
  /** The step inside asked for and on its way (the inside is still being built). */
  opening?: InsideMode | null;
  /** Open the apartment's printable brochure. */
  onBrochure: (apt: Apartment) => void;
}

/** The apartments either side of this one in their order round the floor (01 to 09), wrapping round. */
export function floorNeighbours(catalog: Catalog, apt: Apartment) {
  const list = catalog.apartments.filter((a) => a.tower === apt.tower && a.floor === apt.floor)
    .sort((a, b) => a.number.localeCompare(b.number));
  const i = list.findIndex((a) => a.id === apt.id);
  return { prev: list[(i - 1 + list.length) % list.length], next: list[(i + 1) % list.length] };
}

/** The same type in the same tower on another floor, or null where there is none. */
export function sameLayoutOn(catalog: Catalog, apt: Apartment, floor: number) {
  return catalog.apartments.find((a) => a.tower === apt.tower && a.type === apt.type && a.floor === floor) ?? null;
}

const NARROW = () => typeof matchMedia !== "undefined" && matchMedia("(max-width: 719px)").matches;

const ICONS = {
  inside: <path d="M3 11 12 4l9 7M5 9.5V20h5v-6h4v6h5V9.5" />,
  balcony: <path d="M4 10h16M4 10V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4M6 10v10M10 10v10M14 10v10M18 10v10M3 20h18" />,
  floor: <path d="M12 3 3 8l9 5 9-5-9-5zM3 13l9 5 9-5M3 17.5l9 5 9-5" />,
  pdf: <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6zM14 3v6h6M12 12v6M9 15l3 3 3-3" />,
  link: <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />,
  check: <path d="m5 12 5 5 9-10" />,
  expand: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
};
const Icon = ({ name }: { name: keyof typeof ICONS }) => <svg viewBox="0 0 24 24" aria-hidden="true">{ICONS[name]}</svg>;

/** The open apartment: who it is and its status, the key facts as tiles, the
 *  ways to explore it (inside, from the balcony, its floor), its sun, the plan
 *  (which opens large), its rooms, the same layout on other floors and where it
 *  sits on the floor. Apply, the PDF and the link stay at the foot. On a phone
 *  it is a sheet: half open at first, the handle (or a scroll) opens it fully. */
export function DetailsPanel({ catalog, apt, inFloorView, onClose, onShowFloor, onEnquire, onSelect, onInside, opening = null, onBrochure }: Props) {
  const t = useT();
  const lang = useLang();
  const [copied, setCopied] = useState(false);
  const [bigPlan, setBigPlan] = useState(false);
  // The furnished render of this apartment's type, or the drawn plan where there is none.
  const levels = useLevels();
  const rendered = !!levels?.units[apt.type];
  const [full, setFull] = useState(() => !NARROW());
  const status = STATUS[apt.status];
  const saved = useFavourites().includes(apt.id);
  const { prev, next } = floorNeighbours(catalog, apt);
  const sameType = catalog.apartments.filter((a) => a.tower === apt.tower && a.type === apt.type)
    .sort((a, b) => a.floor - b.floor);
  const hasBalcony = apt.rooms.some((r) => r.kind === "balcony");
  const copyLink = async () => {
    await navigator.clipboard.writeText(location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };
  // Keyboard users land in the panel when it opens or shows another apartment.
  const heading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const aside = useRef<HTMLElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    body.current?.scrollTo({ top: 0 });
  }, [apt.id]);
  // A phone's sheet follows a swipe on its handle or head: up opens it fully,
  // down folds it to half, and down again from half closes it.
  const swipe = useRef<{ y: number; id: number } | null>(null);
  const swiped = useRef(false);
  const onSwipeStart = (e: ReactPointerEvent) => {
    if (!NARROW() || e.pointerType === "mouse" || (e.target as HTMLElement).closest(".header-buttons")) return;
    swiped.current = false;
    swipe.current = { y: e.clientY, id: e.pointerId };
  };
  const onSwipeEnd = (e: ReactPointerEvent) => {
    const s = swipe.current;
    swipe.current = null;
    if (!s || s.id !== e.pointerId) return;
    const dy = e.clientY - s.y;
    swiped.current = Math.abs(dy) > 36;
    if (dy < -36) setFull(true);
    else if (dy > 36) {
      if (full) setFull(false);
      else onClose();
    }
  };
  const swipeProps = { onPointerDown: onSwipeStart, onPointerUp: onSwipeEnd, onPointerCancel: () => { swipe.current = null; } };
  const busy = opening !== null;

  return (
    <aside ref={aside} className={["panel details", full ? "full" : "peek"].join(" ")} aria-label={t.apartment(apt.number)}>
      <button className="sheet-handle" onClick={(e) => {
        // Some touch browsers send a click after a swipe on the handle.
        if (!swiped.current || e.detail === 0) setFull(!full);
        swiped.current = false;
      }} aria-expanded={full}
        aria-label={full ? t.sheetLess : t.sheetMore} {...swipeProps}><i /></button>
      <header className="details-head" {...swipeProps}>
        <div className="details-title">
          <p className="eyebrow">{t.eyebrow(apt.tower, apt.floor, apt.type)}</p>
          <h2 ref={heading} tabIndex={-1}>{t.apartment(apt.number)}</h2>
          <span className="status-pill" style={{ "--status": status.color } as CSSProperties}>
            <i />{t.status[apt.status]}
          </span>
        </div>
        <div className="header-buttons">
          <button className="icon heart" aria-pressed={saved} onClick={() => {
            if (!saved) track("apartment_saved", apt.id);
            toggleFavourite(apt.id);
          }}
            aria-label={saved ? t.saved : t.save} title={saved ? t.saved : t.save}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 20.5s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.7c0 5.6-7.5 10.2-7.5 10.2z" />
            </svg>
          </button>
          <button className="icon" onClick={onClose} aria-label={t.close} title={`${t.close} (Esc)`}>×</button>
        </div>
      </header>

      <div ref={body} className="details-body" onScroll={(e) => { if (!full && e.currentTarget.scrollTop > 24) setFull(true); }}>
        <div className="price-row">
          <div>
            <span className="muted">{t.factPrice}</span>
            <strong>{formatPriceIn(apt.price, t)}</strong>
          </div>
          <div className="apt-steps" role="group" aria-label={t.onTheFloor}>
            <button className="icon" onClick={() => onSelect(prev)} aria-label={`${t.previous}: ${prev.number}`}
              title={`${t.previous}: ${prev.number} (←)`}>‹</button>
            <button className="icon" onClick={() => onSelect(next)} aria-label={`${t.next}: ${next.number}`}
              title={`${t.next}: ${next.number} (→)`}>›</button>
          </div>
        </div>

        <dl className="fact-tiles">
          <div><dt>{t.factArea}</dt><dd>{formatArea(apt.area_m2)}</dd></div>
          <div><dt>{t.factRooms}</dt><dd>{apt.room_count}</dd></div>
          <div><dt>{t.factBedrooms}</dt><dd>{apt.bedrooms}</dd></div>
          <div><dt>{t.floorLegend}</dt><dd>{apt.floor}</dd></div>
        </dl>

        <div className="explore">
          {onInside && apt.rooms.length > 0 && (
            <button className="primary" onClick={() => onInside("dollhouse")} disabled={busy} aria-busy={opening === "dollhouse"}>
              {opening === "dollhouse" ? <i className="spinner" aria-hidden="true" /> : <Icon name="inside" />}
              <span>{opening === "dollhouse" ? `${t.preparing}…` : t.viewInside}</span>
            </button>
          )}
          {onInside && hasBalcony && (
            <button onClick={() => onInside("balcony")} disabled={busy} aria-busy={opening === "balcony"}>
              {opening === "balcony" ? <i className="spinner" aria-hidden="true" /> : <Icon name="balcony" />}
              <span>{opening === "balcony" ? `${t.preparing}…` : t.viewBalcony}</span>
            </button>
          )}
          <button onClick={() => onShowFloor(inFloorView ? null : apt.floor, apt.tower)}>
            <Icon name="floor" /><span>{inFloorView ? t.backToTower : t.showFloor}</span>
          </button>
        </div>

        {apt.rooms.length > 0 && (
          <section className="details-section">
            <div className="section-head">
              <h3>{t.plan}</h3>
              <button className="ghost small" onClick={() => setBigPlan(true)}><Icon name="expand" />{t.enlargePlan}</button>
            </div>
            <button className="plan-frame" onClick={() => setBigPlan(true)} aria-label={t.enlargePlan}>
              {rendered ? <UnitRender levels={levels!} catalog={catalog} apt={apt} />
                : <ApartmentPlan catalog={catalog} apt={apt} key={lang} />}
            </button>
            <p className="plan-note">{planNote(apt, t)}</p>
          </section>
        )}

        <section className="details-section">
          <h3>{t.roomsTitle}</h3>
          <ul className="room-list">
            {apt.rooms.map((r, i) => {
              const mode = r.kind === "balcony" ? "balcony" : i;
              const content = <>
                <i style={{ background: ROOM_FILL[r.kind] }} />
                <span>{roomName(r, t)} {lang !== "az" && <span className="muted">{r.name}</span>}</span>
                <strong>{formatArea(r.area_m2)}</strong>
              </>;
              return <li key={i}>
                {onInside ? (
                  <button type="button" className="visit-room" onClick={() => onInside(mode)}
                    aria-label={`${t.goTo} ${roomName(r, t)} · ${formatArea(r.area_m2)}`} disabled={busy} aria-busy={opening === mode}>
                    {content}
                    {opening === mode ? <i className="spinner" aria-hidden="true" /> : <span aria-hidden="true">›</span>}
                  </button>
                ) : content}
              </li>;
            })}
          </ul>
        </section>

        <section className="details-section">
          <h3>{t.sameLayout}</h3>
          <div className="same-layout">
            {sameType.map((a) => (
              <button key={a.id} aria-pressed={a.id === apt.id} onClick={() => onSelect(a)}
                style={{ "--status": STATUS[a.status].color } as CSSProperties}
                title={`${a.number} · ${t.status[a.status]}`} aria-label={`${t.floor(a.floor)}, ${a.number}, ${t.status[a.status]}`}>
                <span>{a.floor}</span><i />
              </button>
            ))}
          </div>
        </section>

        <section className="details-section">
          <h3>{t.onTheFloor}</h3>
          <FloorMiniMap catalog={catalog} apt={apt} />
        </section>
      </div>

      <footer className="details-actions">
        {apt.status === "sold" ? <p className="sold-note">{t.soldOut}</p>
          : onEnquire && <button className="primary apply" onClick={() => onEnquire(apt)}>{t.applyNow}</button>}
        <button className="icon-text" onClick={() => onBrochure(apt)} title={t.downloadPdf} aria-label={t.downloadPdf}>
          <Icon name="pdf" /><span>PDF</span>
        </button>
        <button className="icon-text" onClick={copyLink} title={copied ? t.linkCopied : t.copyLink} aria-label={copied ? t.linkCopied : t.copyLink}>
          <Icon name={copied ? "check" : "link"} /><span>{copied ? t.linkCopied : t.copyLink}</span>
        </button>
      </footer>

      {bigPlan && apt.rooms.length > 0 && createPortal(
        <div className="dialog-backdrop plan-dialog" onClick={() => setBigPlan(false)}
          onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setBigPlan(false); } }}>
          <div className="panel big-plan" role="dialog" aria-modal="true" aria-label={t.planOf(apt.number)} onClick={(e) => e.stopPropagation()}>
            <header>
              <div>
                <p className="eyebrow">{t.eyebrow(apt.tower, apt.floor, apt.type)}</p>
                <h2>{t.apartment(apt.number)} · {formatArea(apt.area_m2)}</h2>
              </div>
              <button className="icon" autoFocus onClick={() => setBigPlan(false)} aria-label={t.close}>×</button>
            </header>
            {rendered ? <UnitRender levels={levels!} catalog={catalog} apt={apt} />
              : <ApartmentPlan catalog={catalog} apt={apt} key={`big-${lang}`} />}
            <p className="plan-note">{planNote(apt, t)}</p>
          </div>
        </div>,
        // Over the whole catalog: the panel's blur would otherwise hold the dialog inside it.
        aside.current?.closest(".catalog") ?? document.body,
      )}
    </aside>
  );
}

/** The apartment's plan from above, north up: floor finishes, walls with
 *  windows and doors, furniture, and each room's name and area.
 *  Building metres are the SVG units, with y flipped. */
export function ApartmentPlan({ catalog, apt }: { catalog: Catalog; apt: Apartment }) {
  const t = useT();
  const id = useId().replace(/:/g, "");
  const outline = cellsOf(catalog, apt).map((c) => c.rect);
  const x0 = Math.min(...outline.map((r) => r[0])), x1 = Math.max(...outline.map((r) => r[2]));
  const y0 = Math.min(...outline.map((r) => r[1])), y1 = Math.max(...outline.map((r) => r[3]));
  const pad = 0.6;
  const { walls, doors, items } = interiorOf(catalog, apt);

  return (
    <svg className="plan" viewBox={`${x0 - pad} ${-pad - 1.3} ${x1 - x0 + 2 * pad} ${y1 - y0 + 2 * pad + 1.3}`}
      role="img" aria-label={t.planOf(apt.number)}>
      <FinishDefs id={id} />
      <RoomFloors rooms={apt.rooms} Y={y1} id={id} />
      <FurnitureDrawing items={items} Y={y1} />
      <WallsDrawing walls={walls} Y={y1} />
      <DoorsDrawing doors={doors} Y={y1} />
      {apt.rooms.map((room, i) => {
        const [cx, cy] = roomAnchor(room);
        const [a, b, c, d] = room.rects.reduce((p, q) => ((q[2] - q[0]) * (q[3] - q[1]) > (p[2] - p[0]) * (p[3] - p[1]) ? q : p));
        const area = `${room.area_m2.toFixed(1)} m²`;
        const name = roomName(room, t);
        // Fit the longer of the two lines into the room, but never larger than 0.45 m.
        const size = Math.min(0.45, (0.85 * (c - a)) / (0.62 * Math.max(name.length, area.length)), (d - b) / 2.6);
        return (
          <text key={i} x={cx} y={y1 - cy} fontSize={size} textAnchor="middle" className="plan-label">
            <tspan x={cx} dy={-0.1 * size}>{name}</tspan>
            <tspan x={cx} dy={1.15 * size} className="plan-area">{area}</tspan>
          </text>
        );
      })}
      <Compass x={x1 + pad - 0.6} y={-0.85} size={0.4} northBearing={catalog.site.north_bearing} letter={t.compassPoints[0]} />
    </svg>
  );
}

/** A north arrow for drawings with the building's back (+y) up: true north
 *  sits at -north_bearing from up. */
function Compass({ x, y, size, northBearing, letter }: { x: number; y: number; size: number; northBearing: number; letter: string }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${-northBearing})`} className="compass">
      <path d={`M0 ${-size}L${size * 0.4} ${size * 0.6}L0 ${size * 0.28}L${-size * 0.4} ${size * 0.6}Z`} />
      <text y={-size * 1.2} fontSize={size * 0.85} textAnchor="middle">{letter}</text>
    </g>
  );
}

/** The apartment's floor of its tower from above, north up (as it stands on
 *  the site), with this apartment filled in. */
export function FloorMiniMap({ catalog, apt }: { catalog: Catalog; apt: Apartment }) {
  const t = useT();
  const tower = catalog.towerById.get(apt.tower)!;
  const [tx0, ty0, tx1, ty1] = tower.rect;
  const [width, depth] = [tx1 - tx0, ty1 - ty0];
  const mine = new Set(apt.cells);
  const cells = catalog.cells.filter((c) => c.floor === apt.floor && c.tower === apt.tower);
  const core = catalog.corePlan?.floors.includes(apt.floor) ? catalog.corePlan.towers[apt.tower] : null;
  return (
    <svg className="minimap" viewBox={`${tx0 - 1} -3.4 ${width + 2} ${depth + 8.6}`} role="img"
      aria-label={t.positionOf(apt.number, apt.floor, apt.tower)}>
      {cells.map((c) => {
        const [x0, y0, x1, y1] = c.rect;
        const owner = catalog.apartmentByCell.get(c.id);
        const fill = mine.has(c.id) ? "var(--accent)" : c.kind === "core" ? "var(--map-core)" : owner ? "var(--map-unit)" : "var(--map-empty)";
        return <rect key={c.id} x={x0} y={ty1 - y1} width={x1 - x0} height={y1 - y0} fill={fill} />;
      })}
      {core && <g className="minimap-core"><CoreDrawing features={core} Y={ty1} treads={9} /></g>}
      <rect x={tx0} y={0} width={width} height={depth} fill="none" stroke="var(--text)" strokeWidth={0.35} />
      <text x={tx0 + width / 2} y={depth + 4.6} textAnchor="middle" className="minimap-label">
        {tower.turn ? t.backStreet : t.frontStreet}
      </text>
      <Compass x={tx1 - 0.8} y={-1.3} size={0.9} northBearing={catalog.site.north_bearing} letter={t.compassPoints[0]} />
    </svg>
  );
}
