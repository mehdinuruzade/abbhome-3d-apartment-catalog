import type { ReactNode } from "react";
import { ROOM_FILL } from "../catalog/catalog";
import { doorLeafTip, itemPoint, type Door, type Item, type Point, type Wall, type WallKind } from "../catalog/interior";
import type { CoreFeature, Room, RoomKind } from "../catalog/types";

// Plan drawing pieces for SVGs in building metres with y flipped about `Y`
// (north up): floor finishes, walls, doors, furniture symbols, and the core's
// lifts and stairs. Line widths are screen pixels (see .plan-ink in styles.css).

type Finish = "parquet" | "tiles" | "ceramic" | "deck";
const FINISH: Record<RoomKind, Finish> = {
  living: "parquet", bedroom: "parquet", hall: "tiles", kitchen: "parquet", bathroom: "ceramic", balcony: "deck",
};

/** Floor-finish patterns, ids prefixed with `id`: oak planks, large stone tiles,
 *  small ceramic tiles, deck boards. */
export function FinishDefs({ id }: { id: string }) {
  const line = "rgba(70, 50, 30, 0.16)";
  return (
    <defs>
      <pattern id={`${id}-parquet`} width={1.2} height={0.36} patternUnits="userSpaceOnUse">
        <rect y={0.17} width={1.2} height={0.012} fill={line} />
        <rect y={0.35} width={1.2} height={0.012} fill={line} />
        <rect x={0.5} width={0.012} height={0.18} fill={line} />
        <rect x={1.1} y={0.18} width={0.012} height={0.18} fill={line} />
      </pattern>
      <pattern id={`${id}-tiles`} width={0.6} height={0.6} patternUnits="userSpaceOnUse">
        <path d="M0 0.594H0.6M0.594 0V0.6" stroke="rgba(60, 60, 60, 0.18)" strokeWidth={0.012} />
      </pattern>
      <pattern id={`${id}-ceramic`} width={0.3} height={0.3} patternUnits="userSpaceOnUse">
        <path d="M0 0.295H0.3M0.295 0V0.3" stroke="rgba(40, 80, 100, 0.2)" strokeWidth={0.01} />
      </pattern>
      <pattern id={`${id}-deck`} width={0.15} height={1} patternUnits="userSpaceOnUse">
        <rect x={0.14} width={0.012} height={1} fill="rgba(60, 40, 20, 0.25)" />
      </pattern>
    </defs>
  );
}

export function RoomFloors({ rooms, Y, id }: { rooms: Room[]; Y: number; id: string }) {
  return (
    <g>
      {rooms.flatMap((room, i) => room.rects.map(([a, b, c, d], j) => (
        <g key={`${i}-${j}`}>
          <rect x={a} y={Y - d} width={c - a} height={d - b} fill={ROOM_FILL[room.kind]} />
          <rect x={a} y={Y - d} width={c - a} height={d - b} fill={`url(#${id}-${FINISH[room.kind]})`} />
        </g>
      )))}
    </g>
  );
}

const THICKNESS: Record<WallKind, number> = { outer: 0.22, inner: 0.1, window: 0.22, glazing: 0.12, railing: 0.06 };

/** Walls as filled bands centred on their lines; solid walls run on past their
 *  ends by half their thickness so corners close. Windows show their glass. */
export function WallsDrawing({ walls, Y }: { walls: Wall[]; Y: number }) {
  const band = (w: Wall, extend: boolean) => {
    const t = THICKNESS[w.kind];
    const e = extend ? t / 2 : 0;
    const x0 = Math.min(w.a[0], w.b[0]), x1 = Math.max(w.a[0], w.b[0]);
    const y0 = Math.min(w.a[1], w.b[1]), y1 = Math.max(w.a[1], w.b[1]);
    return x1 - x0 > y1 - y0
      ? { x: x0 - e, y: Y - y0 - t / 2, width: x1 - x0 + 2 * e, height: t }
      : { x: w.a[0] - t / 2, y: Y - y1 - e, width: t, height: y1 - y0 + 2 * e };
  };
  const glassLine = (w: Wall, offset: number, key: string) => {
    const horizontal = Math.abs(w.a[1] - w.b[1]) < 1e-3;
    const [dx, dy] = horizontal ? [0, offset] : [offset, 0];
    return <line key={key} className="plan-ink plan-glass" x1={w.a[0] + dx} y1={Y - w.a[1] - dy} x2={w.b[0] + dx} y2={Y - w.b[1] - dy} />;
  };
  const order: WallKind[] = ["railing", "glazing", "window", "inner", "outer"];
  return (
    <g>
      {order.flatMap((kind) => walls.filter((w) => w.kind === kind).map((w, i) => {
        const key = `${kind}-${i}`;
        if (kind === "window" || kind === "glazing") {
          const t = THICKNESS[kind] / 2;
          return (
            <g key={key}>
              <rect {...band(w, false)} className="plan-window" />
              {glassLine(w, -t, "a")}{glassLine(w, 0, "b")}{glassLine(w, t, "c")}
            </g>
          );
        }
        return <rect key={key} {...band(w, kind !== "railing")} className={`plan-wall plan-${kind}`} />;
      }))}
    </g>
  );
}

