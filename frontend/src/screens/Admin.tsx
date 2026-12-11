import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { HBars, ProgressBar } from "../charts";
import { number, quotaTone, when } from "../format";
import { Avatar } from "../switcher";
import type { Admin, Bootstrap } from "../types";
import { Metric, PageState, useLoad } from "./Dashboard";

export function AdminScreen({ boot }: { boot: Bootstrap }) {
  const { data, error } = useLoad<Admin>("/api/admin");
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Platform overview</h1>
          <p className="muted">
            Acme Co - {boot.workspace.name} workspace - {boot.users.length} people
          </p>
        </div>
        <span className="pill neutral">Current month</span>
      </header>
      {!data && <PageState error={error} label="the admin overview" />}
      {data && <AdminBody data={data} />}
    </div>
  );
}

function AdminBody({ data }: { data: Admin }) {
  return (
    <>
      <div className="metrics">
        <Metric label="Total users" value={number(data.totalUsers)} />
        <Metric
          label="Active users (30d)"
          value={number(data.activeUsers30d)}
          sub={data.totalUsers ? `${Math.round((100 * data.activeUsers30d) / data.totalUsers)}% of users` : undefined}
        />
        <Metric label="Queries this month" value={number(data.queriesThisMonth)} />
        <Metric label="Avg queries / user" value={number(data.avgQueriesPerUser, 1)} />
      </div>
      <div className="split">
        <section className="card">
          <header className="card-head">
            <h2>User management &amp; quotas</h2>
          </header>
          <table className="list-table">
            <thead>
              <tr>
                <th scope="col">User</th>
                <th scope="col">Department</th>
                <th scope="col">Role</th>
                <th scope="col">Quota usage</th>
              </tr>
            </thead>
            <tbody>
              {data.users.map((user) => (
                <tr key={user.id}>
                  <td>
                    <span className="person">
                      <Avatar name={user.name} small />
                      <span>
                        <strong>{user.name}</strong>
                        <span className="muted small">{user.title}</span>
                      </span>
                    </span>
                  </td>
                  <td>{user.department}</td>
                  <td>
                    <span className={user.role === "admin" ? "pill admin" : "pill neutral"}>{user.role === "admin" ? "Admin" : "User"}</span>
                  </td>
                  <td>
                    <span className="usage">
                      <ProgressBar percent={user.quota.percent} tone={quotaTone(user.quota.percent)} />
                      <span className="mono small">
                        {number(user.quota.used)}/{number(user.quota.limit)}
                      </span>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <div className="stack">
          <section className="card">
            <header className="card-head">
              <h2>Quota alerts</h2>
            </header>
            {data.alerts.length === 0 && (
              <div className="alert success compact">
                <CheckCircle2 size={14} aria-hidden="true" /> Nobody is above 75% of their quota.
              </div>
            )}
            {data.alerts.map((alert) => (
              <div key={alert.name} className={`alert compact ${alert.percent >= 90 ? "danger" : "warning"}`}>
                <AlertTriangle size={14} aria-hidden="true" /> <strong>{alert.name}</strong> at {alert.percent}%
                {alert.percent >= 90 ? " - near limit" : " - approaching"}
              </div>
            ))}
          </section>
          <section className="card">
            <header className="card-head">
              <h2>Queries by department</h2>
              <span className="muted small">This month</span>
            </header>
            <HBars colorful items={data.byDepartment.map((row) => ({ label: row.department, value: row.queries }))} />
          </section>
        </div>
      </div>
      <section className="card">
        <header className="card-head">
          <h2>Export audit log</h2>
          <span className="muted small">Latest {data.audit.length}</span>
        </header>
        {data.audit.length === 0 && <p className="muted small">No exports yet.</p>}
        {data.audit.length > 0 && (
          <table className="list-table">
            <thead>
              <tr>
                <th scope="col">User</th>
                <th scope="col">Format</th>
                <th scope="col" className="num">Rows</th>
                <th scope="col">Query</th>
                <th scope="col">Cell</th>
                <th scope="col" className="num">When</th>
              </tr>
            </thead>
            <tbody>
              {data.audit.map((entry) => (
                <tr key={entry.id}>
                  <td>
                    <span className="person">
                      <Avatar name={entry.name} small />
                      <strong>{entry.name}</strong>
                    </span>
                  </td>
                  <td>
                    <span className={`file-tag ${entry.format}`}>{entry.format.toUpperCase()}</span>
                  </td>
                  <td className="num">{number(entry.rows)}</td>
                  <td className="mono small">{entry.query_id ?? "-"}</td>
                  <td className="mono small">{entry.cell_id ?? "-"}</td>
                  <td className="num nowrap">{when(entry.at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
