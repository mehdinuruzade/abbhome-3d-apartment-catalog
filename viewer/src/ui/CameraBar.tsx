import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useT } from "../i18n";
import { CAMERA_PRESETS, type CameraPreset } from "../viewer/shared";

interface Props {
  preset: CameraPreset | null;
  onPreset: (p: CameraPreset) => void;
  onReset: () => void;
  onNorth: () => void;
  /** The needle, turned by the scene every frame. */
  needle: RefObject<SVGGElement>;
  /** Floor view: only the compass, Reset and day/night. */
  floorView: boolean;
  night: boolean;
  onNight: (night: boolean) => void;
  /** Buttons in place of Reset and the presets (inside an apartment). */
  children?: ReactNode;
}

/** Bottom centre: a compass that turns with the camera (click: north up),
 *  Reset, the Front, Back, Top and Courtyard views and day or night. On a
 *  phone it stands as a small column at the right edge, the views behind one
 *  button. */
export function CameraBar({ preset, onPreset, onReset, onNorth, needle, floorView, night, onNight, children }: Props) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const dismiss = (e: Event) => {
      if (!bar.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setOpen(false);
      bar.current?.querySelector<HTMLButtonElement>(".views-toggle")?.focus();
    };
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  const label: Record<CameraPreset, string> = { front: t.front, back: t.rear, top: t.top, courtyard: t.courtyard };
  const pick = (go: () => void) => () => {
    go();
    setOpen(false);
  };
  return (
    <div ref={bar} className={["panel camera-bar", children ? "with-controls" : "", open ? "open" : ""].filter(Boolean).join(" ")}
      role="toolbar" aria-label={t.camera}>
      <button className="compass-button" onClick={onNorth} aria-label={t.compass} title={t.compass}>
        <svg viewBox="0 0 40 40" aria-hidden="true">
          <circle cx="20" cy="20" r="18" className="ring" />
          <g ref={needle}>
            <path d="M20 10l4.5 10h-9z" className="north" />
            <path d="M20 31l-4.5-11h9z" className="south" />
            <text x="20" y="9" textAnchor="middle">N</text>
          </g>
        </svg>
      </button>
      {children ?? (
        <>
          <button className="views-toggle" aria-expanded={open} onClick={() => setOpen(!open)} aria-label={t.views} title={t.views}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3M12 8l4 2.2v4.6L12 17l-4-2.2v-4.6z" /></svg>
          </button>
          <div className="presets" role="group" aria-label={t.views}>
            <button onClick={pick(onReset)}>{t.reset}</button>
            {!floorView && CAMERA_PRESETS.map((p) => (
              <button key={p} aria-pressed={preset === p} onClick={pick(() => onPreset(p))}>{label[p]}</button>
            ))}
          </div>
          <button className="night-toggle" aria-pressed={night} onClick={() => onNight(!night)}
            aria-label={t.night} title={night ? t.toDay : t.toNight}>
            {night ? (
              <svg viewBox="0 0 24 24" aria-hidden="true"><path className="solid" d="M15.5 3.5a8.5 8.5 0 1 0 5 13.4A7 7 0 0 1 15.5 3.5z" /></svg>
            ) : (
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle className="solid" cx="12" cy="12" r="4.2" />
                {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
                  <line key={a} x1="12" y1="2.5" x2="12" y2="5.2" transform={`rotate(${a} 12 12)`} />
                ))}
              </svg>
            )}
          </button>
        </>
      )}
    </div>
  );
}
