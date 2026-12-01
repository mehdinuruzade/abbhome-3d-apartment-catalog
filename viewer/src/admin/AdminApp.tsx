import { useCallback, useEffect, useMemo, useState, type CSSProperties, type FormEvent } from "react";
import { formatArea, STATUS } from "../catalog/catalog";
import type { Apartment, Status } from "../catalog/types";
import { API_URL } from "../config";
import { LANGS, setLang, shortDate, useLang, useT, type Strings } from "../i18n";
import { UnitGrid } from "../ui/Units";
import "./admin.css";

// The proof-of-concept back office at /admin: log in with the server's
// password, then set statuses and prices (one by one, or many at once) so the
// catalog shows live availability, see the floors as a grid by status, read
// the enquiries the demo form collected (read only, CSV export: following them
// up is for the CRM that will be built separately), and the analytics. Talks
// to the POC server (server/); the session is an HttpOnly cookie.

type Row = Apartment & { note: string; updated: string | null };
interface Lead {
  id: string; created: string; apartment: string; route: "cash" | "mortgage"; user: { id: string; name: string };
  link: string; lang: string;
}
interface Summary {
  mostViewed: { id: string; count: number }[]; mostSaved: { id: string; count: number }[];
  perDay: { day: string; views: number; enquiries: number }[]; funnel: Record<string, number>;
  totals: Record<string, number>;
  routes?: { cash: number; mortgage: number };
}

const api = (path: string, init?: RequestInit) => fetch(`${API_URL}${path}`, {
  credentials: "same-origin", ...init,
  headers: init?.body ? { "Content-Type": "application/json" } : undefined,
});

export default function AdminApp() {
  const t = useT();
  const lang = useLang();
  const [auth, setAuth] = useState<"checking" | "out" | "in" | "down" | "nopass">("checking");
  const [tab, setTab] = useState<"apartments" | "grid" | "leads" | "analytics">("apartments");
  useEffect(() => {
    document.title = t.adminTitle;
    api("admin/me").then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((me: { configured: boolean; loggedIn: boolean }) => setAuth(!me.configured ? "nopass" : me.loggedIn ? "in" : "out"),
        () => setAuth("down"));
  }, [t]);

  return (
    <div className="admin">
      <header className="admin-bar">
        <strong>{t.adminTitle}</strong>
        {auth === "in" && (
          <nav role="tablist">
            {(["apartments", "grid", "leads", "analytics"] as const).map((k) => (
              <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
                {{ apartments: t.tabApartments, grid: t.tabGrid, leads: t.tabLeads, analytics: t.tabAnalytics }[k]}
              </button>
            ))}
          </nav>
        )}
        <span className="spacer" />
        <a href="/">{t.openCatalog}</a>
        <div className="lang" role="group" aria-label={t.language}>
          {LANGS.map((l) => <button key={l} aria-pressed={lang === l} onClick={() => setLang(l)}>{l.toUpperCase()}</button>)}
        </div>
        {auth === "in" && <button onClick={() => api("admin/logout", { method: "POST" }).then(() => setAuth("out"))}>{t.logOut}</button>}
      </header>
      <main>
        {auth === "checking" && <p className="muted">…</p>}
        {auth === "down" && <p className="form-error">{t.serverDown}</p>}
        {auth === "nopass" && <p className="form-error">Set ADMIN_PASSWORD (or ~/.config/catalog/admin-password) on the server.</p>}
        {auth === "out" && <Login onIn={() => setAuth("in")} />}
        {auth === "in" && (tab === "apartments" || tab === "grid"
          ? <Apartments grid={tab === "grid"} />
          : tab === "leads" ? <Leads /> : <Analytics />)}
      </main>
    </div>
  );
}

function Login({ onIn }: { onIn: () => void }) {
  const t = useT();
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const password = String(new FormData(e.currentTarget).get("password") ?? "");
    const r = await api("admin/login", { method: "POST", body: JSON.stringify({ password }) }).catch(() => null);
    if (r?.ok) onIn();
    else setError(r ? ((await r.json().catch(() => ({}))).error ?? String(r.status)) : t.serverDown);
  };
  return (
    <form className="admin-login card" onSubmit={submit}>
      <label>{t.password}<input name="password" type="password" autoComplete="current-password" autoFocus required /></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="primary" type="submit">{t.logIn}</button>
    </form>
  );
}

// ------------------------------------------------------------- apartments --

