import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { formatArea, STATUS, type Catalog } from "../catalog/catalog";
import type { Filters } from "../catalog/filters";
import type { Apartment, Status } from "../catalog/types";
import { formatPriceIn, useT, type Strings } from "../i18n";
import { PlanThumb } from "./Units";
import { DualRange } from "./DualRange";

interface Props {
  catalog: Catalog;
  apartments: Apartment[];
  /** The ones the filters let through, in list order. */
  matching: Apartment[];
  filters: Filters;
  open: Filters;                  // the "show everything" filters, for reset
  onChange: (f: Filters) => void;
  showStatus: boolean;
  onShowStatus: (on: boolean) => void;
  onShowResults: () => void;
  sheetOpen: boolean;
  onSheetOpen: () => void;
  onSheetClose: () => void;
  /** Saved apartments, oldest first. */
  saved: Apartment[];
  onCompare: () => void;
  /** A list row under the pointer or focus (null: none), and a click on it. */
  onHoverApartment: (apt: Apartment | null) => void;
  onSelect: (apt: Apartment) => void;
  selectedId: string | null;
  /** Fold the panel away (an apartment opened on a narrow screen). */
  fold: boolean;
}

const desktopLayout = "(min-width: 720px) and (min-height: 501px)";

/** Top left: the filters with the apartments they match as a list (hover a row
 *  to see it in 3D, click to fly there), and a second tab for saved ones.
 *  Tower, rooms, floor and area are always in view; price and status sit
 *  under "More filters". On a phone the open panel is a sheet that ends in a
 *  button to see the results on the building. */
