import { useRef } from "react";
import type { Catalog } from "../catalog/catalog";
import type { Apartment } from "../catalog/types";
import type { Hover, PointerInfo } from "../viewer/shared";
import { FloorRender, levelUrl, type LevelsFile } from "./renders";

// The catalog's fallback stage: the Blender renders in place of the live 3D
// scene. Nothing is drawn continuously, so it runs on any device. The complex
// is the masterplan render (towers, and their floors as bands); a floor is its
// furnished plan with an outline per apartment. Hover and clicks report the
// same way the 3D scene does, so the panels round it behave the same.

type Pt = [number, number];
const pts = (p: Pt[]) => p.map(([x, y]) => `${x},${y}`).join(" ");

interface Props {
  catalog: Catalog;
  levels: LevelsFile;
  /** The tower in focus (null: the whole complex), the open floor, the open apartment. */
  tower: string | null;
  floor: number | null;
  selected: Apartment | null;
  /** What a list in the panels points at: shown as on hover. */
  hover: Hover | null;
  /** The apartments the filters let through (null: no filter): the rest are faded. */
  highlighted: Apartment[] | null;
  onHover: (hover: Hover | null, pointer: PointerInfo | null) => void;
  onTower: (tower: string) => void;
  onFloor: (floor: number, tower: string) => void;
  onApartment: (apt: Apartment) => void;
}

export function PlanStage({ catalog, levels, tower, floor, selected, hover, highlighted, onHover, onTower, onFloor, onApartment }: Props) {
  const at = useRef<PointerInfo>({ x: 0, y: 0 });
  const track = (e: { clientX: number; clientY: number }) => { at.current = { x: e.clientX, y: e.clientY }; };
  const shownTower = selected?.tower ?? tower;
  const shownFloor = selected?.floor ?? floor;
  const matching = highlighted ? new Set(highlighted.map((a) => a.id)) : null;

  if (shownTower !== null && shownFloor !== null) {
    return (
      <div className="plan-stage floor" onMouseMove={track}>
        <FloorRender levels={levels} catalog={catalog} tower={shownTower} floor={shownFloor}
          onCell={onApartment} selected={selected}
          onHover={(a) => onHover(a ? { tower: a.tower, floor: a.floor, apt: a } : null, a ? at.current : null)}
          picked={(a) => a.id === selected?.id || a.id === hover?.apt?.id}
          dimmed={matching ? (a) => !matching.has(a.id) : undefined} />
      </div>
    );
  }

  const shot = levels.masterplan;
  const free = (id: string, n: number) => {
    const list = catalog.apartments.filter((a) => a.tower === id && a.floor === n && (!matching || matching.has(a.id)));
    return { any: catalog.apartments.some((a) => a.tower === id && a.floor === n), count: list.length };
  };
  return (
    <div className="plan-stage complex" onMouseMove={track}>
      <svg viewBox={`0 0 ${shot.width} ${shot.height}`} preserveAspectRatio="xMidYMid slice" onMouseLeave={() => onHover(null, null)}>
        <image href={levelUrl(shot.image)} width={shot.width} height={shot.height} />
        {shot.towers.map((tw) => {
          const focus = tower === null || tower === tw.id;
          const lit = hover?.tower === tw.id && hover.apt === null;
          return (
            <g key={tw.id} className={focus ? "stage-tower" : "stage-tower off"}>
              <polygon className={lit && hover?.floor === null ? "stage-outline lit" : "stage-outline"} points={pts(tw.outline)} />
              {tw.floors.map((f) => {
                const { any, count } = free(tw.id, f.floor);
                const on = lit && hover?.floor === f.floor;
                return (
                  <polygon key={f.floor} points={pts(f.outline)}
                    className={["stage-band", !any && "none", matching && count === 0 && "empty", on && "lit"].filter(Boolean).join(" ")}
                    onMouseEnter={(e) => { track(e); onHover({ tower: tw.id, floor: f.floor, apt: null }, at.current); }}
                    onClick={() => any && onFloor(f.floor, tw.id)} />
                );
              })}
              <g className={tower === tw.id ? "stage-badge on" : "stage-badge"} transform={`translate(${tw.label[0]} ${tw.label[1]})`}
                role="button" tabIndex={0} aria-label={tw.id}
                onMouseEnter={(e) => { track(e); onHover({ tower: tw.id, floor: null, apt: null }, at.current); }}
                onClick={() => onTower(tw.id)}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onTower(tw.id); } }}>
                <circle r={shot.width * 0.016} />
                <text y={shot.width * 0.006} fontSize={shot.width * 0.017}>{tw.id}</text>
              </g>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
