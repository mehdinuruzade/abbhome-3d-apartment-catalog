import { useState, type RefObject } from "react";
import { cellsOf, ROOM_FILL, roomAnchor, type Catalog } from "../catalog/catalog";
import type { Apartment } from "../catalog/types";
import { roomName, useT } from "../i18n";
import { balconyOf, DARK_FLOORS, type Finish, type InsideMode } from "../viewer/shared";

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
        <span aria-hidden="true">{typeof mode === "number" ? `${apt.rooms[mode].area_m2.toFixed(1)} m²` : t.roomsLegend}</span>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
        <select aria-label={t.standIn} value={typeof mode === "number" ? mode : ""}
          onChange={(e) => e.target.value !== "" && onMode(+e.target.value)}>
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
  const rects = cellsOf(catalog, apt).map((c) => c.rect);
  const x0 = Math.min(...rects.map((r) => r[0])) - 0.4, x1 = Math.max(...rects.map((r) => r[2])) + 0.4;
  const y0 = Math.min(...rects.map((r) => r[1])) - 0.4, y1 = Math.max(...rects.map((r) => r[3])) + 0.4;
  const here = typeof mode === "number" ? mode : mode === "balcony" ? balconyOf(apt) : -1;
  return (
    <div className={collapsed ? "panel mini-plan collapsed" : "panel mini-plan"}>
      <button className="plan-toggle" aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
        {t.plan} <span aria-hidden="true">{collapsed ? "+" : "−"}</span>
      </button>
      <svg viewBox={`${x0} ${-y1} ${x1 - x0} ${y1 - y0}`} role="group" aria-label={t.miniPlan}>
        <g transform="scale(1 -1)">
          {apt.rooms.map((room, i) => (
            <g key={i} className={i === here ? "mini-room here" : "mini-room"} role="button" tabIndex={0}
              aria-label={`${t.goTo} ${roomName(room, t)}`} onClick={() => onRoom(i)}
              onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onRoom(i)}>
              {room.rects.map(([a, b, c, d], k) => (
                <rect key={k} x={a} y={b} width={c - a} height={d - b}
                  fill={finish === "dark" ? DARK_FLOORS[room.kind] : ROOM_FILL[room.kind]} />
              ))}
            </g>
          ))}
          {here >= 0 && (
            <g ref={marker} aria-label={t.youAreHere}>
              <path d="M0 0L2.4 -1.3A2.7 2.7 0 0 1 2.4 1.3Z" className="mini-cone" />
              <circle r={0.32} className="mini-dot" />
            </g>
          )}
        </g>
        {apt.rooms.map((room, i) => {
          const [x, y] = roomAnchor(room);
          const [a, , c] = room.rects.reduce((p, q) => ((q[2] - q[0]) * (q[3] - q[1]) > (p[2] - p[0]) * (p[3] - p[1]) ? q : p));
          const name = roomName(room, t);
          // Fit the name across the room, never larger than 0.62 m.
          const size = Math.min(0.62, (0.9 * (c - a)) / (0.6 * name.length));
          return <text key={i} x={x} y={-y} fontSize={size} textAnchor="middle" dominantBaseline="middle">{name}</text>;
        })}
      </svg>
    </div>
  );
}
