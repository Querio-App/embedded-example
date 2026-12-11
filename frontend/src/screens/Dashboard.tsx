import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Plus } from "lucide-react";
import { get } from "../api";
import { Donut } from "../charts";
import { greeting, number, quotaTone, seconds, shortName, statusPill, when } from "../format";
import type { Bootstrap, Dashboard } from "../types";

export function Metric({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="card metric">
      <span className="metric-label">{label}</span>
      <strong className="metric-value">{value}</strong>
      {sub && <span className="metric-sub">{sub}</span>}
    </div>
  );
}

export function PageState({ error, label }: { error: string | null; label: string }) {
  if (error) {
    return (
      <div className="alert danger" role="alert">
        <AlertTriangle size={16} aria-hidden="true" /> {error}
      </div>
    );
  }
  return <p className="muted pad">Loading {label}...</p>;
}

export function useLoad<T>(path: string): { data: T | null; error: string | null } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setError(null);
    get<T>(path)
      .then((value) => !cancelled && setData(value))
      .catch((reason) => !cancelled && setError(reason instanceof Error ? reason.message : String(reason)));
    return () => {
      cancelled = true;
    };
  }, [path]);
  return { data, error };
}

export function DashboardScreen({ boot }: { boot: Bootstrap }) {
  const { data, error } = useLoad<Dashboard>("/api/dashboard");
  const month = new Date().toLocaleString("en-US", { month: "long", year: "numeric" });

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>
            {greeting()}, {shortName(boot.user.name)}
          </h1>
          <p className="muted">Here is your activity for {month}.</p>
        </div>
        <a className="btn primary" href="#chat">
          <Plus size={15} aria-hidden="true" /> New query
        </a>
      </header>
      {!data && <PageState error={error} label="your dashboard" />}
      {data && <DashboardBody data={data} />}
    </div>
  );
}

function DashboardBody({ data }: { data: Dashboard }) {
  const tone = quotaTone(data.quota.percent);
  return (
    <>
      <div className="metrics">
        <Metric label="Queries this month" value={number(data.queriesThisMonth)} />
        <Metric label="Remaining quota" value={number(data.quota.remaining)} sub={`of ${number(data.quota.limit)} this month`} />
        <Metric label="Saved queries" value={number(data.savedQueries)} />
        <Metric label="Avg. response" value={seconds(data.avgResponseSeconds)} />
      </div>
      <div className="split">
        <section className="card">
          <header className="card-head">
            <h2>My query history</h2>
            <span className="muted small">Last {data.history.length}</span>
          </header>
          {data.history.length === 0 && <p className="muted small">No questions yet. Ask one from Chat.</p>}
          {data.history.length > 0 && (
            <table className="list-table">
              <thead>
                <tr>
                  <th scope="col">Query</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="num">Rows</th>
                  <th scope="col" className="num">When</th>
                </tr>
              </thead>
              <tbody>
                {data.history.map((row) => {
                  const pill = statusPill(row.status);
                  return (
                    <tr key={row.id}>
                      <td className="query-cell">
                        {row.chat_id ? <a href={`#chat/${encodeURIComponent(row.chat_id)}`}>{row.prompt}</a> : row.prompt}
                      </td>
                      <td>
                        <span className={`pill ${pill.tone}`}>{pill.label}</span>
                      </td>
                      <td className="num">{number(row.rows)}</td>
                      <td className="num nowrap">{when(row.started_at)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
        <div className="stack">
          <section className="card">
            <header className="card-head">
              <h2>Monthly quota</h2>
            </header>
            <div className="quota-donut">
              <Donut
                size={112}
                center={`${data.quota.percent}%`}
                caption="used"
                segments={[
                  { label: "used", value: data.quota.used, color: tone === "ok" ? "#4338ca" : tone === "warning" ? "#f59e0b" : "#ef4444" },
                  { label: "remaining", value: data.quota.remaining, color: "#e8eeed" },
                ]}
              />
              <dl className="quota-facts">
                <div>
                  <dt>{number(data.quota.used)}</dt>
                  <dd>used</dd>
                </div>
                <div>
                  <dt>{number(data.quota.remaining)}</dt>
                  <dd>remaining</dd>
                </div>
                <div>
                  <dt>{number(data.quota.limit)}</dt>
                  <dd>monthly limit</dd>
                </div>
              </dl>
            </div>
            {tone === "ok" ? (
              <div className="alert success compact">
                <CheckCircle2 size={14} aria-hidden="true" /> On track. You are well within your quota this month.
              </div>
            ) : (
              <div className="alert warning compact">
                <AlertTriangle size={14} aria-hidden="true" /> You have used {data.quota.percent}% of this month's quota.
              </div>
            )}
          </section>
          <section className="card">
            <header className="card-head">
              <div>
                <h2>Export center</h2>
                <p className="muted small">Export any result from its result card in Chat.</p>
              </div>
            </header>
            <div className="export-tiles">
              {["csv", "tsv", "json"].map((format) => (
                <div className="export-tile" key={format}>
                  <span className={`file-tag ${format}`}>{format.toUpperCase()}</span>
                  <span>Querio API</span>
                </div>
              ))}
              <div className="export-tile disabled" title="Not in the Querio API yet">
                <span className="file-tag xls">XLS</span>
                <span>Not yet</span>
              </div>
              <div className="export-tile disabled" title="Not in the Querio API yet">
                <span className="file-tag pdf">PDF</span>
                <span>Not yet</span>
              </div>
            </div>
            <p className="muted small">CSV, TSV and JSON come from the full result while the session is live. XLS and PDF are not in the Querio API yet.</p>
          </section>
        </div>
      </div>
    </>
  );
}