/** Show leaves as placed in the walkthrough, with the swing clearance arc. */
export function DoorsDrawing({ doors, Y }: { doors: Door[]; Y: number }) {
  const svg = ([x, y]: Point): Point => [x, Y - y];
  return (
    <g>
      {doors.map((d, i) => {
        const h = svg(d.hinge);
        const other = svg(d.hinge === d.a ? d.b : d.a);
        const tip = svg(doorLeafTip(d));
        const open = svg([d.hinge[0] + d.swing[0] * d.width, d.hinge[1] + d.swing[1] * d.width]);
        const cross = (other[0] - h[0]) * (open[1] - h[1]) - (other[1] - h[1]) * (open[0] - h[0]);
        return (
          <g key={i} className="plan-ink plan-door">
            <line x1={h[0]} y1={h[1]} x2={tip[0]} y2={tip[1]} />
            <path d={`M${other[0]} ${other[1]}A${d.width} ${d.width} 0 0 ${cross > 0 ? 1 : 0} ${open[0]} ${open[1]}`} />
          </g>
        );
      })}
    </g>
  );
}

/** Each piece of furniture drawn in its own frame (u along its back, v out
 *  from it), placed with one matrix that also flips y. */
export function FurnitureDrawing({ items, Y }: { items: Item[]; Y: number }) {
  return (
    <g className="plan-ink">
      {items.map((item, i) => {
        const [ax, ay] = item.at;
        const [ux, uy] = itemPoint({ at: [0, 0], facing: item.facing }, 1, 0);
        const [vx, vy] = itemPoint({ at: [0, 0], facing: item.facing }, 0, 1);
        return (
          <g key={i} transform={`matrix(${ux} ${-uy} ${vx} ${-vy} ${ax} ${Y - ay})`}>
            {symbol(item)}
          </g>
        );
      })}
    </g>
  );
}

