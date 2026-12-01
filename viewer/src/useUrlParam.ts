import { useCallback, useState } from "react";

/** One query-string parameter as React state, mirrored in the address bar so a
 *  copied link opens the same apartment or floor. */
export function useUrlParam(name: string): [string | null, (value: string | null) => void] {
  const [value, setValue] = useState(() => new URLSearchParams(location.search).get(name));
  const update = useCallback((next: string | null) => {
    const params = new URLSearchParams(location.search);
    if (next === null) params.delete(name);
    else params.set(name, next);
    const query = params.toString();
    history.replaceState(history.state, "", `${location.pathname}${query ? `?${query}` : ""}${location.hash}`);
    setValue(next);
  }, [name]);
  return [value, update];
}
