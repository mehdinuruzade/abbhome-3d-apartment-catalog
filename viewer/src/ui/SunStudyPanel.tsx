import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Catalog } from "../catalog/catalog";
import { compassPoint, useT } from "../i18n";
import { clock, DAY_MIN, localNow, shinesOn, sunHours, type SunAt, type SunDay } from "../sun/solar";
import { facadeBearing, facadeRole, FACES, SUN_STUDY } from "../sun/study";

interface Props {
  catalog: Catalog;
  day: SunDay;
  date: string;
  onDate: (date: string) => void;
  /** The sun went below (or came back above) 3° under the horizon. */
  onNight: (night: boolean) => void;
  highlight: boolean;
  onHighlight: (on: boolean) => void;
  onClose: () => void;
  /** Minutes after midnight to start at (from the address bar), and a call when the clock settles. */
  startAt?: number | null;
  onMinutes?: (minutes: number) => void;
}

const SPEEDS = [30, 60, 120];
const NARROW = () => typeof matchMedia !== "undefined" && matchMedia("(max-width: 719px)").matches;

/** Where the sun is between two whole minutes of the day. */
function sunAt(day: SunDay, minutes: number): SunAt {
  const i = Math.max(0, Math.min(DAY_MIN - 1, Math.floor(minutes)));
  const [a, b] = [day.minutes[i], day.minutes[i + 1]];
  const t = minutes - i;
  const turn = ((b.azimuth - a.azimuth + 540) % 360) - 180;     // the short way round
  return { azimuth: (a.azimuth + turn * t + 360) % 360, elevation: a.elevation + (b.elevation - a.elevation) * t };
}

/** Sun study at the site: pick a date and a time, or play the day through, and
 *  read where the sun rises and sets, how high it climbs, and which sides of
 *  the towers it shines on and for how long. Moves the scene's sun through
 *  SUN_STUDY without re-rendering the scene. */
