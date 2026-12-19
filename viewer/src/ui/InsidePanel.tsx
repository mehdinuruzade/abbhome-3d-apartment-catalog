import { useId, useState, type RefObject } from "react";
import { cellsOf, roomAnchor, type Catalog } from "../catalog/catalog";
import { doorLeafTip, interiorOf } from "../catalog/interior";
import type { Apartment, RoomKind } from "../catalog/types";
import { roomName, useT } from "../i18n";
import { balconyOf, type Finish, type InsideMode } from "../viewer/shared";

/** The camera bar's buttons inside an apartment: the dollhouse, a room to
 *  stand in, the balcony, the finishing package, and the way out. */
export function InsideControls({ apt, balconies, onBalconyChange, night, toggleNight, mode, onMode, onReset, finish, onFinish, onLeave }: {
  balconies: Apartment[]; onBalconyChange: (apt: Apartment) => void; night: boolean; toggleNight: () => void;
  apt: Apartment; mode: InsideMode; onMode: (m: InsideMode) => void;
  onReset: () => void; finish: Finish; onFinish: (f: Finish) => void; onLeave: () => void;
}) {
  const t = useT();
  const balcony = balconyOf(apt);
  return (
    <>
      <button aria-pressed={mode === "dollhouse"} onClick={() => onMode("dollhouse")}>{t.dollhouse}</button>
      <label className="choose-room">
        <span aria-hidden="true">{t.roomsLegend}</span>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
        <select aria-label={t.standIn} value={typeof mode === "number" ? mode : ""}
          onChange={(e) => {
            if (e.target.value === "") return;
            onMode(+e.target.value);
            if (!e.target.matches(":focus-visible")) e.target.blur();
          }}>
          <option value="" disabled>{t.standIn}…</option>
          {apt.rooms.map((r, i) => r.kind !== "balcony" && (
            <option key={i} value={i}>{roomName(r, t)} · {r.area_m2.toFixed(1)} m²</option>
          ))}
        </select>
      </label>
      {mode === "balcony" ? (
        <select className="balcony-floor" aria-label={t.floorLegend} value={apt.id}
          onChange={(e) => {
            const next = balconies.find((a) => a.id === e.target.value);
            if (next) onBalconyChange(next);
          }}>
          {balconies.map((a) => <option key={a.id} value={a.id}>{t.floor(a.floor)}</option>)}
        </select>
      ) : balcony >= 0 && <button onClick={() => onMode("balcony")}>{t.balconyView}</button>}
      <span className="bar-divider" aria-hidden="true" />
      {mode === "balcony" ? (
        <>
          <button className="balcony-light" onClick={toggleNight} aria-label={night ? t.toDay : t.toNight}>
            <span>{night ? t.toDay : t.toNight}</span><span>{night ? t.day : t.night}</span>
          </button>
          <button onClick={onReset}>{t.reset}</button>
        </>
      ) : (
        <div className="segmented finish" role="group" aria-label={t.finish}>
          <button aria-pressed={finish === "light"} onClick={() => onFinish("light")}>{t.finishLight}</button>
          <button aria-pressed={finish === "dark"} onClick={() => onFinish("dark")}>{t.finishDark}</button>
        </div>
      )}
      <button onClick={onLeave}>{t.exitInside}</button>
    </>
  );
}

// Compact plan symbols for rooms too narrow for their translated name.
const planSymbols: Record<RoomKind, string> = {
  hall: "M3 21h18M6 21V3h12v18M14 12h1",
  bedroom: "M3 20V6h18v14M3 17h18M3 12h18M7 9h3m4 0h3",
  bathroom: "M2 12h20M4 12v3a4 4 0 0 0 4 4h8a4 4 0 0 0 4-4v-3M5 12V6a3 3 0 0 1 6 0M8 19v2m8-2v2",
  kitchen: "M4 3v6q3 4 6 0V3M7 3v18M18 21V3q-5 3-4 11h4",
  living: "M5 11V8a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v3M6 20v-2m12 2v-2M3 11h4v3h10v-3h4v7H3z",
  balcony: "M3 9h18M4 19h16M6 9v10m4-10v10m4-10v10m4-10v10M8 6V3h8v3",
};

/** The apartment's plan in the corner while inside: click a room to stand in
 *  it; while standing, an arrow shows where you are and which way you look
 *  (moved by the scene every frame through `marker`). Drawn in building
 *  metres, y up. */
