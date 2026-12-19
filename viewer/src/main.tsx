import { lazy, StrictMode, Suspense, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { ApartmentCatalog } from "./ApartmentCatalog";
import { PACKAGE_URL, SHARED_URL } from "./config";
import { useLang, useT } from "./i18n";
import "./styles.css";

// Demo page: the catalog, the POC back office at /admin, and at /host-example
// the catalog driven as abbhome.az would drive it (both loaded only there). On your site, render <ApartmentCatalog> inside any element with a
// height; it sends enquiries to the sales API, or to your own onEnquire.
const AdminApp = lazy(() => import("./admin/AdminApp"));
const HostExample = lazy(() => import("./HostExample"));
// The renders on their own (a preview of the hand-over package) are at /levels.
const LevelsViewer = lazy(() => import("./levels/LevelsViewer"));
const page = location.pathname.replace(/\/+$/, "");

// Only the standalone pages own the document language and title.
function PageLanguage() {
  const lang = useLang();
  const t = useT();
  useLayoutEffect(() => {
    document.documentElement.lang = lang;
    const syncLink = () => {
      const url = new URL(location.href);
      if (url.searchParams.has("lang") && url.searchParams.get("lang") !== lang) {
        url.searchParams.set("lang", lang);
        history.replaceState(history.state, "", url);
      }
    };
    syncLink();
    addEventListener("popstate", syncLink);
    if (!page.endsWith("/admin") && !new URLSearchParams(location.search).has("brochure")) {
      document.title = t.catalogTitle;
    }
    return () => removeEventListener("popstate", syncLink);
  }, [lang, t]);
  return null;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PageLanguage />
    {page.endsWith("/admin") ? <Suspense fallback={null}><AdminApp /></Suspense>
      : page.endsWith("/host-example") ? <Suspense fallback={null}><HostExample /></Suspense>
        : page.endsWith("/levels") ? <Suspense fallback={null}><LevelsViewer /></Suspense>
          : <ApartmentCatalog browserHistory={window.parent === window} dataUrl={PACKAGE_URL} sharedUrl={SHARED_URL} />}
  </StrictMode>,
);
