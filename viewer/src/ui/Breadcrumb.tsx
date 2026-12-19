import type { CSSProperties } from "react";
import { STATUS } from "../catalog/catalog";
import type { Apartment, Status } from "../catalog/types";
import { LANGS, setLang, useLang, useT, type Lang } from "../i18n";

const languages = { az: "Azərbaycanca", en: "English", ru: "Русский" };

interface Props {
  tower: string | null;
  floor: number | null;
  selected: Apartment | null;
  /** Go to a level: the complex, a tower, a floor of it. */
  onComplex: () => void;
  onTower: (tower: string) => void;
  onFloor: (floor: number, tower: string) => void;
  onBack: () => void;
  /** Inside the apartment: what you are looking at (shown after it), and the way back out to it. */
  inside: string | null;
  onApartment: () => void;
  /** Show the Available / Reserved / Sold key under the trail. */
  legend: boolean;
}

/** The path from the complex to the apartment, top centre: every step but the
 *  last goes back to it, and Back (or Escape) steps up one level. The
 *  language switch sits at its end. */
export function Breadcrumb({ tower, floor, selected, onComplex, onTower, onFloor, onBack, legend, inside, onApartment }: Props) {
  const t = useT();
  const lang = useLang();
  const towerId = selected?.tower ?? tower;
  const floorNo = selected?.floor ?? floor;
  const steps: { label: string; go?: () => void }[] = [{ label: t.complex, go: onComplex }];
  if (towerId) steps.push({ label: t.tower(towerId), go: () => onTower(towerId) });
  if (towerId && floorNo !== null) steps.push({ label: t.floor(floorNo), go: () => onFloor(floorNo, towerId) });
  if (selected) steps.push({ label: selected.number, go: onApartment });
  if (selected && inside) steps.push({ label: inside });
  // The step you're on isn't a link.
  delete steps[steps.length - 1].go;

  return (
    <div className={steps.length === 1 ? "topbar at-complex" : "topbar"}>
      <nav className="panel breadcrumb" aria-label={t.breadcrumb}>
        {steps.length > 1 && (
          <button className="back" onClick={onBack} aria-label={t.back} title={`${t.back} (Esc)`}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
            <span>{t.back}</span>
          </button>
        )}
        <ol>
          {steps.map((s, i) => (
            <li key={i}>
              {s.go ? <button className="crumb" onClick={s.go}>{s.label}</button>
                : <span className="crumb current" aria-current="location">{s.label}</span>}
            </li>
          ))}
        </ol>
        <div className="lang" role="group" aria-label={t.language}>
          {LANGS.map((l) => (
            <button key={l} aria-pressed={lang === l} onClick={() => setLang(l)} lang={l}
              title={languages[l]}>{l.toUpperCase()}</button>
          ))}
        </div>
        <label className="mobile-language">
          {lang.toUpperCase()}
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
          <select aria-label={t.language} value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
            {LANGS.map((l) => <option key={l} lang={l} value={l}>{languages[l]}</option>)}
          </select>
        </label>
      </nav>
      {legend && (
        <ul className="panel legend" aria-label={t.legend}>
          {(Object.keys(STATUS) as Status[]).map((s) => (
            <li key={s} style={{ "--status": STATUS[s].color } as CSSProperties}><i />{t.status[s]}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
