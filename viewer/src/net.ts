// Loading that survives a dropped request.
//
// Now and then a browser cancels a batch of requests the moment they start
// (seen in Chrome, about one page load in five, on the development server and
// the production build alike, with no navigation and nothing in the page
// aborting them); on a phone a request also fails on a weak connection. One
// lost file used to take the whole 3D scene down and start it again. Every
// load here is tried again a few times, a little later each time, before it
// counts as failed.

/** Waits before the 2nd, 3rd and 4th try. */
export const RETRY_DELAYS = [200, 700, 2000];

/** fetch() for a GET, tried again on a network error or a 5xx answer. */
export async function fetchRetry(input: string, init?: RequestInit): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(input, init);
      if (res.status < 500 || attempt >= RETRY_DELAYS.length) return res;
    } catch (err) {
      if (attempt >= RETRY_DELAYS.length || init?.signal?.aborted) throw err;
    }
    await new Promise((r) => setTimeout(r, RETRY_DELAYS[attempt]));
  }
}

/** A lazily loaded part of the code (`() => import("./x")`), tried again the
 *  same way. A browser may remember a failed module request and fail every
 *  later import of it at once, so a retry asks for the chunk under a fresh
 *  address. The promise is shared: every caller waits for the same download. */
export function importRetry<T>(load: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null;
  return () => (pending ??= (async () => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await load();
      } catch (err) {
        if (attempt >= RETRY_DELAYS.length) {
          pending = null;              // a later call starts afresh
          throw err;
        }
        await new Promise((r) => setTimeout(r, RETRY_DELAYS[attempt]));
        const chunk = /https?:\/\/[^\s"']+\.js/.exec(String((err as Error)?.message ?? ""))?.[0];
        if (chunk) {
          try {
            return (await import(/* @vite-ignore */ `${chunk}?retry=${attempt + 1}`)) as T;
          } catch { /* next round */ }
        }
      }
    }
  })());
}

/** The page's own pictures (<img>, and <image> in the plans' SVG) tried again
 *  the same way: a picture that fails to load is asked for again under a
 *  fresh address, a little later each time. Installed once, for the whole page. */
export function retryBrokenImages() {
  if (typeof window === "undefined" || (window as { __retryImages?: boolean }).__retryImages) return;
  (window as { __retryImages?: boolean }).__retryImages = true;
  const tries = new WeakMap<Element, number>();
  window.addEventListener("error", (e) => {
    const el = e.target as Element | null;
    if (!(el instanceof HTMLImageElement) && !(el instanceof SVGImageElement)) return;
    const attr = el instanceof HTMLImageElement ? "src" : "href";
    const src = el.getAttribute(attr);
    if (!src || src.startsWith("data:") || src.startsWith("blob:")) return;
    const n = tries.get(el) ?? 0;
    if (n >= RETRY_DELAYS.length) return;
    tries.set(el, n + 1);
    const base = src.replace(/([?&])retry=\d+$/, "").replace(/[?&]$/, "");
    setTimeout(() => {
      if (el.getAttribute(attr) === src) el.setAttribute(attr, `${base}${base.includes("?") ? "&" : "?"}retry=${n + 1}`);
    }, RETRY_DELAYS[n]);
  }, true);       // load errors don't bubble: listen on the way down
}
