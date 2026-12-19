import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { formatArea, STATUS, type Catalog } from "../catalog/catalog";
import type { Apartment, Status } from "../catalog/types";
import { formatPriceIn, useT } from "../i18n";
import { PlanThumb, UnitGrid } from "./Units";
import { FloorRender, useLevels } from "../levels/renders";

const TOUCH = typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches;
const NARROW = () => typeof matchMedia !== "undefined" && matchMedia("(max-width: 719px)").matches;

export interface GridPosition {
  apt: Apartment;
  view: "grid" | "plan";
  rooms: number | null;
}

interface Props {
  resume: GridPosition | null;
  catalog: Catalog;
  /** The filter results, or null when no filter is on: the rest are faded. */
  matching: Set<string> | null;
  selectedId: string | null;
  /** The tower in focus in the 3D view: the tab the grid opens on. */
  tower: string | null;
  floor: number | null;
  onClear: () => void;
  /** Opened to choose an apartment to look inside (the walk-through module). */
  forInside: boolean;
  onOpen: (position: GridPosition) => void;
  onClose: () => void;
}

/** The availability "chessboard" for buyers: a tower (or all of them) floor by
 *  floor, its nine apartments along each floor, coloured by status, faded
 *  where the filters or the room chips leave them out. Pointing at one (or a
 *  first tap on a phone) shows its plan and facts below with an Open button;
 *  a click (or a second tap) opens it and flies to it. Read only. */
