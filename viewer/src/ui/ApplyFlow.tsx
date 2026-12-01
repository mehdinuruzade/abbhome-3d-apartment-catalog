import { useEffect, useRef, useState, type FormEvent } from "react";
import { track } from "../analytics";
import type { Apartment } from "../catalog/types";
import { formatPriceIn, useT } from "../i18n";

/** How the buyer means to pay. */
export type PurchaseRoute = "cash" | "mortgage";

/** The ABB Home user, as the host site knows them (only a display name is needed here). */
export interface CatalogUser {
  id: string;
  name: string;
}

const MOCK_KEY = "catalog-demo-user";

/** The stand-in ABB Home user of the standalone demo (sessionStorage, this tab only). */
export function mockUser(): CatalogUser | null {
  try { return JSON.parse(sessionStorage.getItem(MOCK_KEY) ?? "null"); } catch { return null; }
}
function setMockUser(user: CatalogUser | null) {
  try {
    if (user) sessionStorage.setItem(MOCK_KEY, JSON.stringify(user));
    else sessionStorage.removeItem(MOCK_KEY);
  } catch { /* storage blocked: the demo just asks again */ }
}

interface Props {
  apt: Apartment;
  /** The logged-in user, or null. */
  user: CatalogUser | null;
  /** On abbhome.az: show the site's own login (the user prop then changes and the flow carries on).
   *  Absent: the standalone demo shows a mock login. */
  onLoginRequired?: (apt: Apartment) => void;
  /** The demo's mock login and logout. */
  onMockUser: (user: CatalogUser | null) => void;
  /** The buyer chose: hand the application over. Resolves false if it could not be delivered. */
  onSubmit: (route: PurchaseRoute, user: CatalogUser) => Promise<boolean>;
  /** Close once handed over (the host site takes it from there) instead of showing a confirmation. */
  closeWhenSent: boolean;
  onClose: () => void;
}

/** Apply for an apartment: log in to ABB Home (a mock in the standalone
 *  demo), choose cash purchase or a mortgage loan, and the application goes
 *  to the host site (onEnquire) or, in the demo, to the POC server. */
export function ApplyFlow({ apt, user, onLoginRequired, onMockUser, onSubmit, closeWhenSent, onClose }: Props) {
  const t = useT();
  const [route, setRoute] = useState<PurchaseRoute | null>(null);
  const [state, setState] = useState<"choosing" | "sending" | "sent" | "failed">("choosing");
  const first = useRef<HTMLInputElement | HTMLButtonElement>(null);
  useEffect(() => { track("enquiry_started", apt.id, user ? undefined : "login"); }, [apt.id]);
  useEffect(() => { first.current?.focus(); }, [user, state]);

  const mockLogin = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    // An empty name shows as "Demo buyer" in whatever language is on.
    const name = String(new FormData(e.currentTarget).get("name") ?? "").trim().slice(0, 60);
    const next = { id: `demo-${crypto.randomUUID().slice(0, 8)}`, name };
    setMockUser(next);
    onMockUser(next);
  };
  const send = async () => {
    if (!route || !user) return;
    setState("sending");
    const ok = await onSubmit(route, user);
    if (ok) track("enquiry_sent", apt.id, route);
    if (ok && closeWhenSent) onClose();
    else setState(ok ? "sent" : "failed");
  };

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className="panel apply" role="dialog" aria-modal="true" aria-label={t.applyTitle(apt.number)}
        onClick={(e) => e.stopPropagation()} onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            onClose();
          }
        }}>
        <header>
          <div>
            <p className="eyebrow">{t.eyebrow(apt.tower, apt.floor, apt.type)} · {formatPriceIn(apt.price, t)}</p>
            <h2>{t.applyTitle(apt.number)}</h2>
          </div>
          <button className="icon" onClick={onClose} aria-label={t.close}>×</button>
        </header>
        <ol className="apply-steps" aria-hidden="true">
          <li className={user ? "done" : "now"}>{t.stepLogin}</li>
          <li className={state === "sent" ? "done" : user ? "now" : undefined}>{t.stepRoute}</li>
          <li className={state === "sent" ? "now" : undefined}>{t.stepDone}</li>
        </ol>

        {!user ? (
          onLoginRequired ? (
            // On abbhome.az: the site's own login.
            <div className="apply-body">
              <p>{t.loginNeeded}</p>
              <button ref={first as React.RefObject<HTMLButtonElement>} className="primary" onClick={() => onLoginRequired(apt)}>
                {t.loginAbb}
              </button>
            </div>
          ) : (
            // The standalone demo: a stand-in, no password, nothing sent.
            <form className="apply-body mock-login" onSubmit={mockLogin}>
              <p className="mock-badge">{t.mockBadge}</p>
              <p>{t.loginNeeded}</p>
              <label>{t.demoName}
                <input ref={first as React.RefObject<HTMLInputElement>} name="name" autoComplete="off" maxLength={60}
                  placeholder={t.demoUser} />
              </label>
              <button className="primary" type="submit">{t.loginAbb}</button>
              <p className="muted small">{t.mockNote}</p>
            </form>
          )
        ) : state === "sent" ? (
          <div className="apply-body" role="status">
            <strong className="apply-done">{t.appliedTitle}</strong>
            <p>{t.appliedText(apt.number, route === "cash" ? t.routeCash : t.routeMortgage)}</p>
            <button ref={first as React.RefObject<HTMLButtonElement>} className="primary" onClick={onClose}>{t.close}</button>
          </div>
        ) : (
          <div className="apply-body">
            <p className="logged-in">
              {t.loggedInAs(user.name || t.demoUser)}
              {!onLoginRequired && (
                <button className="link" onClick={() => { setMockUser(null); onMockUser(null); }}>{t.logOut}</button>
              )}
            </p>
            <fieldset className="routes">
              <legend>{t.howToBuy}</legend>
              {(["cash", "mortgage"] as const).map((r, i) => (
                <label key={r} className={route === r ? "route picked" : "route"}>
                  <input ref={i === 0 ? first as React.RefObject<HTMLInputElement> : undefined} type="radio" name="route"
                    value={r} checked={route === r} onChange={() => setRoute(r)} />
                  <span>
                    <strong>{r === "cash" ? t.routeCash : t.routeMortgage}</strong>
                    <small>{r === "cash" ? t.routeCashNote : t.routeMortgageNote}</small>
                  </span>
                </label>
              ))}
            </fieldset>
            {state === "failed" && <p className="form-error" role="alert">{t.sendFailed}</p>}
            <button className="primary" disabled={!route || state === "sending"} onClick={send}>
              {state === "sending" ? t.sending : t.continueApply}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