export function SunStudyPanel({ catalog, day, date, onDate, onNight, highlight, onHighlight, onClose, startAt, onMinutes }: Props) {
  const t = useT();
  const compass = (b: number) => compassPoint(b, t);
  const [minutes, setMinutes] = useState(() => {
    if (startAt != null && startAt >= 0 && startAt < DAY_MIN) return startAt;
    const now = localNow();
    if (now.date === date && day.minutes[now.minutes].elevation > 0) return now.minutes;
    return day.sunrise !== null ? Math.round(day.sunrise + 60) : 12 * 60;
  });
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(60);
  const sun = sunAt(day, minutes);

  // The scene reads the sun from here every frame; night falls below -3°.
  const wasNight = useRef<boolean | null>(null);
  useEffect(() => {
    SUN_STUDY.azimuth = sun.azimuth;
    SUN_STUDY.elevation = sun.elevation;
    const night = sun.elevation < -3;
    if (night !== wasNight.current) {
      wasNight.current = night;
      onNight(night);
    }
  }, [sun.azimuth, sun.elevation, onNight]);

  // The address bar keeps the time once the clock stops moving.
  useEffect(() => {
    if (playing || !onMinutes) return;
    const id = setTimeout(() => onMinutes(Math.round(minutes)), 400);
    return () => clearTimeout(id);
  }, [minutes, playing, onMinutes]);

  // Playing runs from just before sunrise to just after sunset, over and over.
  useEffect(() => {
    if (!playing) return;
    const from = (day.sunrise ?? 0) - 40, to = (day.sunset ?? DAY_MIN) + 40;
    let last = performance.now(), frame = 0;
    const tick = (t: number) => {
      const dt = Math.min(0.1, (t - last) / 1000);
      last = t;
      setMinutes((m) => {
        const next = (m < from || m > to ? from : m) + speed * dt;
        return next > to ? from : Math.min(next, DAY_MIN - 1);
      });
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, speed, day]);

  const facades = useMemo(() => FACES.map((face) => {
    const bearing = facadeBearing(catalog, face);
    const roles = new Map<string, string[]>();
    for (const t of catalog.towers) {
      const role = facadeRole(catalog, t.id, face);
      roles.set(role, [...(roles.get(role) ?? []), t.id]);
    }
    return {
      face, bearing, hours: sunHours(day, [bearing]),
      roles: [...roles].map(([role, ids]) => `${ids.join(", ")} ${t.roles[role]}`).join(" · "),
    };
  }), [catalog, day, t]);

  const year = date.slice(0, 4);
  const up = sun.elevation > 0;
  const highest = day.minutes[day.noon];
  const [details, setDetails] = useState(() => !NARROW());
  const longest = Math.max(...facades.map((f) => f.hours), 1);
  const pct = (m: number | null) => (m === null ? null : `${(m / (DAY_MIN - 1)) * 100}%`);
  // The slider's track: night, dawn, day, dusk, night, at this date's sunrise and sunset.
  const sr = day.sunrise, ss = day.sunset;
  const track = sr === null || ss === null
    ? (highest.elevation > 0 ? "var(--sky-day)" : "var(--sky-night)")
    : `linear-gradient(90deg, var(--sky-night) 0 ${pct(sr - 45)}, var(--sky-dawn) ${pct(sr)}, var(--sky-day) ${pct(sr + 60)} ${pct(ss - 60)}, var(--sky-dawn) ${pct(ss)}, var(--sky-night) ${pct(ss + 45)} 100%)`;
  const longDate = new Intl.DateTimeFormat(t.locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${date}T12:00:00Z`));
  const daylight = sr !== null && ss !== null ? t.daylight(((ss - sr) / 60).toFixed(1)) : null;

  return (
    <section className={["panel sun-study", up ? "sun-up" : "sun-below"].join(" ")} aria-label={t.sunStudy}>
      <header>
        <span className="sun-badge" aria-hidden="true">
          <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.2" />
            {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => <line key={a} x1="12" y1="2.5" x2="12" y2="5.2" transform={`rotate(${a} 12 12)`} />)}
          </svg>
        </span>
        <div className="sun-title">
          <strong>{t.sunStudy}</strong>
          <span className="muted">{t.bakuTime}</span>
        </div>
        <button className="icon" onClick={onClose} aria-label={t.closeSunStudy}>×</button>
      </header>

      <div className="sun-hero">
        <output className="sun-clock">{clock(minutes)}</output>
        <div className="sun-hero-text">
          <span className="sun-long-date">{longDate}</span>
          <span className="sun-now">
            {up
              ? (([a, dir, b, el, c]) => <>{a}<strong>{dir}</strong>{b}<strong>{el}</strong>{c}</>)(
                t.sunNow(compass(sun.azimuth), Math.round(sun.azimuth), sun.elevation.toFixed(0)))
              : t.sunDown}
          </span>
        </div>
      </div>

      <div className="sun-time">
        <button className="play primary" aria-label={playing ? t.pause : t.play} aria-pressed={playing}
          onClick={() => setPlaying(!playing)}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {playing ? <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /> : <path d="M8 5l11 7-11 7z" />}
          </svg>
        </button>
        <div className="sun-track">
          <input type="range" className="daylight" min={0} max={DAY_MIN - 1} step={1} value={Math.round(minutes)}
            aria-label={t.timeOfDaySlider} aria-valuetext={clock(minutes)} style={{ "--track": track } as CSSProperties}
            onChange={(e) => setMinutes(+e.target.value)} />
          <div className="sun-ticks" aria-hidden="true">
            {sr !== null && <span style={{ left: pct(sr)! }}>↑ {clock(sr)}</span>}
            <span className="noon" style={{ left: pct(day.noon)! }}>{clock(day.noon)}</span>
            {ss !== null && <span style={{ left: pct(ss)! }}>{clock(ss)} ↓</span>}
          </div>
        </div>
      </div>

      <div className="sun-controls">
        <div className="chips sun-speeds" role="group" aria-label={t.speed}>
          {SPEEDS.map((v, i) => (
            <button key={v} aria-pressed={speed === v} onClick={() => setSpeed(v)}>{t.speeds[i]}</button>
          ))}
        </div>
      </div>

      <div className="sun-date">
        <input type="date" value={date} aria-label={t.date} onChange={(e) => e.target.value && onDate(e.target.value)} />
        <div className="chips">
          <button aria-pressed={date === localNow().date} onClick={() => onDate(localNow().date)}>{t.today}</button>
          <button aria-pressed={date === `${year}-06-21`} onClick={() => onDate(`${year}-06-21`)} title={t.longest}>{t.jun21}</button>
          <button aria-pressed={date === `${year}-12-21`} onClick={() => onDate(`${year}-12-21`)} title={t.shortest}>{t.dec21}</button>
        </div>
      </div>

      <button className="more-filters sun-more" aria-expanded={details} onClick={() => setDetails(!details)}>
        <span>{t.sunDetails}</span>
        {daylight && <span className="muted">{daylight}</span>}
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </button>

      {details && (
        <>
          <dl className="sun-facts">
            <div><dt>{t.sunrise}</dt><dd>{sr !== null ? clock(sr) : "—"}</dd>
              <dd className="muted">{sr !== null ? `${compass(day.sunriseAz)} ${Math.round(day.sunriseAz)}°` : ""}</dd></div>
            <div><dt>{t.highest}</dt><dd>{clock(day.noon)}</dd>
              <dd className="muted">{highest.elevation.toFixed(0)}° {t.up}, {compass(highest.azimuth)}</dd></div>
            <div><dt>{t.sunset}</dt><dd>{ss !== null ? clock(ss) : "—"}</dd>
              <dd className="muted">{ss !== null ? `${compass(day.sunsetAz)} ${Math.round(day.sunsetAz)}°` : ""}</dd></div>
          </dl>

          <div className="sun-sides" role="table" aria-label={t.sideFacing}>
            <div className="sun-side head" role="row">
              <span role="columnheader">{t.sideFacing}</span>
              <span role="columnheader">{t.sunADay}</span>
            </div>
            {facades.map((f) => {
              const lit = shinesOn(sun, f.bearing) > 0.02;
              return (
                <div key={f.face} className={lit ? "sun-side lit" : "sun-side"} role="row">
                  <span role="cell" className="side-name">
                    <strong>{compass(f.bearing)}</strong> <span className="muted">{Math.round(f.bearing)}°</span>
                    <small className="muted">{f.roles}</small>
                  </span>
                  <span role="cell" className="side-bar">
                    <span className="bar"><i style={{ width: `${(f.hours / longest) * 100}%` }} /></span>
                    <span className="side-hours">{f.hours.toFixed(1)} {t.hoursShort}</span>
                    <span className="side-now" title={lit ? t.inTheSun : undefined}>{lit ? "☀" : ""}</span>
                  </span>
                </div>
              );
            })}
          </div>
          <label className="switch">
            <input type="checkbox" role="switch" checked={highlight} onChange={(e) => onHighlight(e.target.checked)} />
            <span className="track" aria-hidden="true" />
            <span>{t.showSunlit}</span>
          </label>
          <p className="sun-note">{t.sunNote}</p>
        </>
      )}
    </section>
  );
}