export function AvailabilityGrid({ resume, catalog, matching, selectedId, tower, floor, onClear, forInside, onOpen, onClose }: Props) {
  const t = useT();
  const towers = catalog.towers.map((x) => x.id);
  // Phones show one tower at a time; a desktop shows all three unless one is in focus.
  const selected = resume?.apt ?? (selectedId ? catalog.apartmentById.get(selectedId) : null);
  const [tab, setTab] = useState<string | null>(() => {
    if (resume) return resume.apt.tower;
    const matches = matching && towers.filter((id) => catalog.apartments.some((a) => a.tower === id && matching.has(a.id)));
    if (matches?.length && (!tower || !matches.includes(tower))) {
      return NARROW() || matches.length === 1 ? matches[0] : null;
    }
    return tower ?? (NARROW() ? towers[0] : null);
  });
  const [rooms, setRooms] = useState<number | null>(resume?.rooms ?? null);
  // Two views: the grid of every floor, or one floor as its furnished plan.
  const levels = useLevels();
  const [view, setView] = useState<"grid" | "plan">(resume?.view ?? "grid");
  const open = (apt: Apartment) => onOpen({ apt, view, rooms });
  const left = (a: Apartment) => (!!matching && !matching.has(a.id)) || (rooms !== null && a.room_count !== rooms);
  const firstMatch = catalog.apartments.find((a) => (!tab || a.tower === tab) && !left(a));
  const planTower = tab ?? (selected && !left(selected) ? selected.tower : firstMatch?.tower) ?? towers[0];
  const planFloors = useMemo(() => [...new Set(catalog.apartments.filter((a) => a.tower === planTower).map((a) => a.floor))].sort((a, b) => b - a),
    [catalog, planTower]);
  const [planFloor, setPlanFloor] = useState<number | null>(null);
  const current = selected?.floor ?? floor;
  const currentMatches = current !== null && catalog.apartments.some((a) =>
    a.tower === planTower && a.floor === current && !left(a));
  const floorShown = planFloor !== null && planFloors.includes(planFloor) ? planFloor
    : currentMatches ? current : (matching || rooms !== null) && firstMatch ? firstMatch.floor
      : planFloors[Math.floor(planFloors.length / 2)];
  const plan = view === "plan" && !!levels;
  const [hovered, setHovered] = useState<Apartment | null>(null);
  const [preview, setPreview] = useState<Apartment | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const roomCounts = useMemo(() => [...new Set(catalog.apartments.map((a) => a.room_count))].sort(), [catalog]);
  const counts = new Map<string, number>();
  let total = 0;
  for (const a of catalog.apartments) {
    if (a.status !== "available" || left(a)) continue;
    counts.set(a.tower, (counts.get(a.tower) ?? 0) + 1);
    total++;
  }
  // Switching tabs or filters must never leave an Open button for a
  // previously previewed apartment in another tower or on another floor.
  useEffect(() => { setPreview(null); setHovered(null); }, [tab, rooms, view, floorShown, matching]);
  const visibleSelection = selected && (!tab || selected.tower === tab) && (!plan || selected.floor === floorShown)
    && !left(selected) ? selected : null;
  const shown = hovered ?? preview ?? visibleSelection;
  const picked = (a: Apartment) => a.id === (preview?.id ?? visibleSelection?.id);

  // Bring a low floor into view when the grid opens or a filter changes.
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const target = root.querySelector<HTMLElement>(".picked:not(.dim), .floor-chips [aria-pressed=true]")
      ?? (matching && root.querySelector<HTMLElement>(".grid-cell:not(.dim)"));
    if (!target) return;
    const frame = requestAnimationFrame(() => target.scrollIntoView({ block: "center", inline: "nearest" }));
    return () => cancelAnimationFrame(frame);
  }, [tab, rooms, plan, matching, levels]);

  const onCell = (a: Apartment) => {
    // A first tap previews it below; the same tap again (or Open) opens it.
    if (TOUCH && preview?.id !== a.id) setPreview(a);
    else open(a);
  };

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div ref={ref} className={plan ? "panel availability plan-view" : "panel availability"} role="dialog" aria-modal="true" aria-label={t.modGrid} tabIndex={-1}
        onClick={(e) => e.stopPropagation()} onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            onClose();
          }
        }}>
        <header>
          <div className="availability-title">
            <h2>{t.modGrid}</h2>
            <p className="muted">{forInside ? t.pickToGoInside : TOUCH ? t.gridHintTouch : t.gridHint}</p>
          </div>
          {(matching || rooms !== null) && <button className="link reset-grid" onClick={() => {
            setRooms(null);
            setPlanFloor(null);
            onClear();
          }}>{t.clearFilters}</button>}
          <button className="icon close" onClick={onClose} aria-label={t.close}>×</button>
        </header>
        <div className="availability-tools">
          <div className="segmented tower-tabs" role="group" aria-label={t.towerLegend}>
            <button aria-pressed={tab === null} onClick={() => { setTab(null); setView("grid"); }}>
              <span>{t.allTowers}</span>
              <small>{total}</small>
            </button>
            {towers.map((id) => (
              <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)}
                aria-label={`${t.tower(id)}: ${t.available(counts.get(id) ?? 0)}`}>
                <span>{t.tower(id)}</span>
                <small>{counts.get(id) ?? 0}</small>
              </button>
            ))}
          </div>
          {levels && (
            <div className="segmented small" role="group" aria-label={t.modGrid}>
              <button aria-pressed={view === "grid"} onClick={() => setView("grid")}>{t.viewGrid}</button>
              <button aria-pressed={view === "plan"} onClick={() => {
                setView("plan");
                setTab(preview?.tower ?? planTower);
                if (preview) setPlanFloor(preview.floor);
              }}>{t.viewFloorPlan}</button>
            </div>
          )}
          <div className="segmented room-chips" role="group" aria-label={t.roomsLegend}>
            <button aria-pressed={rooms === null} onClick={() => setRooms(null)}>{t.any}</button>
            {roomCounts.map((n) => (
              <button key={n} aria-pressed={rooms === n} onClick={() => { setRooms(rooms === n ? null : n); setPlanFloor(null); }}>{t.roomsShort(n)}</button>
            ))}
          </div>
          <ul className="legend-inline" aria-label={t.legend}>
            {(Object.keys(STATUS) as Status[]).map((s) => (
              <li key={s} style={{ "--status": STATUS[s].color } as CSSProperties}><i />{t.status[s]}</li>
            ))}
          </ul>
        </div>
        {plan ? (
          <div className="floor-view">
            <div className="floor-chips" role="group" aria-label={t.floorLegend}>
              {planFloors.map((n) => <button key={n} aria-pressed={n === floorShown} onClick={() => setPlanFloor(n)}>{n}</button>)}
            </div>
            <FloorRender levels={levels!} catalog={catalog} tower={planTower} floor={floorShown} onCell={onCell}
              onHover={TOUCH ? undefined : setHovered} picked={picked} dimmed={left} />
          </div>
        ) : <UnitGrid apartments={catalog.apartments} towers={tab ? [tab] : undefined} onCell={onCell} onHover={TOUCH ? undefined : setHovered}
          picked={picked} dimmed={left} />}
        <footer className="grid-info" aria-live="polite">
          {shown ? (
            <>
              <PlanThumb catalog={catalog} apt={shown} />
              <div className="grid-info-facts">
                <strong>{t.apartment(shown.number)}</strong>
                <span className="muted">{t.eyebrow(shown.tower, shown.floor, shown.type)}</span>
                <span>{t.rooms(shown.room_count)} · {formatArea(shown.area_m2)} · {formatPriceIn(shown.price, t)}</span>
                <span className="status-line"><i style={{ background: STATUS[shown.status].color }} /> {t.status[shown.status]}</span>
              </div>
              <button className="primary open-apt" onClick={() => open(shown)}>{forInside ? t.lookInside : t.openApartment}</button>
            </>
          ) : <span className="muted">{!firstMatch ? t.noResults : TOUCH ? t.gridTapFirst : t.gridPoint}</span>}
        </footer>
      </div>
    </div>
  );
}
