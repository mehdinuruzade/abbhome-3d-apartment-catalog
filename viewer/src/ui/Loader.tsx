import { useEffect, useState } from "react";
import { useT } from "../i18n";
import { fetchRetry } from "../net";

type Download = { progress: number | null; url: string | null };
interface Entry { state: Download; listeners: Set<(s: Download) => void>; abort: AbortController; blobUrl: string | null; users: number }
const downloads = new Map<string, Entry>();

/** Starts downloading the model (once per URL) without waiting for the scene:
 *  the catalog calls it as soon as it knows 3D will be shown, so the model
 *  arrives alongside the apartment data and the scene's code. */
export function prefetchModel(url: string): Entry {
  let e = downloads.get(url);
  if (e) return e;
  const entry: Entry = { state: { progress: 0, url: null }, listeners: new Set(), abort: new AbortController(), blobUrl: null, users: 0 };
  downloads.set(url, entry);
  const set = (s: Download) => {
    entry.state = s;
    entry.listeners.forEach((l) => l(s));
  };
  (async () => {
    try {
      const res = await fetchRetry(url, { signal: entry.abort.signal });
      if (!res.ok || !res.body) throw new Error(String(res.status));
      const total = Number(res.headers.get("content-length")) || 0;
      const reader = res.body.getReader();
      const parts: Uint8Array[] = [];
      let loaded = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        loaded += value.length;
        set({ progress: total ? loaded / total : null, url: null });
      }
      entry.blobUrl = URL.createObjectURL(new Blob(parts, { type: "model/gltf-binary" }));
      set({ progress: 1, url: entry.blobUrl });
    } catch {
      if (!entry.abort.signal.aborted) set({ progress: 1, url });
    }
  })();
  return entry;
}

/** Downloads the model with progress, then hands it to the viewer as a local
 *  blob URL (the loader can't report bytes itself). `progress` is 0 to 1, or
 *  null while the size is unknown. Falls back to the plain URL if streaming
 *  isn't possible. Shares a download prefetchModel() started. */
export function useModelDownload(url: string) {
  const [state, setState] = useState<Download>(() => downloads.get(url)?.state ?? { progress: 0, url: null });
  useEffect(() => {
    const entry = prefetchModel(url);
    entry.users++;
    entry.listeners.add(setState);
    setState(entry.state);
    return () => {
      entry.users--;
      entry.listeners.delete(setState);
      // Let go of the download (and its copy in memory) once nothing uses it;
      // a moment later, so a remount (React's strict mode) keeps it.
      setTimeout(() => {
        if (entry.users > 0 || downloads.get(url) !== entry) return;
        downloads.delete(url);
        entry.abort.abort();
        if (entry.blobUrl) URL.revokeObjectURL(entry.blobUrl);
      }, 1000);
    };
  }, [url]);
  return state;
}

/** A link straight to an apartment, a tower or the sun study skips the start
 *  screen's button: the visitor came for that view. */
const DEEP_LINK = typeof location !== "undefined" &&
  ["apt", "tower", "floor", "inside", "study", "view"].some((k) => new URLSearchParams(location.search).has(k));

/** The start screen: a full-screen picture of the complex (`poster`, for now
 *  an image from the 3D model) with the project's name, a line about it, the
 *  loading progress and a Start button that is enabled once the model is in
 *  the scene. Fades out on Start (at once, for a deep link). */
export function LoadingScreen({ stage, progress, done, error, poster }: {
  stage: "data" | "model" | "preparing"; progress: number | null; done: boolean; error?: string | null; poster?: string;
}) {
  const t = useT();
  const [started, setStarted] = useState(DEEP_LINK);
  const [gone, setGone] = useState(false);
  const leaving = done && started;
  useEffect(() => {
    if (!leaving) return;
    const id = setTimeout(() => setGone(true), 600);
    return () => clearTimeout(id);
  }, [leaving]);
  if (gone) return null;
  const label = error ? t.loadError(error) : done ? t.startReady : stage === "data" ? t.loadingData
    : stage === "model" ? t.loadingModel : t.preparing;
  const pct = progress === null ? null : Math.round(progress * 100);
  return (
    <div className={["loading hero", leaving && "done"].filter(Boolean).join(" ")} style={poster ? { backgroundImage: `url(${poster})` } : undefined}
      // The Start click is not the visitor taking the camera: the slow turn round the complex goes on.
      onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <div className="hero-card">
        <svg className="loading-mark" viewBox="0 0 48 48" aria-hidden="true">
          <rect x="6" y="14" width="10" height="28" rx="1.5" />
          <rect x="19" y="6" width="10" height="36" rx="1.5" />
          <rect x="32" y="14" width="10" height="28" rx="1.5" />
        </svg>
        <h1>{t.project}</h1>
        <p className="address">{t.address}</p>
        <p className="tagline">{t.startTagline}</p>
        <div className="hero-start">
          {!error && (
            <button className="primary" disabled={!done} onClick={() => setStarted(true)} autoFocus={done}>
              {t.start}
            </button>
          )}
          <div role="status" aria-live="polite">
            {!error && !done && (
              <div className={pct === null || stage === "preparing" ? "loading-bar busy" : "loading-bar"}
                role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? undefined} aria-label={label}>
                <i style={{ width: `${stage === "preparing" ? 100 : pct ?? 30}%` }} />
              </div>
            )}
            <p className="loading-stage">{label}{!error && !done && stage === "model" && pct !== null && ` · ${pct}%`}</p>
          </div>
        </div>
      </div>
      {poster && <span className="poster-note">{t.posterNote}</span>}
    </div>
  );
}
