import { useCallback, useEffect, useRef, useState } from "react";

const keys = ["tower", "floor", "apt", "inside"] as const;
type Panel = "search" | "compare" | "browse" | "walk" | "location" | "apply" | "plan";
type Route = Record<typeof keys[number], string | null> & { panel: Panel | null };

function readRoute(panel: Panel | null = null): Route {
  const params = new URLSearchParams(location.search);
  return { tower: params.get("tower"), floor: params.get("floor"), apt: params.get("apt"), inside: params.get("inside"), panel };
}

function depth(r: Route) {
  if (r.inside !== null) return r.inside === "dollhouse" ? 4 : 5;
  return r.apt ? 3 : r.floor ? 2 : r.tower ? 1 : 0;
}

const same = (a: Route, b: Route) => a.panel === b.panel && keys.every((key) => a[key] === b[key]);

/** Keep a whole selection in one history entry. Panels are transient, so a
 * shared URL opens the underlying home. Embeds leave Back to the host. */
export function useCatalogRoute(standalone: boolean) {
  const [route, setRoute] = useState(() => readRoute());
  const trail = useRef([route]);
  const index = useRef(0);
  const [session] = useState(() => performance.now());
  const navigate = useCallback((patch: Partial<Route>, replace = false) => {
    const prev = trail.current[index.current];
    const next = { ...prev, panel: null, ...patch };
    if (same(prev, next)) return;

    // A breadcrumb or Exit can go up several steps. Reuse that entry so
    // Back doesn't put the visitor straight back into the room they left.
    if (!replace && !prev.panel && !next.panel && depth(next) < depth(prev)) {
      for (let i = index.current - 1; i >= 0; i--) {
        if (same(trail.current[i], next)) {
          history.go(i - index.current);
          return;
        }
      }
    }

    const url = new URL(location.href);
    for (const k of keys) {
      const value = next[k];
      if (value === null) url.searchParams.delete(k);
      else url.searchParams.set(k, value);
    }
    // Peer changes (including walking through doors) stay on one step.
    const push = standalone && !replace && (!!next.panel || !!prev.panel || depth(next) > depth(prev));
    if (push) {
      index.current++;
      trail.current.length = index.current;
    }
    const state = standalone ? { ...history.state, catalog: { session, index: index.current } } : history.state;
    if (push) history.pushState(state, "", url);
    else history.replaceState(state, "", url);
    trail.current[index.current] = next;
    setRoute(next);
  }, [session, standalone]);

  useEffect(() => {
    if (!standalone) return;
    const restore = (event: PopStateEvent) => {
      const entry = event.state?.catalog;
      index.current = entry?.session === session ? entry.index : 0;
      const next = readRoute(trail.current[index.current]?.panel);
      trail.current[index.current] = next;
      setRoute(next);
    };
    addEventListener("popstate", restore);
    return () => removeEventListener("popstate", restore);
  }, [standalone, session]);

  // A fresh deep link has no parent entry owned by this viewer.
  const back = useCallback(() => {
    if (index.current > 0) {
      history.back();
      return;
    }
    const r = trail.current[0];
    if (r.panel) navigate({}, true);
    else if (r.inside !== null) navigate({ inside: r.inside === "dollhouse" ? null : "dollhouse" }, true);
    else if (r.apt) navigate({ apt: null }, true);
    else if (r.floor) navigate({ floor: null }, true);
    else if (r.tower) navigate({ tower: null }, true);
  }, [navigate]);
  return { route, navigate, back };
}
