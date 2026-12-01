import { API_URL } from "./config";

// Anonymous usage events for the back office's analytics: which apartments
// are opened and saved, inside views, brochures, enquiries, filters. Each
// carries an event type, the apartment ID when there is one, a short detail,
// and a random ID for this browser tab's visit; never a name, phone or email.
// Sent with sendBeacon, so they never hold up the page; lost quietly when no
// server is running.

export type EventType =
  | "session_started" | "apartment_opened" | "apartment_saved" | "inside_opened" | "brochure_opened"
  | "enquiry_started" | "enquiry_sent" | "filters_used";

function sessionId() {
  try {
    let id = sessionStorage.getItem("catalog-sid");
    if (!id) {
      id = crypto.randomUUID();
      sessionStorage.setItem("catalog-sid", id);
    }
    return id;
  } catch {
    return "no-storage-" + Math.random().toString(36).slice(2, 12);
  }
}

const sid = sessionId();
let base: string | null = API_URL;

/** Where events go (the catalog's `apiUrl`), or null to send none. */
export function setAnalyticsUrl(url: string | null) {
  base = url;
}

export function track(type: EventType, apt?: string | null, detail?: string) {
  if (!base) return;
  const body = JSON.stringify({ type, sid, ...(apt ? { apt } : {}), ...(detail ? { detail } : {}) });
  const blob = new Blob([body], { type: "application/json" });
  try {
    if (!navigator.sendBeacon?.(`${base}events`, blob)) {
      fetch(`${base}events`, { method: "POST", body, headers: { "Content-Type": "application/json" }, keepalive: true }).catch(() => {});
    }
  } catch { /* no server: nothing to record */ }
}

let filterTimer = 0;
/** Filters used: one event once the visitor stops changing them for 2 s. */
export function trackFilters(detail: string) {
  clearTimeout(filterTimer);
  filterTimer = window.setTimeout(() => track("filters_used", null, detail), 2000);
}
