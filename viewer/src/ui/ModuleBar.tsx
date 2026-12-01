import type { ReactNode } from "react";
import { useT } from "../i18n";

export type Module = "building" | "grid" | "sun" | "inside" | "location";
const MODULES: Module[] = ["building", "grid", "sun", "inside", "location"];

const ICON: Record<Module, ReactNode> = {
  building: <path d="M3 21V9l5-3v15M8 21V4l7-2v19M15 21V8l6 2v11M2 21h20M11 7h1M11 10h1M11 13h1M11 16h1M18 13h1M18 16h1" />,
  grid: <path d="M4 4h4v4H4zM10 4h4v4h-4zM16 4h4v4h-4zM4 10h4v4H4zM10 10h4v4h-4zM16 10h4v4h-4zM4 16h4v4H4zM10 16h4v4h-4zM16 16h4v4h-4z" />,
  sun: <path d="M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />,
  inside: <path d="M3 11 12 4l9 7M5 9.5V20h5v-6h4v6h5V9.5" />,
  location: <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21zM12 7a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z" />,
};

/** The catalog's main modes, each with an icon and a label, along the bottom:
 *  the building, the availability grid, the sun study, inside an apartment and
 *  the location. The open one is pressed (Building when none is). */
export function ModuleBar({ active, onModule }: { active: Module; onModule: (m: Module) => void }) {
  const t = useT();
  const label: Record<Module, string> = {
    building: t.modBuilding, grid: t.modGrid, sun: t.modSun, inside: t.modInside, location: t.modLocation,
  };
  return (
    <nav className="panel modules" aria-label={t.modules}>
      {MODULES.map((m) => (
        <button key={m} aria-pressed={active === m} onClick={() => onModule(m)}>
          <svg viewBox="0 0 24 24" aria-hidden="true">{ICON[m]}</svg>
          <span>{label[m]}</span>
        </button>
      ))}
    </nav>
  );
}