function symbol({ kind, w, d }: Item): ReactNode {
  const box = (x: number, y: number, width: number, height: number, className = "pf", rx = 0) =>
    <rect x={x} y={y} width={width} height={height} rx={rx} className={className} />;
  const l = -w / 2;
  switch (kind) {
    case "bed": {
      const n = w > 1.2 ? 2 : 1;
      const pw = (w - 0.3 - (n - 1) * 0.1) / n;
      return (
        <>
          {box(l - 0.45, 0.75, w + 0.9, d - 0.2, "pf-rug")}
          {box(l, 0, w, d)}
          {box(l - 0.04, d - 0.62, w + 0.08, 0.44, "pf-blanket")}
          <line x1={l} y1={0.8} x2={-l} y2={0.8} />
          {Array.from({ length: n }, (_, k) => <g key={k}>{box(l + 0.15 + k * (pw + 0.1), 0.14, pw, 0.36, "pf", 0.06)}</g>)}
          {box(l, 0, w, 0.08, "pf-wood")}
        </>
      );
    }
    case "nightstand":
      return <>{box(l, 0, w, d, "pf-wood")}<circle cx={0} cy={d / 2} r={0.1} className="pf" /></>;
    case "wardrobe":
    case "hall_storage": {
      const hangers = d > 0.5 ? Math.floor((w - 0.2) / 0.22) : 0;
      return (
        <>
          {box(l, 0, w, d, "pf-wood")}
          {hangers > 0 && <line x1={l + 0.08} y1={d / 2} x2={-l - 0.08} y2={d / 2} />}
          {Array.from({ length: hangers }, (_, k) => {
            const u = l + 0.2 + k * 0.22;
            return <line key={k} x1={u - 0.05} y1={d / 2 - 0.15} x2={u + 0.05} y2={d / 2 + 0.15} />;
          })}
          {hangers === 0 && <line x1={l} y1={d - 0.05} x2={-l} y2={d - 0.05} />}
        </>
      );
    }
    case "desk":
    case "coffee_table":
      return box(l, 0, w, d, "pf-wood", kind === "coffee_table" ? 0.06 : 0);
    case "chair":
      return <>{box(l, 0, w, d, "pf-soft", 0.06)}{box(l, 0, w, 0.08, "pf-soft2", 0.03)}</>;
    case "sofa":
    case "armchair": {
      const arm = 0.2;
      const seats = Math.max(1, Math.round((w - 2 * arm) / 0.75));
      const sw = (w - 2 * arm) / seats;
      return (
        <>
          {box(l, 0, w, d, "pf-soft", 0.08)}
          {box(l + arm, 0.22, w - 2 * arm, d - 0.26, "pf-soft", 0.04)}
          {Array.from({ length: seats - 1 }, (_, k) => (
            <line key={k} x1={l + arm + (k + 1) * sw} y1={0.22} x2={l + arm + (k + 1) * sw} y2={d - 0.04} />
          ))}
          {box(l, 0, w, 0.22, "pf-soft2", 0.08)}
        </>
      );
    }
    case "rug":
      return <>{box(l, 0, w, d, "pf-rug", 0.05)}{box(l + 0.1, 0.1, w - 0.2, d - 0.2, "pf-line", 0.03)}</>;
    case "tv_unit":
      return <>{box(l, 0, w, d, "pf-wood")}{box(-w * 0.38, 0.05, w * 0.76, 0.07, "pf-dark")}</>;
    case "dining": {
      const n = Math.max(1, Math.floor(w / 0.6));
      const chairs = Array.from({ length: n }, (_, k) => l + (k + 0.5) * (w / n) - 0.21);
      return (
        <>
          {chairs.map((u, k) => <g key={k}>{box(u, 0.06, 0.42, 0.42, "pf-soft", 0.06)}{box(u, d - 0.48, 0.42, 0.42, "pf-soft", 0.06)}</g>)}
          {box(l, 0.55, w, d - 1.1, "pf-wood", 0.04)}
        </>
      );
    }
    case "kitchen": {
      const sink = l + Math.min(1.0, w * 0.32);
      return (
        <>
          {box(l, 0, w, d)}
          <line x1={l} y1={d - 0.04} x2={-l} y2={d - 0.04} />
          {box(sink - 0.3, 0.1, 0.6, 0.42, "pf", 0.03)}
          {box(sink - 0.24, 0.15, 0.48, 0.32, "pf-water", 0.05)}
          <circle cx={sink} cy={0.08} r={0.03} className="pf-dark" />
          {w >= 1.7 && (
            <g>
              {box(-l - 0.85, 0.06, 0.6, 0.5, "pf-hob", 0.02)}
              {[[-0.15, 0.17], [0.15, 0.17], [-0.15, 0.4], [0.15, 0.4]].map(([du, dv], k) => (
                <circle key={k} cx={-l - 0.55 + du} cy={dv - 0.05 + 0.06} r={k % 2 ? 0.08 : 0.1} className="pf-ring" />
              ))}
            </g>
          )}
        </>
      );
    }
    case "fridge":
      return <>{box(l, 0, w, d)}<line x1={l} y1={d - 0.07} x2={-l} y2={d - 0.07} /><line x1={-l - 0.1} y1={d - 0.07} x2={-l - 0.1} y2={d - 0.25} /></>;
    case "bath":
      return <>{box(l, 0, w, d)}{box(l + 0.07, 0.07, w - 0.14, d - 0.14, "pf-water", 0.18)}<circle cx={-l - 0.22} cy={d / 2} r={0.03} className="pf-dark" /></>;
    case "shower":
      return (
        <>
          {box(l, 0, w, d, "pf-water")}
          <path d={`M${l} 0L${-l} ${d}M${-l} 0L${l} ${d}`} />
          <circle cx={0} cy={d / 2} r={0.04} className="pf" />
        </>
      );
    case "toilet":
      return <>{box(-0.2, 0, 0.4, 0.18, "pf", 0.03)}<ellipse cx={0} cy={(d + 0.18) / 2} rx={0.18} ry={(d - 0.18) / 2} className="pf" /></>;
    case "basin":
      return <>{box(l, 0, w, d)}<ellipse cx={0} cy={d / 2 + 0.02} rx={w * 0.33} ry={d * 0.3} className="pf-water" /></>;
    case "washer":
      return <>{box(l, 0, w, d)}<circle cx={0} cy={d / 2} r={Math.min(w, d) * 0.34} className="pf" /><circle cx={0} cy={d / 2} r={Math.min(w, d) * 0.2} className="pf-line" /></>;
    case "bistro":
      return (
        <>
          {box(l, d / 2 - 0.18, 0.36, 0.36, "pf-soft", 0.06)}
          {box(-l - 0.36, d / 2 - 0.18, 0.36, 0.36, "pf-soft", 0.06)}
          <circle cx={0} cy={d / 2} r={0.3} className="pf-wood" />
        </>
      );
    case "plant":
      return <><circle cx={0} cy={d / 2} r={w / 2} className="pf-pot" /><circle cx={0} cy={d / 2} r={w * 0.36} className="pf-leaf" /></>;
  }
}

