import { useMemo, type CSSProperties } from "react";
import { cellsOf, ROOM_FILL, STATUS, type Catalog } from "../catalog/catalog";
import type { Apartment } from "../catalog/types";
import { formatPriceIn, useT } from "../i18n";
import { outlineRects } from "../viewer/shapes";
import { levelUrl, useLevels } from "../levels/renders";

/** An apartment's plan, small: its rooms in their floor colours with their
 *  outlines, north up as on the site. For cards, the hover card and lists
 *  (the full drawing with furniture is in the details panel). */
export function PlanThumb({ catalog, apt, className = "plan-thumb" }: { catalog: Catalog; apt: Apartment; className?: string }) {
  // The furnished render of this apartment's type (turned for a tower built
  // turned round); the drawn outline below where there is no render.
  const unit = useLevels()?.units[apt.type];
  const drawn = <DrawnThumb catalog={catalog} apt={apt} className={className} />;
  if (!unit) return drawn;
  const turn = !!catalog.towerById.get(apt.tower)?.turn;
  return <img className={`${className} photo`} src={levelUrl(unit.image)} alt="" decoding="async" loading="lazy"
    style={turn ? { transform: "rotate(180deg)" } : undefined} />;
}

function DrawnThumb({ catalog, apt, className }: { catalog: Catalog; apt: Apartment; className: string }) {
  const shape = useMemo(() => {
    const rects = cellsOf(catalog, apt).map((c) => c.rect);
    const x0 = Math.min(...rects.map((r) => r[0])), x1 = Math.max(...rects.map((r) => r[2]));
    const y0 = Math.min(...rects.map((r) => r[1])), y1 = Math.max(...rects.map((r) => r[3]));
    // The outline of the whole apartment, drawn over the rooms.
    const edges = outlineRects([rects], 0);
    let d = "";
    for (let i = 0; i < edges.length; i += 2) d += `M${edges[i][0]} ${y1 - edges[i][1]}L${edges[i + 1][0]} ${y1 - edges[i + 1][1]}`;
    return { x0, x1, y0, y1, d };
  }, [catalog, apt]);
  const { x0, x1, y0, y1, d } = shape;
  const pad = 0.3;
  return (
    <svg className={className} viewBox={`${x0 - pad} ${-pad} ${x1 - x0 + 2 * pad} ${y1 - y0 + 2 * pad}`} aria-hidden="true">
      {apt.rooms.flatMap((room, i) => room.rects.map(([a, b, c, e], k) => (
        <rect key={`${i}-${k}`} x={a} y={y1 - e} width={c - a} height={e - b} fill={ROOM_FILL[room.kind]}
          stroke="#6b727a" strokeWidth={0.06} />
      )))}
      <path d={d} fill="none" stroke="#2b2f36" strokeWidth={0.22} strokeLinecap="square" />
    </svg>
  );
}

/** Each tower's floors top to bottom with its apartments along each floor in
 *  their order round it, coloured by status (the "chessboard"). Used read only
 *  by buyers (the availability grid) and to pick apartments in the back office. */
export function UnitGrid({ apartments, onCell, onHover, picked, dimmed, towers }: {
  apartments: Apartment[];
  onCell: (apt: Apartment) => void;
  onHover?: (apt: Apartment | null) => void;
  /** Ringed (selected in the back office, or the open apartment). */
  picked?: (apt: Apartment) => boolean;
  /** Faded (left out by the buyer's filters). */
  dimmed?: (apt: Apartment) => boolean;
  /** Only these towers (default all). */
  towers?: string[];
}) {
  const t = useT();
  const shown = towers ?? [...new Set(apartments.map((a) => a.tower))].sort();
  return (
    <div className="unit-grids" onMouseLeave={() => onHover?.(null)}>
      {shown.map((tower) => {
        const mine = apartments.filter((a) => a.tower === tower);
        const floors = [...new Set(mine.map((a) => a.floor))].sort((a, b) => b - a);
        return (
          <div key={tower} className="unit-grid" role="group" aria-label={t.tower(tower)}>
            <h3>{t.tower(tower)}</h3>
            {floors.map((f) => (
              <div key={f} className="grid-row">
                <span className="grid-floor">{f}</span>
                {mine.filter((a) => a.floor === f).sort((a, b) => a.number.localeCompare(b.number)).map((a) => {
                  const classes = ["grid-cell", picked?.(a) && "picked", dimmed?.(a) && "dim"].filter(Boolean).join(" ");
                  return (
                    <button key={a.id} className={classes} style={{ "--status": STATUS[a.status].color } as CSSProperties}
                      onClick={() => onCell(a)} onMouseEnter={() => onHover?.(a)} onFocus={() => onHover?.(a)}
                      aria-label={`${a.number}, ${t.rooms(a.room_count)}, ${a.area_m2.toFixed(1)} m², ${t.status[a.status]}, ${formatPriceIn(a.price, t)}`}>
                      <strong>{a.number.split("-")[1]}</strong>
                      <small>{a.price === null ? a.type : `${Math.round(a.price / 1000)}k`}</small>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}
