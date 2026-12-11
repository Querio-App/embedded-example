import { useState } from "react";
import { Donut, HBars, Heatmap, MonthBars } from "../charts";
import { compact, number, seconds } from "../format";
import type { Analytics, RangeKey } from "../types";
import { Metric, PageState, useLoad } from "./Dashboard";

const RANGES: { key: RangeKey; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "7d", label: "7d" },
  { key: "30d", label: "30d" },
  { key: "month", label: "This mo." },
  { key: "prev", label: "Prev mo." },
];

export function AnalyticsScreen() {
  const [range, setRange] = useState<RangeKey>("30d");
  const { data, error } = useLoad<Analytics>(`/api/analytics?range=${range}`);
  const current = data?.range === range ? data : null;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Usage analytics</h1>
          <p className="muted">Platform-wide query and user activity</p>
        </div>
        <div className="range-pills" role="group" aria-label="Time range">
          {RANGES.map((item) => (
            <button key={item.key} className={range === item.key ? "range active" : "range"} aria-pressed={range === item.key} onClick={() => setRange(item.key)}>
              {item.label}
            </button>
          ))}
        </div>
      </header>
      {!current && <PageState error={error} label="usage analytics" />}
      {current && <AnalyticsBody data={current} />}
    </div>
  );
}

function AnalyticsBody({ data }: { data: Analytics }) {
  const trendTotal = data.trend.reduce((sum, item) => sum + item.queries, 0);
  const finished = data.outcomes.completed + data.outcomes.failed + data.outcomes.cancelled;
  const outcomes = [
    { label: "Success", value: data.outcomes.completed, color: "#4338ca" },
    { label: "Cancelled", value: data.outcomes.cancelled, color: "#f59e0b" },
    { label: "Failed", value: data.outcomes.failed, color: "#ef4444" },
  ];
  return (
    <>
      <div className="metrics">
        <Metric label="Total queries" value={number(data.allTimeQueries)} sub="All time" />
        <Metric label="Queries in range" value={number(data.totalQueries)} sub={`Avg response ${seconds(data.avgResponseSeconds)}`} />
        <Metric label="Active users" value={number(data.activeUsers)} sub="Asked at least once" />
        <Metric label="Success rate" value={data.successRate === null ? "-" : `${number(data.successRate, 1)}%`} sub={`${number(finished)} finished`} />
      </div>
      <div className="split wide-left">
        <section className="card">
          <header className="card-head">
            <h2>Queries executed - 12 month trend</h2>
            <span className="muted small">Total {number(trendTotal)}</span>
          </header>
          <MonthBars data={data.trend} />
        </section>
        <section className="card">
          <header className="card-head">
            <h2>Query success rate</h2>
          </header>
          <div className="quota-donut">
            <Donut segments={outcomes} center={data.successRate === null ? "-" : `${number(data.successRate, 1)}%`} caption="success" />
            <ul className="legend">
              {outcomes.map((item) => (
                <li key={item.label}>
                  <span className="dot" style={{ background: item.color }} aria-hidden="true" />
                  <strong>{number(item.value)}</strong> {item.label}
                </li>
              ))}
            </ul>
          </div>
        </section>
      </div>
      <div className="split even">
        <section className="card">
          <header className="card-head">
            <h2>Usage heatmap - by day &amp; hour</h2>
          </header>
          <Heatmap grid={data.heatmap} />
        </section>
        <section className="card">
          <header className="card-head">
            <h2>Most frequent questions</h2>
          </header>
          {data.frequent.length === 0 && <p className="muted small">No questions in this range.</p>}
          <HBars ranked items={data.frequent.map((item) => ({ label: item.prompt, value: item.count }))} />
        </section>
      </div>
      <p className="footnote">
        Tokens in range: {compact(data.tokens.input)} input, {compact(data.tokens.output)} output.
        {data.seededRows > 0 && ` Includes ${number(data.seededRows)} seeded demo rows.`}
      </p>
    </>
  );
}