function Apartments({ grid }: { grid: boolean }) {
  const t = useT();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState({ tower: "", floor: "", type: "", status: "" });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const load = useCallback(() => api("admin/apartments").then((r) => r.json()).then(setRows, () => setError(t.serverDown)), [t]);
  useEffect(() => { load(); }, [load]);

  /** Saves a change to some apartments and shows it at once. */
  const patch = async (ids: string[], change: Partial<Pick<Row, "status" | "price" | "note">>) => {
    const r = await api("admin/apartments", { method: "PATCH", body: JSON.stringify({ ids, ...change }) }).catch(() => null);
    if (!r?.ok) {
      setError(t.saveFailed);
      return;
    }
    setError(null);
    const now = new Date().toISOString();
    setRows((list) => list && list.map((a) => (ids.includes(a.id) ? { ...a, ...change, updated: now } : a)));
  };

  const options = useMemo(() => {
    const all = rows ?? [];
    const uniq = (f: (a: Row) => string | number) => [...new Set(all.map(f))].sort((a, b) => (a < b ? -1 : 1));
    return { tower: uniq((a) => a.tower), floor: uniq((a) => a.floor), type: uniq((a) => a.type) };
  }, [rows]);
  const shown = useMemo(() => (rows ?? []).filter((a) =>
    (!filter.tower || a.tower === filter.tower) && (!filter.floor || String(a.floor) === filter.floor) &&
    (!filter.type || a.type === filter.type) && (!filter.status || a.status === filter.status)), [rows, filter]);
  if (!rows) return <p className="muted">{error ?? "…"}</p>;
  const toggle = (id: string) => setPicked((s) => {
    const next = new Set(s);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });

  return (
    <section className="admin-apartments">
      <div className="admin-filters">
        {(["tower", "floor", "type"] as const).map((k) => (
          <label key={k}>{{ tower: t.colTower, floor: t.colFloor, type: t.colType }[k]}
            <select value={filter[k]} onChange={(e) => setFilter({ ...filter, [k]: e.target.value })}>
              <option value="">{t.all}</option>
              {options[k].map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          </label>
        ))}
        <label>{t.colStatus}
          <select value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value })}>
            <option value="">{t.all}</option>
            {(Object.keys(STATUS) as Status[]).map((s) => <option key={s} value={s}>{t.status[s]}</option>)}
          </select>
        </label>
        <span className="muted">{t.shownOf(shown.length, rows.length)}</span>
      </div>
      <BulkBar t={t} picked={picked} onClear={() => setPicked(new Set())} onApply={(change) => patch([...picked], change)}
        onPickAll={() => setPicked(new Set(shown.map((a) => a.id)))} />
      {error && <p className="form-error" role="alert">{error}</p>}
      {grid ? <FloorGrid rows={shown} picked={picked} onToggle={toggle} /> : (
        <div className="table-wrap card">
          <table className="admin-table">
            <thead>
              <tr>
                <th><input type="checkbox" aria-label={t.selectAll} checked={shown.length > 0 && shown.every((a) => picked.has(a.id))}
                  onChange={(e) => setPicked(e.target.checked ? new Set(shown.map((a) => a.id)) : new Set())} /></th>
                <th>{t.colApartment}</th><th>{t.colTower}</th><th>{t.colFloor}</th><th>{t.colType}</th><th>{t.colArea}</th>
                <th>{t.colStatus}</th><th>{t.colPrice}</th><th>{t.colNote}</th><th>{t.colUpdated}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((a) => (
                <tr key={a.id} className={picked.has(a.id) ? "picked" : undefined}>
                  <td><input type="checkbox" checked={picked.has(a.id)} onChange={() => toggle(a.id)} aria-label={a.number} /></td>
                  <td><strong>{a.number}</strong> <span className="muted">{a.id}</span></td>
                  <td>{a.tower}</td><td>{a.floor}</td><td>{a.type}</td><td>{formatArea(a.area_m2)}</td>
                  <td>
                    <select className="status-select" value={a.status} aria-label={`${t.colStatus} ${a.number}`}
                      style={{ "--status": STATUS[a.status].color } as CSSProperties}
                      onChange={(e) => patch([a.id], { status: e.target.value as Status })}>
                      {(Object.keys(STATUS) as Status[]).map((s) => <option key={s} value={s}>{t.status[s]}</option>)}
                    </select>
                  </td>
                  <td><PriceInput value={a.price} label={`${t.colPrice} ${a.number}`} onSave={(price) => patch([a.id], { price })} /></td>
                  <td><input className="note" defaultValue={a.note} maxLength={500} aria-label={`${t.colNote} ${a.number}`}
                    onBlur={(e) => e.target.value !== a.note && patch([a.id], { note: e.target.value })} /></td>
                  <td className="muted">{a.updated ? new Date(a.updated).toLocaleString(t.locale, { dateStyle: "short", timeStyle: "short" }) : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** A price in manat, saved when the field is left or Enter pressed; empty is "on request". */
function PriceInput({ value, label, onSave }: { value: number | null; label: string; onSave: (price: number | null) => void }) {
  const [text, setText] = useState(value === null ? "" : String(value));
  useEffect(() => setText(value === null ? "" : String(value)), [value]);
  const commit = () => {
    const next = text.trim() === "" ? null : Math.round(+text.replace(/\s/g, ""));
    if (next !== null && (!Number.isFinite(next) || next < 0)) return setText(value === null ? "" : String(value));
    if (next !== value) onSave(next);
  };
  return (
    <input className="price" type="text" inputMode="numeric" value={text} aria-label={label} placeholder="–"
      onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} />
  );
}

function BulkBar({ t, picked, onClear, onApply, onPickAll }: {
  t: Strings; picked: Set<string>; onClear: () => void; onPickAll: () => void;
  onApply: (change: { status?: Status; price?: number | null }) => void;
}) {
  const [status, setStatus] = useState<Status>("reserved");
  const [price, setPrice] = useState("");
  return (
    <div className="bulk-bar card">
      <strong>{t.selectedN(picked.size)}</strong>
      <button onClick={onPickAll}>{t.selectAll}</button>
      {picked.size > 0 && <button onClick={onClear}>{t.clearSelection}</button>}
      <span className="spacer" />
      <label>{t.setStatus}
        <select value={status} onChange={(e) => setStatus(e.target.value as Status)}>
          {(Object.keys(STATUS) as Status[]).map((s) => <option key={s} value={s}>{t.status[s]}</option>)}
        </select>
      </label>
      <button disabled={!picked.size} onClick={() => onApply({ status })}>{t.apply}</button>
      <label>{t.setPrice}
        <input type="text" inputMode="numeric" value={price} placeholder="–" onChange={(e) => setPrice(e.target.value)} />
      </label>
      <button disabled={!picked.size || (price.trim() !== "" && !(+price >= 0))}
        onClick={() => onApply({ price: price.trim() === "" ? null : Math.round(+price) })}>{t.apply}</button>
    </div>
  );
}

/** The towers as status grids (the buyers' availability grid, Units.tsx); a click selects for the bulk bar. */
function FloorGrid({ rows, picked, onToggle }: { rows: Row[]; picked: Set<string>; onToggle: (id: string) => void }) {
  return (
    <div className="card">
      <UnitGrid apartments={rows} onCell={(a) => onToggle(a.id)} picked={(a) => picked.has(a.id)} />
    </div>
  );
}

// ------------------------------------------------------------------ leads --

function Leads() {
  const t = useT();
  const [leads, setLeads] = useState<Lead[] | null>(null);
  useEffect(() => { api("admin/leads").then((r) => r.json()).then(setLeads, () => setLeads([])); }, []);
  if (!leads) return <p className="muted">…</p>;
  return (
    <section>
      <div className="bulk-bar card">
        <strong>{t.tabLeads}: {leads.length}</strong>
        <span className="spacer" />
        <a className="button" href={`${API_URL}admin/leads.csv`} download>{t.exportCsv}</a>
      </div>
      {leads.length === 0 ? <p className="muted">{t.noLeads}</p> : (
        <div className="table-wrap card">
          <table className="admin-table">
            <thead>
              <tr>
                <th>{t.colDate}</th><th>{t.colApartment}</th><th>{t.colRoute}</th><th>{t.colUser}</th>
              </tr>
            </thead>
            <tbody>
              {leads.map((l) => (
                <tr key={l.id}>
                  <td>{new Date(l.created).toLocaleString(t.locale, { dateStyle: "short", timeStyle: "short" })}</td>
                  <td>{l.link ? <a href={l.link} target="_blank" rel="noopener noreferrer">{l.apartment}</a> : l.apartment}</td>
                  <td>{l.route === "cash" ? t.routeCash : t.routeMortgage}</td>
                  <td>{l.user?.name || t.demoUser} <span className="muted">{l.user?.id}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// -------------------------------------------------------------- analytics --

function Analytics() {
  const t = useT();
  const [data, setData] = useState<Summary | null>(null);
  const [numbers, setNumbers] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    api("admin/analytics").then((r) => r.json()).then(setData, () => setData(null));
    api("admin/apartments").then((r) => r.json()).then((rows: Row[]) => setNumbers(new Map(rows.map((a) => [a.id, a.number]))), () => {});
  }, []);
  if (!data) return <p className="muted">…</p>;
  const steps = ["visited", "opened", "saved", "inside", "started", "sent"];
  const top = Math.max(1, data.funnel.visited ?? 0);
  return (
    <section className="analytics">
      <div className="card">
        <h3>{t.funnel}</h3>
        {steps.map((k) => (
          <div key={k} className="funnel-row">
            <span>{t.funnelSteps[k]}</span>
            <div className="bar"><i style={{ width: `${(100 * (data.funnel[k] ?? 0)) / top}%` }} /></div>
            <strong>{data.funnel[k] ?? 0}</strong>
          </div>
        ))}
      </div>
      <div className="card">
        <h3>{t.routeSplit}</h3>
        {(["cash", "mortgage"] as const).map((k) => (
          <div key={k} className="funnel-row">
            <span>{k === "cash" ? t.routeCash : t.routeMortgage}</span>
            <div className="bar"><i style={{ width: `${(100 * (data.routes?.[k] ?? 0)) / Math.max(1, (data.routes?.cash ?? 0) + (data.routes?.mortgage ?? 0))}%` }} /></div>
            <strong>{data.routes?.[k] ?? 0}</strong>
          </div>
        ))}
      </div>
      <Ranking title={t.mostViewed} rows={data.mostViewed} numbers={numbers} empty={t.noData} />
      <Ranking title={t.mostSaved} rows={data.mostSaved} numbers={numbers} empty={t.noData} />
      <Daily title={t.viewsPerDay} days={data.perDay} pick={(d) => d.views} t={t} />
      <Daily title={t.enquiriesPerDay} days={data.perDay} pick={(d) => d.enquiries} t={t} />
    </section>
  );
}

function Ranking({ title, rows, numbers, empty }:
  { title: string; rows: { id: string; count: number }[]; numbers: Map<string, string>; empty: string }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <div className="card">
      <h3>{title}</h3>
      {rows.length === 0 ? <p className="muted">{empty}</p> : rows.map((r) => (
        <div key={r.id} className="funnel-row">
          <span><a href={`/?apt=${r.id}`} target="_blank" rel="noopener noreferrer">{numbers.get(r.id) ?? r.id}</a></span>
          <div className="bar"><i style={{ width: `${(100 * r.count) / max}%` }} /></div>
          <strong>{r.count}</strong>
        </div>
      ))}
    </div>
  );
}

/** A bar a day for the last 30 days (days without events show as gaps). */
function Daily({ title, days, pick, t }: { title: string; days: Summary["perDay"]; pick: (d: Summary["perDay"][number]) => number; t: Strings }) {
  const byDay = new Map(days.map((d) => [d.day, pick(d)]));
  const list = Array.from({ length: 30 }, (_, i) => new Date(Date.now() - (29 - i) * 86400_000).toISOString().slice(0, 10));
  const max = Math.max(1, ...list.map((d) => byDay.get(d) ?? 0));
  return (
    <div className="card">
      <h3>{title}</h3>
      {days.length === 0 ? <p className="muted">{t.noData}</p> : (
        <svg className="daily" viewBox="0 0 300 110" role="img" aria-label={title}>
          {list.map((d, i) => {
            const v = byDay.get(d) ?? 0, h = (90 * v) / max;
            return (
              <g key={d}>
                <rect x={i * 10 + 1} y={95 - h} width={8} height={Math.max(h, 0.5)} rx={1.5}><title>{`${shortDate(d, t)}: ${v}`}</title></rect>
                {(i === 0 || i === 29 || (i % 7 === 1 && i > 1 && i < 26)) && (
                  <text x={i === 0 ? 1 : i === 29 ? 299 : i * 10 + 5} y={107} textAnchor={i === 0 ? "start" : i === 29 ? "end" : "middle"}>
                    {shortDate(d, t)}
                  </text>
                )}
              </g>
            );
          })}
          <text x={2} y={9} className="max">{max}</text>
        </svg>
      )}
    </div>
  );
}
