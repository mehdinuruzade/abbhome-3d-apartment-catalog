import { useLayoutEffect, useRef } from "react";

/** Keep focus and pointer events off the scene behind a sheet or dialog.
 * Scope this to the catalog so an embedded viewer never disables its host. */
export function usePanelFocus(panel: string | null) {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = root.current;
    if (!panel || !el) return;
    const previous = document.activeElement;
    const allowed = panel === "search" ? ".filters,.search-backdrop"
      : panel === "location" ? ".loc-map,.modules" : ".dialog-backdrop";
    const background = [...el.children].filter((child): child is HTMLElement =>
      child instanceof HTMLElement && !child.inert && !child.matches(allowed));
    background.forEach((child) => { child.inert = true; });
    const target = el.querySelector<HTMLElement>(".sheet .panel-toggle, .loc-map .map-view, .dialog-backdrop [role=dialog]");
    target?.focus({ preventScroll: true });
    return () => {
      background.forEach((child) => { child.inert = false; });
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [panel]);
  return root;
}
