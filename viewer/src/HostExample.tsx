import { useState } from "react";
import { ApartmentCatalog, type CatalogUser } from "./ApartmentCatalog";

// How abbhome.az would drive the catalog as a React component, at
// /host-example: the site owns the login (here a stand-in button) and passes
// `user`; the catalog asks for a login through onLoginRequired and hands the
// application (apartment, cash or mortgage, user) to onEnquire; the site hears
// which apartment is open through onApartmentChange. Nothing is sent anywhere.
export default function HostExample() {
  const [user, setUser] = useState<CatalogUser | null>(null);
  const [asking, setAsking] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const note = (line: string) => setLog((l) => [...l.slice(-4), `${new Date().toLocaleTimeString()}  ${line}`]);
  return (
    <div className="host-example">
      <header>
        <strong>abbhome.az (example host page)</strong>
        <span>{user ? `Logged in: ${user.name}` : "Logged out"}</span>
        {user && <button onClick={() => setUser(null)}>Log out</button>}
      </header>
      <div className="host-catalog">
        <ApartmentCatalog
          apiUrl="/api/"
          user={user}
          onLoginRequired={(apt) => { note(`onLoginRequired(${apt.number})`); setAsking(true); }}
          onEnquire={(apt, route, who) => note(`onEnquire(${apt.number}, "${route}", ${who.id})`)}
          onApartmentChange={(apt) => note(`onApartmentChange(${apt?.number ?? "null"})`)}
        />
        {asking && (
          <div className="host-login" role="dialog" aria-label="ABB Home login (example)">
            <p>The site's own login form goes here.</p>
            <button className="primary" onClick={() => { setUser({ id: "abb-1001", name: "Example user" }); setAsking(false); }}>
              Log in (example)
            </button>
            <button onClick={() => setAsking(false)}>Cancel</button>
          </div>
        )}
      </div>
      <pre className="host-log" aria-live="polite">{log.join("\n")}</pre>
    </div>
  );
}
