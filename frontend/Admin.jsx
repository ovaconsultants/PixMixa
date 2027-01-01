import React, { useEffect, useState } from "react";
import { account } from "./account";
import { sections } from "./Accounts";
const states = ["ACTIVE", "INACTIVE", "SUSPENDED", "DELETED"],
  queue = ["NEW", "IN_PROGRESS", "RESOLVED", "CLOSED"];
const groups = {
  reports: [
    "reports",
    "weekly",
    "monthly",
    "features",
    "leaders",
    "logins",
    "registrations",
  ],
  prompts: ["prompts", "history"],
  errors: ["errors", "frequency"],
  roles: ["roles", "audit"],
};
const names = {
  ...sections,
  reports: "Active users",
  weekly: "Weekly",
  monthly: "Monthly",
  features: "Features",
  leaders: "Top users",
  logins: "Daily logins",
  registrations: "Registrations",
  history: "Prompt history",
  frequency: "Error frequency",
  audit: "Audit trail",
  activity: "Activity history",
  signins: "Login history",
  sessions: "Sessions",
};
const pretty = (s) =>
  s.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());
function display(v) {
  if (v == null) return "—";
  if (Array.isArray(v)) return v.join(", ");
  if (typeof v === "object") return JSON.stringify(v);
  if (
    typeof v === "string" &&
    /^\d{4}-\d\d-\d\dT\d\d:/.test(v) &&
    !isNaN(Date.parse(v))
  )
    return new Date(v).toLocaleString();
  return String(v);
}
function Select({ name, items }) {
  return (
    <select aria-label={name} name={name}>
      <option value="">All {name}</option>
      {items.map((v) => (
        <option key={v}>{v}</option>
      ))}
    </select>
  );
}
export default function Admin({ user }) {
  const allowed = Object.keys(sections).filter((k) =>
    user.permissions.includes(k),
  );
  const params = new URLSearchParams(location.search);
  const root = params.get("section") || allowed[0];
  const [tab, switchTab] = useState(root),
    [page, setPage] = useState(0),
    [filters, filter] = useState({}),
    [rows, setRows] = useState(null),
    [notice, warn] = useState(""),
    [version, refresh] = useState(0),
    [selected, select] = useState(null),
    [busy, lock] = useState(false);
  const can = (k) => user.permissions.includes(k);
  const history = (key, row) => {
    switchTab(key);
    setPage(0);
    filter(row ? { user_id: row.id } : {});
    select(row || null);
  };
  useEffect(() => {
    let current = true;
    setRows(null);
    warn("");
    account("admin/" + tab + "?" + new URLSearchParams({ ...filters, page }))
      .then((data) => {
        if (current) setRows(data);
      })
      .catch((e) => {
        if (current) warn(e.message);
      });
    return () => {
      current = false;
    };
  }, [tab, page, filters, version]);
  async function change(action, id, value = "", notes = "") {
    if (
      busy ||
      !confirm(
        "Confirm " +
          action +
          " " +
          (action === "purge" ? "permanent deletion" : value) +
          "?",
      )
    )
      return;
    lock(true);
    try {
      await account("admin", { action, id, value, notes });
      refresh((x) => x + 1);
    } catch (e) {
      warn(e.message);
    } finally {
      lock(false);
    }
  }
  function actions(row) {
    const { id, status, roles } = row;
    if (tab === "users")
      return (
        <div className="ops">
          <details>
            <summary>View profile</summary>
            {Object.entries(row).map(([k, v]) => (
              <p key={k}>
                {pretty(k)} · {display(v)}
              </p>
            ))}
          </details>
          {[
            "activity",
            "signins",
            "sessions",
            ...(can("prompts") ? ["history"] : []),
          ].map((k) => (
            <button key={k} onClick={() => history(k, row)}>
              {names[k]}
            </button>
          ))}
          {id !== user.id &&
            (can("roles") || roles.every((k) => k === "USER")) && (
              <>
                <select
                  value={status}
                  aria-label="Change status"
                  onChange={(e) => change("status", id, e.target.value)}
                >
                  {states.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
                {can("roles") &&
                  ["ADMIN", "SUPER_ADMIN"].map((role) => (
                    <button
                      key={role}
                      onClick={() =>
                        change(
                          roles.includes(role) ? "revoke" : "grant",
                          id,
                          role,
                        )
                      }
                    >
                      {roles.includes(role) ? "Remove" : "Grant"} {role}
                    </button>
                  ))}
                {can("purge") && status === "DELETED" && (
                  <button
                    onClick={() => {
                      const email = prompt(
                        "Permanently erase this account and linked data. Type its email to confirm.",
                      );
                      if (email) change("purge", id, email);
                    }}
                  >
                    Permanently delete
                  </button>
                )}
              </>
            )}
        </div>
      );
    if (tab === "roles")
      return (
        <button
          onClick={() =>
            change(
              row.enabled ? "disable" : "enable",
              null,
              row.permission_code,
            )
          }
        >
          {row.enabled ? "Disable" : "Enable"} for ADMIN
        </button>
      );
    if (tab === "errors" && !row.resolved_at)
      return <button onClick={() => change("resolve", id)}>Resolve</button>;
    if (tab === "messages")
      return (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const f = e.target.elements;
            change("message", id, f.status.value, f.notes.value);
          }}
        >
          <select name="status" defaultValue={status}>
            {queue.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <textarea
            name="notes"
            placeholder="Internal notes"
            maxLength={4000}
            defaultValue={row.admin_notes || ""}
          />
          <button>Save</button>
        </form>
      );
  }
  const editable = ["users", "messages", "roles", "errors"].includes(tab);
  const cols = Object.keys(rows?.[0] || {});
  return (
    <>
      <small>ADMINISTRATION · UTC REPORTS</small>
      <h1>{sections[root] || "Administration"}</h1>
      <div className="links">
        {allowed.map((k) => (
          <a key={k} aria-current={k === root} href={"/admin?section=" + k}>
            {sections[k]}
          </a>
        ))}
      </div>
      {selected ? (
        <button onClick={() => history("users")}>
          ← Users · {selected.email} · {names[tab]}
        </button>
      ) : (
        <div className="links">
          {groups[root]?.map((k) => (
            <button key={k} aria-current={k === tab} onClick={() => history(k)}>
              {names[k]}
            </button>
          ))}
        </div>
      )}
      {[
        "users",
        "errors",
        "messages",
        "history",
        "activity",
        "signins",
      ].includes(tab) && (
        <form
          className="filters"
          key={tab}
          onSubmit={(e) => {
            e.preventDefault();
            setPage(0);
            filter({
              ...(selected && { user_id: selected.id }),
              ...Object.fromEntries(
                [...new FormData(e.target)].filter(([, v]) => v),
              ),
            });
          }}
        >
          {tab === "users" ? (
            <>
              <input
                aria-label="Search"
                placeholder="Search users"
                name="search"
              />
              <Select name="role" items={["USER", "ADMIN", "SUPER_ADMIN"]} />
              <Select name="status" items={states} />
            </>
          ) : (
            <input type="date" aria-label="UTC day" name="day" />
          )}
          {tab === "messages" && <Select name="status" items={queue} />}
          {tab === "errors" && (
            <>
              <input name="module" placeholder="Module" aria-label="Module" />
              <Select
                name="severity"
                items={["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"]}
              />
            </>
          )}
          <button className="primary">Filter</button>
        </form>
      )}
      {notice && <p role="alert">{notice}</p>}
      {!rows ? (
        !notice && "Loading…"
      ) : !rows.length ? (
        <p>No matching records.</p>
      ) : tab === "dashboard" ? (
        <div className="stats">
          {Object.entries(rows[0]).map(([key, value]) => (
            <section key={key}>
              {pretty(key)}
              <b>{display(value)}</b>
            </section>
          ))}
        </div>
      ) : (
        <div className="dataTable">
          <table>
            <thead>
              <tr>
                {editable && <th>Actions</th>}
                {cols.map((c) => (
                  <th key={c}>{pretty(c)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={row.id || i}>
                  {editable && <td>{actions(row)}</td>}
                  {cols.map((c) => (
                    <td key={c}>{display(row[c])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {tab !== "dashboard" && (
        <div className="links">
          <button disabled={!page} onClick={() => setPage(page - 1)}>
            Previous
          </button>{" "}
          Page {page + 1}{" "}
          <button
            disabled={rows?.length !== 40}
            onClick={() => setPage(page + 1)}
          >
            Next
          </button>
        </div>
      )}
    </>
  );
}
