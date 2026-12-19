import { useEffect, useState, type CSSProperties } from "react";
import { STATUS, type Catalog } from "../catalog/catalog";
import type { Apartment } from "../catalog/types";
import { roomName, useT } from "../i18n";
import { asset } from "../assetBase";
import "./renders.css";
import { fetchRetry } from "../net";

// The Blender renders inside the catalog (web/levels/, packed by
// blender/package_levels.py): the furnished plan of one apartment, and the
// furnished plan of a whole floor with an outline per apartment. Where the
// renders are missing, the callers fall back to the drawn plans.

type Pt = [number, number];
interface Shot { image: string; width: number; height: number }
export interface LevelsFile {
  masterplan: Shot & { towers: { id: string; outline: Pt[]; label: Pt; floors: { floor: number; outline: Pt[] }[] }[] };
  floor: Shot & { apartments: { type: string; points: Pt[]; label: Pt }[] };
  units: Record<string, Shot & { rooms: { name: string; name_en: string; kind: string; area_m2: number; points: Pt[]; label: Pt }[] }>;
}

/** The address of one of the renders (web/levels/). */
export const levelUrl = (file: string) => asset(`levels/${file}`);
export const masterplanImage = () => levelUrl("masterplan.webp");

let cache: { url: string; request: Promise<LevelsFile | null> } | undefined;
function loadLevels(url: string) {
  if (cache?.url !== url) {
    cache = { url, request: fetchRetry(url).then((r) => r.ok ? r.json() : null).catch(() => null) };
  }
  return cache.request;
}

/** The renders' data: undefined while loading, null when there are none. */
export function useLevels(): LevelsFile | null | undefined {
  const url = levelUrl("levels.json");
  const [data, setData] = useState<LevelsFile | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    loadLevels(url).then((d) => live && setData(d));
    return () => { live = false; };
  }, [url]);
  return data;
}

const pts = (p: Pt[]) => p.map(([x, y]) => `${x},${y}`).join(" ");
function bounds(points: Pt[]) {
  const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

function RoomNames({ unit, apt, turn }: { unit: LevelsFile["units"][string]; apt: Apartment; turn: boolean }) {
  const t = useT();
  return unit.rooms.map((r, i) => (
    <g key={i} className="render-room" transform={`translate(${r.label[0]} ${r.label[1]})${turn ? " rotate(180)" : ""}`}>
      <text>{apt.rooms[i] ? roomName(apt.rooms[i], t) : r.name_en}</text>
      <text className="sub" y={34}>{r.area_m2.toFixed(1)} m²</text>
    </g>
  ));
}

/** One apartment's furnished plan with its rooms named. A tower built turned
 *  half round (C) shows it turned, so it lies as it stands on the site. */
export function UnitRender({ levels, catalog, apt, className = "unit-render" }: {
  levels: LevelsFile; catalog: Catalog; apt: Apartment; className?: string;
}) {
  const unit = levels.units[apt.type];
  if (!unit) return null;
  const turn = !!catalog.towerById.get(apt.tower)?.turn;
  const { width: w, height: h } = unit;
  return (
    <svg className={className} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={apt.number}>
      <g transform={turn ? `rotate(180 ${w / 2} ${h / 2})` : undefined}>
        <image href={levelUrl(unit.image)} width={w} height={h} />
        <RoomNames unit={unit} apt={apt} turn={turn} />
      </g>
    </svg>
  );
}

/** A floor of one tower as its furnished plan: every apartment outlined in its
 *  status colour and labelled; hover and click as on the grid. */
export function FloorRender({ levels, catalog, tower, floor, onCell, onHover, picked, dimmed, selected }: {
  levels: LevelsFile; catalog: Catalog; tower: string; floor: number;
  selected?: Apartment | null;
  onCell: (apt: Apartment) => void; onHover?: (apt: Apartment | null) => void;
  picked?: (apt: Apartment) => boolean; dimmed?: (apt: Apartment) => boolean;
}) {
  const shot = levels.floor;
  const turn = !!catalog.towerById.get(tower)?.turn;
  const { width: w, height: h } = shot;
  const id = (type: string) => `${tower}-F${String(floor).padStart(2, "0")}-${type}`;
  // The unit and floor renders have different margins. Match their actual
  // outlines so the unit's room labels align with the floor underneath.
  const polygon = selected && shot.apartments.find((p) => id(p.type) === selected.id);
  const unit = polygon && levels.units[polygon.type];
  const box = polygon && unit?.rooms.length ? bounds(polygon.points) : null;
  const source = box && unit && bounds(unit.rooms.flatMap((r) => r.points));
  const view = box ? [turn ? w - box.x - box.width - 50 : box.x - 50,
    turn ? h - box.y - box.height - 50 : box.y - 50, box.width + 100, box.height + 100] : [0, 0, w, h];
  return (
    <svg className="floor-render" viewBox={view.join(" ")} onMouseLeave={() => onHover?.(null)}>
      <g transform={turn ? `rotate(180 ${w / 2} ${h / 2})` : undefined}>
        <image href={levelUrl(shot.image)} width={w} height={h} />
        {shot.apartments.map((p) => {
          const a = catalog.apartmentById.get(id(p.type));
          if (!a) return null;
          const cls = ["render-unit", picked?.(a) && "picked", dimmed?.(a) && "dim"].filter(Boolean).join(" ");
          return (
            <g key={p.type} className={cls} style={{ "--status": STATUS[a.status].color } as CSSProperties}>
              <polygon points={pts(p.points)} tabIndex={0} role="button" aria-label={`${a.number}, ${a.area_m2.toFixed(1)} m²`}
                onClick={() => onCell(a)} onMouseEnter={() => onHover?.(a)} onFocus={() => onHover?.(a)}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onCell(a); } }} />
              {p === polygon && box && source && unit ? (
                <g transform={`translate(${box.x} ${box.y}) scale(${box.width / source.width} ${box.height / source.height}) translate(${-source.x} ${-source.y})`}>
                  <RoomNames unit={unit} apt={a} turn={turn} />
                </g>
              ) : <g className="render-tag" transform={`translate(${p.label[0]} ${p.label[1]})${turn ? " rotate(180)" : ""}`}>
                <rect x={-w * 0.037} y={-h * 0.023} width={w * 0.074} height={h * 0.046} rx={h * 0.009} />
                <text y={-h * 0.002}>{a.number}</text>
                <text className="sub" y={h * 0.015}>{a.area_m2.toFixed(1)} m²</text>
              </g>}
            </g>
          );
        })}
      </g>
    </svg>
  );
}