/** Lifts, stairs, shafts and the walls round them. `treads` thins the stair
 *  lines out for small drawings. */
export function CoreDrawing({ features, Y, treads = 21 }: { features: CoreFeature[]; Y: number; treads?: number }) {
  const r = ([x0, y0, x1, y1]: CoreFeature["rect"]) => ({ x: x0, y: Y - y1, width: x1 - x0, height: y1 - y0 });
  return (
    <g className="plan-ink">
      {features.map((f, i) => {
        const [x0, y0, x1, y1] = f.rect;
        switch (f.kind) {
          case "landing":
            return <rect key={i} {...r(f.rect)} className="pf-deck" />;
          case "utility":
            return <rect key={i} {...r(f.rect)} className="pf-utility" />;
          case "shaft":
            return <rect key={i} {...r(f.rect)} className="pf-shaft" />;
          case "lift":
            return (
              <g key={i}>
                <rect {...r(f.rect)} className="pf-lift" />
                <path d={`M${x0} ${Y - y0}L${x1} ${Y - y1}M${x0} ${Y - y1}L${x1} ${Y - y0}`} className="pf-lift-x" />
              </g>
            );
          case "stairs":
            return <Stairs key={i} rect={f.rect} Y={Y} treads={treads} />;
          default:
            return null;
        }
      })}
      {features.filter((f) => f.kind === "block").map((f, i) => <rect key={`b${i}`} {...r(f.rect)} className="pf-block" />)}
    </g>
  );
}

/** A scissor stair: two straight flights side by side between a landing at each
 *  end, one climbing north and one south, with an arrow up each. */
function Stairs({ rect: [x0, y0, x1, y1], Y, treads }: { rect: CoreFeature["rect"]; Y: number; treads: number }) {
  const xm = (x0 + x1) / 2;
  const [f0, f1] = [y0 + 1.4, y1 - 1.1];
  const step = (f1 - f0) / treads;
  const lines = Array.from({ length: treads + 1 }, (_, k) => Y - (f0 + k * step));
  const arrow = (x: number, from: number, to: number) => {
    const dir = Math.sign(to - from);
    return `M${x} ${Y - from}L${x} ${Y - to}M${x - 0.18} ${Y - to + dir * 0.3}L${x} ${Y - to}L${x + 0.18} ${Y - to + dir * 0.3}`;
  };
  return (
    <g>
      <rect x={x0} y={Y - y1} width={x1 - x0} height={y1 - y0} className="pf" />
      <path d={lines.map((y) => `M${x0} ${y}H${x1}`).join("")} />
      <rect x={xm - 0.05} y={Y - f1} width={0.1} height={f1 - f0} className="pf-dark" />
      <path d={arrow((x0 + xm) / 2, f1 - 0.2, f0 + 0.4) + arrow((xm + x1) / 2, f0 + 0.2, f1 - 0.4)} className="pf-arrow" />
    </g>
  );
}
