// Where the sun is over the site at a given local date and time, its rise and
// set, and how long it shines on a facade facing a given way. Standard
// low-precision solar position (about 0.01° in declination, a minute in time),
// on Baku time: UTC+4 all year.

const RAD = Math.PI / 180;
export const UTC_OFFSET_MIN = 4 * 60;
export const DAY_MIN = 24 * 60;

export interface SunAt {
  azimuth: number;      // true compass bearing, degrees clockwise from north
  elevation: number;    // degrees above the horizon (negative: below it)
}

/** Milliseconds of a local date ("2026-10-29") and minutes after local midnight. */
export function localTime(date: string, minutes: number): number {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d) + (minutes - UTC_OFFSET_MIN) * 60000;
}

/** Today's local date at the site, "YYYY-MM-DD", and the minutes since its midnight. */
export function localNow(): { date: string; minutes: number } {
  const t = new Date(Date.now() + UTC_OFFSET_MIN * 60000);
  return { date: t.toISOString().slice(0, 10), minutes: t.getUTCHours() * 60 + t.getUTCMinutes() };
}

export function sunPosition(ms: number, lat: number, lon: number): SunAt {
  const d = ms / 86400000 + 2440587.5 - 2451545.0;         // days since J2000.0
  const g = (357.529 + 0.98560028 * d) * RAD;               // mean anomaly
  const q = 280.459 + 0.98564736 * d;                       // mean longitude
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const e = (23.439 - 0.00000036 * d) * RAD;                // obliquity of the ecliptic
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = ((18.697374558 + 24.06570982441908 * d) % 24 + 24) % 24;
  const ha = (gmst * 15 + lon) * RAD - ra;                  // hour angle
  const phi = lat * RAD;
  const el = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(ha));
  const az = Math.atan2(-Math.sin(ha), Math.tan(dec) * Math.cos(phi) - Math.sin(phi) * Math.cos(ha));
  return { azimuth: (az / RAD + 360) % 360, elevation: el / RAD };
}

export interface SunDay {
  sunrise: number | null;     // local minutes; null when the sun doesn't rise or set
  sunset: number | null;
  noon: number;               // when it stands highest
  sunriseAz: number;
  sunsetAz: number;
  highest: number;            // its elevation then
  /** Position every minute of the day, for paths and sun hours. */
  minutes: SunAt[];
}

// The upper limb touches the horizon, refraction included.
const HORIZON = -0.833;

export function sunDay(date: string, lat: number, lon: number): SunDay {
  const minutes = Array.from({ length: DAY_MIN + 1 }, (_, m) => sunPosition(localTime(date, m), lat, lon));
  let sunrise: number | null = null, sunset: number | null = null, noon = 0;
  for (let m = 1; m <= DAY_MIN; m++) {
    const [a, b] = [minutes[m - 1].elevation, minutes[m].elevation];
    const t = m - 1 + (HORIZON - a) / (b - a);
    if (a < HORIZON && b >= HORIZON && sunrise === null) sunrise = t;
    if (a >= HORIZON && b < HORIZON) sunset = t;
    if (b > minutes[noon].elevation) noon = m;
  }
  const at = (t: number | null) => minutes[Math.round(t ?? noon)].azimuth;
  return { sunrise, sunset, noon, sunriseAz: at(sunrise), sunsetAz: at(sunset), highest: minutes[noon].elevation, minutes };
}

/** Whether the sun shines on a wall whose outward normal points at true
 *  bearing `facing`: above the horizon and in front of the wall. Orientation
 *  only; other buildings' shade isn't counted. */
export function shinesOn(sun: SunAt, facing: number): number {
  if (sun.elevation <= 0) return 0;
  const c = Math.cos((sun.azimuth - facing) * RAD) * Math.cos(sun.elevation * RAD);
  return Math.max(0, c);
}

/** Hours of direct sun a day on walls facing any of `facings` (true bearings). */
export function sunHours(day: SunDay, facings: number[]): number {
  let lit = 0;
  for (const s of day.minutes) if (facings.some((f) => shinesOn(s, f) > 0.02)) lit++;
  return lit / 60;
}

const POINTS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];

/** "SSE" for 151°. */
export const compass = (bearing: number) => POINTS[Math.round((((bearing % 360) + 360) % 360) / 22.5) % 16];

export const clock = (minutes: number) => {
  const m = Math.round(((minutes % DAY_MIN) + DAY_MIN) % DAY_MIN);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};