export function MiniPlan({ catalog, apt, mode, finish, onRoom, marker }: {
  catalog: Catalog; apt: Apartment; mode: InsideMode; finish: Finish; onRoom: (i: number) => void;
  marker: RefObject<SVGGElement>;
}) {
  const t = useT();
  const [collapsed, setCollapsed] = useState(() => matchMedia("(max-width: 920px), (max-height: 500px)").matches);
  const [preview, setPreview] = useState<number | null>(null);
  const rects = cellsOf(catalog, apt).map((c) => c.rect);
  const x0 = Math.min(...rects.map((r) => r[0])) - 0.4, x1 = Math.max(...rects.map((r) => r[2])) + 0.4;
  const y0 = Math.min(...rects.map((r) => r[1])) - 0.4, y1 = Math.max(...rects.map((r) => r[3])) + 0.4;
  const here = typeof mode === "number" ? mode : mode === "balcony" ? balconyOf(apt) : -1;
  const { walls, doors } = interiorOf(catalog, apt);
  const id = useId();
  const scale = Math.max(x1 - x0, y1 - y0) / 220;
  const current = apt.rooms[here];
  const caption = apt.rooms[preview ?? here];
  return (
    <div className={collapsed ? "panel mini-plan collapsed" : "panel mini-plan"} data-finish={finish}>
      <button className="plan-toggle" aria-expanded={!collapsed} aria-controls={id} onClick={() => {
        setPreview(null);
        setCollapsed(!collapsed);
      }}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3h18v18H3zM3 13h7V3m0 10h5m3 0h3M9 21v-4" /></svg>
        <span>{t.plan}</span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d={collapsed ? "m6 15 6-6 6 6" : "m6 9 6 6 6-6"} /></svg>
      </button>
      <svg id={id} className="mini-map" viewBox={`${x0} ${-y1} ${x1 - x0} ${y1 - y0}`} role="group" aria-label={t.miniPlan}>
        <defs>
          <linearGradient id={`${id}-sight`}>
            <stop stopColor="#0868ff" stopOpacity=".65" />
            <stop offset="1" stopColor="#0868ff" stopOpacity="0" />
          </linearGradient>
        </defs>
        <g transform="scale(1 -1)">
          {apt.rooms.map((room, i) => (
            <g key={i} className={i === here ? "mini-room here" : "mini-room"} role="button" tabIndex={0}
              aria-current={i === here ? "location" : undefined} aria-label={`${t.goTo} ${roomName(room, t)} · ${room.area_m2.toFixed(1)} m²`}
              onMouseEnter={() => setPreview(i)} onMouseLeave={() => setPreview(null)}
              onFocus={() => setPreview(i)} onBlur={() => setPreview(null)}
              onClick={() => { setPreview(null); onRoom(i); }} onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onRoom(i); }
              }}>
              {room.rects.map(([a, b, c, d], k) => (
                <rect key={k} x={a} y={b} width={c - a} height={d - b} />
              ))}
            </g>
          ))}
          <g className="mini-walls" aria-hidden="true">
            {walls.map(({ a, b, kind }, i) => (
              <line key={i} className={kind} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} />
            ))}
            {doors.map((door, i) => {
              const [x, y] = doorLeafTip(door);
              return <line key={i} className={door.entrance ? "entry" : "leaf"}
                x1={door.hinge[0]} y1={door.hinge[1]} x2={x} y2={y} />;
            })}
          </g>
          {current && (
            <g ref={marker} aria-label={t.youAreHere} pointerEvents="none">
              <g transform={`scale(${scale})`}>
                <path d="M0 0L40 -25V25Z" fill={`url(#${id}-sight)`} />
                <circle r="8.5" fill="#1261ec" fillOpacity=".22" />
                <circle r="5.5" fill="#1261ec" stroke="white" strokeWidth="2" />
              </g>
            </g>
          )}
        </g>
        {apt.rooms.map((room, i) => {
          // The current room is named below the map to leave the marker unobstructed.
          if (i === here) return null;
          const [x, y] = roomAnchor(room);
          const [a, b, c, d] = room.rects.reduce((p, q) => ((q[2] - q[0]) * (q[3] - q[1]) > (p[2] - p[0]) * (p[3] - p[1]) ? q : p));
          const name = roomName(room, t);
          const lines = name.length * 6.5 * scale > c - a ? name.split(/ (?=[^ ]+$)/) : [name];
          const size = Math.min(11.5 * scale, (c - a) * 1.45 / Math.max(...lines.map((l) => l.length)), (d - b) * 0.65 / lines.length);
          if (size < 9.5 * scale) {
            const side = Math.min(17 * scale, (c - a) * 0.75, (d - b) * 0.75);
            return <path key={i} className="mini-symbol" d={planSymbols[room.kind]} aria-hidden="true"
              transform={`translate(${x} ${-y}) scale(${side / 24}) translate(-12 -12)`} />;
          }
          return <text key={i} fontSize={size} textAnchor="middle" dominantBaseline="middle" aria-hidden="true">
            {lines.map((line, j) => <tspan key={j} x={x} y={-y + (j - (lines.length - 1) / 2) * size * 1.15}>{line}</tspan>)}
          </text>;
        })}
      </svg>
      {!collapsed && <div className="mini-location" data-preview={preview !== null && preview !== here}>
        <span>{caption ? roomName(caption, t) : apt.number}</span><strong>{(caption ?? apt).area_m2.toFixed(1)} m²</strong>
      </div>}
    </div>
  );
}
