import { useSyncExternalStore } from "react";

// Apartments the visitor has saved (the heart in the details panel), by ID, in
// localStorage so they are still there on the next visit.

const KEY = "catalog-favourites";

function load(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

let saved = load();
const listeners = new Set<() => void>();

export function toggleFavourite(id: string) {
  saved = saved.includes(id) ? saved.filter((x) => x !== id) : [...saved, id];
  try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* storage blocked */ }
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => { listeners.delete(l); };
};

/** Saved apartment IDs, oldest first. */
export const useFavourites = () => useSyncExternalStore(subscribe, () => saved);