export function FilterPanel(props: Props) {
  const { apartments, matching, filters, open, onChange, showStatus, onShowStatus, saved } = props;
  const t = useT();
  const search = useRef<HTMLInputElement>(null);
  const [desktopOpen, setDesktopOpen] = useState(() => matchMedia(desktopLayout).matches);
  const expanded = props.sheetOpen || desktopOpen;
  const [tab, setTab] = useState<"find" | "saved">("find");
  const [listOnly, setListOnly] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const scroll = useRef(0);
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => setLimit(PAGE), [matching.length, tab]);
  const toggle = () => {
    if (props.sheetOpen) props.onSheetClose();
    else if (matchMedia(desktopLayout).matches) setDesktopOpen(!desktopOpen);
    else props.onSheetOpen();
  };
  useEffect(() => {
    const desktop = matchMedia(desktopLayout);
    const resize = () => setDesktopOpen(desktop.matches && !props.fold);
    desktop.addEventListener("change", resize);
    return () => desktop.removeEventListener("change", resize);
  }, [props.fold]);
  const chooseApartment = (apt: Apartment) => {
    if (matchMedia("(max-width: 1180px), (max-height: 500px)").matches) setDesktopOpen(false);
    props.onSelect(apt);
  };
  const [more, setMore] = useState(() => filters.priceMin !== null || filters.priceMax !== null || filters.status !== null);
  useEffect(() => {
    if (props.fold) setDesktopOpen(false);
  }, [props.fold, props.selectedId]);
  // Return from a matching home to the same part of the list, even past page one.
  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return;
    el.scrollTop = scroll.current;
  }, [expanded, tab, listOnly]);
  const toggleList = () => {
    setListOnly(!listOnly);
    scroll.current = 0;
  };
  const roomCounts = [...new Set(apartments.map((a) => a.room_count))].sort((a, b) => a - b);
  const towers = [...new Set(apartments.map((a) => a.tower))].sort();
  const set = (patch: Partial<Filters>) => onChange({ ...filters, ...patch });
  const price = (value: string) => (value === "" || isNaN(+value) ? null : +value);
  const active = (Object.keys(filters) as (keyof Filters)[]).filter((k) => filters[k] !== open[k])
    .map((k) => (k.startsWith("floor") ? "floor" : k.startsWith("area") ? "area" : k.startsWith("price") ? "price" : k));
  const activeCount = new Set(active).size;
  const listProps = { ...props, onSelect: chooseApartment, limit, onMore: () => setLimit(limit + PAGE) };
  const results = <ResultList {...listProps} list={matching} empty={t.noResults} label={t.results} sortable />;

  const classes = ["panel filters", expanded && "expanded", props.sheetOpen && "sheet", listOnly && "list-only"];
  return (
    <section className={classes.filter(Boolean).join(" ")} aria-label={t.find}
      role={props.sheetOpen ? "dialog" : undefined} aria-modal={props.sheetOpen || undefined}>
      <button className="panel-toggle" aria-label={expanded ? t.close : t.find} aria-expanded={expanded} onClick={toggle}>
        <svg className="search-icon" viewBox="0 0 24 24" aria-hidden="true">
          {expanded ? <path d="M3 7h4m6 0h8M3 17h9m6 0h3M13 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM18 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z" />
            : <><circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5 21 21" /></>}
        </svg>
        <span className="panel-title">{t.find}</span>
        <span aria-live="polite" className={activeCount ? "count-pill on" : "count-pill"}>
          <span>{t.of(matching.length, apartments.length)}</span><strong>{matching.length}</strong>
        </span>
        <svg className="chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {expanded && (
        <>
          <div className="tabs" role="tablist" aria-label={t.find} onKeyDown={(e) => {
            if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
            e.preventDefault();
            const other = e.currentTarget.querySelector<HTMLButtonElement>('[aria-selected="false"]');
            other?.focus();
            other?.click();
          }}>
            <button role="tab" tabIndex={tab === "find" ? 0 : -1} aria-selected={tab === "find"} onClick={() => { setTab("find"); setListOnly(false); scroll.current = 0; }}>
              {t.findTab}{activeCount > 0 && <span className="tab-badge">{activeCount}</span>}
            </button>
            <button role="tab" tabIndex={tab === "saved" ? 0 : -1} aria-selected={tab === "saved"} onClick={() => { setTab("saved"); scroll.current = 0; }}>
              <span className="heart-mark" aria-hidden="true">♥</span> {t.savedTab(saved.length)}
            </button>
          </div>
          {tab === "find" ? (
            <div ref={body} className="filter-body" onScroll={(e) => { scroll.current = e.currentTarget.scrollTop; }}>
              <div className="unit-search">
                <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5 21 21" /></svg>
                <input ref={search} type="search" placeholder={t.searchApartment} aria-label={t.searchApartment}
                  value={filters.query} autoComplete="off" spellCheck={false} enterKeyHint="search"
                  onChange={(e) => set({ query: e.target.value.trimStart() })}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                    if (matching.length === 1) chooseApartment(matching[0]);
                    else if (matching.length && props.sheetOpen) setListOnly(true);
                    e.currentTarget.blur();
                  }} />
                {filters.query && <button aria-label={t.clearSelection} onClick={() => {
                  set({ query: "" });
                  search.current?.focus();
                }}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M6 18 18 6" /></svg></button>}
              </div>
              {filters.query && results}
              <fieldset>
                <legend>{t.towerLegend}</legend>
                <div className="chips">
                  {[null, ...towers].map((tw) => (
                    <button key={tw ?? "any"} aria-pressed={filters.tower === tw} onClick={() => set({ tower: tw })}>
                      {tw ?? t.any}
                    </button>
                  ))}
                </div>
              </fieldset>
              <fieldset>
                <legend>{t.roomsLegend}</legend>
                <div className="chips">
                  {[null, ...roomCounts].map((n) => (
                    <button key={n ?? "any"} aria-pressed={filters.rooms === n} onClick={() => set({ rooms: n })}>
                      {n === null ? t.any : n}
                    </button>
                  ))}
                </div>
              </fieldset>
              <fieldset>
                <legend className="range-legend"><span>{t.floorLegend}</span>
                  <output>{filters.floorMin === filters.floorMax ? filters.floorMin : `${filters.floorMin} – ${filters.floorMax}`}</output></legend>
                <DualRange min={open.floorMin} max={open.floorMax} low={filters.floorMin} high={filters.floorMax}
                  lowLabel={t.lowestFloor} highLabel={t.highestFloor} onChange={(lo, hi) => set({ floorMin: lo, floorMax: hi })} />
              </fieldset>
              <fieldset>
                <legend className="range-legend"><span>{t.areaLegend}</span>
                  <output>{filters.areaMin} – {filters.areaMax} m²</output></legend>
                <DualRange min={open.areaMin} max={open.areaMax} low={filters.areaMin} high={filters.areaMax}
                  lowLabel={t.smallestArea} highLabel={t.largestArea} onChange={(lo, hi) => set({ areaMin: lo, areaMax: hi })} />
              </fieldset>
              <button className="more-filters" aria-expanded={more} onClick={() => setMore(!more)}>
                <span>{more ? t.fewerFilters : t.moreFilters}</span>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
              </button>
              {more && (
                <>
                  <fieldset>
                    <legend>{t.priceLegend}</legend>
                    <div className="range price-range">
                      <input type="number" inputMode="numeric" aria-label={t.lowestPrice} placeholder={t.noLimit} min={0} step={5000}
                        value={filters.priceMin ?? ""} onChange={(e) => set({ priceMin: price(e.target.value) })} />
                      <span>{t.to}</span>
                      <input type="number" inputMode="numeric" aria-label={t.highestPrice} placeholder={t.noLimit} min={0} step={5000}
                        value={filters.priceMax ?? ""} onChange={(e) => set({ priceMax: price(e.target.value) })} />
                    </div>
                  </fieldset>
                  <fieldset>
                    <legend>{t.statusLegend}</legend>
                    <div className="chips">
                      <button aria-pressed={filters.status === null} onClick={() => set({ status: null })}>{t.any}</button>
                      {(Object.keys(STATUS) as Status[]).map((st) => (
                        <button key={st} aria-pressed={filters.status === st} onClick={() => set({ status: st })}
                          style={{ "--status": STATUS[st].color } as CSSProperties}>
                          <i className="dot" />{t.status[st]}
                        </button>
                      ))}
                    </div>
                  </fieldset>
                </>
              )}
              <label className="switch">
                <input type="checkbox" role="switch" checked={showStatus} onChange={(e) => onShowStatus(e.target.checked)} />
                <span className="track" aria-hidden="true" />
                <span>{t.showStatus}</span>
              </label>
              {activeCount > 0 && (
                <button className="clear-filters" onClick={() => onChange(open)}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
                  {t.clearFilters}
                </button>
              )}
              {!filters.query && results}
            </div>
          ) : (
            <div ref={body} className="filter-body" onScroll={(e) => { scroll.current = e.currentTarget.scrollTop; }}>
              <ResultList {...listProps} list={saved} empty={t.savedNone} label={t.compareTitle} />
              {saved.length > 0 && <button className="primary" onClick={props.onCompare}>{t.compare}</button>}
            </div>
          )}
          {tab === "find" && (
            <div className="search-actions">
              {listOnly && matching.length <= 1 && <button className="building-results" onClick={toggleList}>{t.filters}</button>}
              {matching.length > 1 && (
                <button className="building-results" onClick={props.onShowResults} aria-label={t.showOnBuilding(matching.length)}>
                  {t.modBuilding}
                </button>
              )}
              <button className="primary show-results" onClick={() => {
                if (!matching.length) { onChange(open); setListOnly(false); search.current?.focus(); }
                else if (matching.length === 1) chooseApartment(matching[0]);
                else toggleList();
              }}>
                {!matching.length ? t.clearFilters : matching.length === 1 ? `${t.openApartment} · ${matching[0].number}`
                  : listOnly ? t.filters : `${t.results} (${matching.length})`}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** "185k ₼" in the narrow list (the full price is in the panel); "–" on request. */
const shortPrice = (price: number | null, t: Strings) =>
  price === null ? "–" : `${new Intl.NumberFormat(t.locale, { maximumFractionDigits: 0 }).format(price / 1000)}k ₼`;

const VIEW_KEY = "catalog-results-view";
const PAGE = 24;

/** The apartments as cards with their plans (the default), or as a compact
 *  list; the choice is remembered in this browser. Cards come 24 at a time. */
type Sort = "floor" | "price" | "area";
const SORT_KEY = "catalog-results-sort";

function ResultList({ list: unsorted, empty, label, onHoverApartment, onSelect, selectedId, catalog, sortable, limit, onMore }:
  Props & { list: Apartment[]; empty: string; label: string; sortable?: boolean; limit: number; onMore: () => void }) {
  const t = useT();
  const [sort, setSort] = useState<Sort>(() => {
    try { return (localStorage.getItem(SORT_KEY) as Sort) || "floor"; } catch { return "floor"; }
  });
  const list = useMemo(() => {
    if (!sortable || sort === "floor") return unsorted;
    const copy = [...unsorted];
    if (sort === "area") copy.sort((a, b) => b.area_m2 - a.area_m2);
    else copy.sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity) || a.area_m2 - b.area_m2);
    return copy;
  }, [unsorted, sort, sortable]);
  const chooseSort = (v: Sort) => {
    setSort(v);
    try { localStorage.setItem(SORT_KEY, v); } catch { /* storage blocked */ }
  };
  const [view, setView] = useState<"cards" | "list">(() => {
    try { return localStorage.getItem(VIEW_KEY) === "list" ? "list" : "cards"; } catch { return "cards"; }
  });
  const choose = (v: "cards" | "list") => {
    setView(v);
    try { localStorage.setItem(VIEW_KEY, v); } catch { /* storage blocked */ }
  };
  if (list.length === 0) return <p role="status" className="muted results-empty">{empty}</p>;
  const cards = view === "cards";
  const shown = cards ? list.slice(0, limit) : list;
  const item = (a: Apartment) => ({
    "aria-current": a.id === selectedId || undefined,
    onMouseEnter: () => onHoverApartment(a), onFocus: () => onHoverApartment(a), onBlur: () => onHoverApartment(null),
    onClick: () => onSelect(a),
  });
  return (
    <div className="results-block">
      <div className="results-head">
        <span className="muted">{t.shownOf(shown.length, list.length)}</span>
        {sortable && (
          <select className="sort" value={sort} aria-label={t.sortBy} onChange={(e) => chooseSort(e.target.value as Sort)}>
            <option value="floor">{t.sortFloor}</option>
            <option value="price">{t.sortPrice}</option>
            <option value="area">{t.sortArea}</option>
          </select>
        )}
        <div className="segmented small" role="group" aria-label={label}>
          <button aria-pressed={cards} onClick={() => choose("cards")}>{t.viewCards}</button>
          <button aria-pressed={!cards} onClick={() => choose("list")}>{t.viewList}</button>
        </div>
      </div>
      <ul className={cards ? "results cards" : "results"} aria-label={label} onMouseLeave={() => onHoverApartment(null)}>
        {shown.map((a) => (
          <li key={a.id}>
            {cards ? (
              <button className="result-card" {...item(a)}>
                <PlanThumb catalog={catalog} apt={a} />
                <span className="result-facts">
                  <span className="result-top"><strong>{a.number}</strong>
                    <i style={{ background: STATUS[a.status].color }} title={t.status[a.status]} /></span>
                  <span>{t.roomsShort(a.room_count)} · {formatArea(a.area_m2)}</span>
                  <span className="muted">{t.floor(a.floor)} · {t.status[a.status]}</span>
                  <strong className="result-price">{formatPriceIn(a.price, t)}</strong>
                </span>
              </button>
            ) : (
              <button title={`${t.floor(a.floor)} · ${t.status[a.status]}`} {...item(a)}>
                <i style={{ background: STATUS[a.status].color }} title={t.status[a.status]} />
                <strong>{a.number}</strong>
                <span>{t.roomsShort(a.room_count)}</span>
                <span>{formatArea(a.area_m2)}</span>
                <span className="muted">{shortPrice(a.price, t)}</span>
              </button>
            )}
          </li>
        ))}
      </ul>
      {cards && limit < list.length && (
        <button className="link more" onClick={onMore}>{t.showMore(Math.min(PAGE, list.length - limit))}</button>
      )}
    </div>
  );
}
