import { useEffect, useRef, useState } from "react";
import { cellText, isNumeric, number } from "./format";
import type { Cell, TablePresentation } from "./types";

const ACCENT_SCALE = ["#eef2ff", "#e0e7ff", "#c7d2fe", "#a5b4fc", "#818cf8", "#4338ca", "#3730a3"];
const DEPARTMENT_COLORS = ["#4338ca", "#14b8a6", "#0ea5e9", "#8b5cf6", "#f59e0b", "#f43f5e", "#64748b"];

export type Segment = { label: string; value: number; color: string };

export function Donut({ segments, center, caption, size = 132 }: {
  segments: Segment[];
  center: string;
  caption: string;
  size?: number;
}) {
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  const total = segments.reduce((sum, segment) => sum + segment.value, 0);
  let offset = 0;
  return (
    <div className="donut" style={{ width: size, height: size }}>
      <svg viewBox="0 0 100 100" role="img" aria-label={`${center} ${caption}`}>
        <circle cx="50" cy="50" r={radius} fill="none" stroke="#e8eeed" strokeWidth="11" />
        {total > 0 &&
          segments.map((segment) => {
            const length = (segment.value / total) * circumference;
            const dash = `${length} ${circumference - length}`;
            const element = (
              <circle
                key={segment.label}
                cx="50"
                cy="50"
                r={radius}
                fill="none"
                stroke={segment.color}
                strokeWidth="11"
                strokeDasharray={dash}
                strokeDashoffset={-offset}
                transform="rotate(-90 50 50)"
              />
            );
            offset += length;
            return element;
          })}
      </svg>
      <div className="donut-label">
        <strong>{center}</strong>
        <span>{caption}</span>
      </div>
    </div>
  );
}

export function MonthBars({ data }: { data: { month: string; queries: number }[] }) {
  const max = Math.max(1, ...data.map((item) => item.queries));
  return (
    <div className="month-bars" role="img" aria-label="Queries per month over the last 12 months">
      {data.map((item) => {
        const label = new Date(`${item.month}-01T00:00:00`).toLocaleString("en-US", { month: "short" });
        return (
          <div className="month-bar" key={item.month} title={`${label}: ${number(item.queries)} queries`}>
            <span className="month-value">{number(item.queries)}</span>
            <div className="month-track">
              <div className="month-fill" style={{ height: `${(item.queries / max) * 100}%` }} />
            </div>
            <span className="month-label">{label}</span>
          </div>
        );
      })}
    </div>
  );
}

export function HBars({ items, ranked = false, colorful = false }: {
  items: { label: string; value: number }[];
  ranked?: boolean;
  colorful?: boolean;
}) {
  const max = Math.max(1, ...items.map((item) => item.value));
  return (
    <ol className={ranked ? "hbars ranked" : "hbars"}>
      {items.map((item, index) => (
        <li key={item.label}>
          {ranked && <span className="rank">{index + 1}</span>}
          <div className="hbar-body">
            <div className="hbar-head">
              <span className="hbar-label" title={item.label}>{item.label}</span>
              <span className="hbar-value">{number(item.value)}</span>
            </div>
            <div className="hbar-track">
              <div
                className="hbar-fill"
                style={{
                  width: `${(item.value / max) * 100}%`,
                  background: colorful ? DEPARTMENT_COLORS[index % DEPARTMENT_COLORS.length] : undefined,
                }}
              />
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const HOURS = Array.from({ length: 13 }, (_, index) => index + 7);

export function Heatmap({ grid }: { grid: number[][] }) {
  const max = Math.max(1, ...grid.flatMap((row) => HOURS.map((hour) => row[hour] ?? 0)));
  const shade = (value: number) => {
    if (value === 0) return ACCENT_SCALE[0];
    return ACCENT_SCALE[Math.min(ACCENT_SCALE.length - 1, 1 + Math.floor((value / max) * (ACCENT_SCALE.length - 2)))];
  };
  return (
    <div className="heatmap">
      <table>
        <caption className="sr-only">Queries by weekday and hour</caption>
        <thead>
          <tr>
            <th scope="col"><span className="sr-only">Day</span></th>
            {HOURS.map((hour) => (
              <th scope="col" key={hour}>{hour}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {DAYS.map((label, dayIndex) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              {HOURS.map((hour) => {
                const value = grid[dayIndex]?.[hour] ?? 0;
                return (
                  <td key={hour} title={`${label} ${hour}:00 - ${value} queries`}>
                    <span style={{ background: shade(value) }} aria-label={`${value} queries`} />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="heat-legend" aria-hidden="true">
        Less
        {ACCENT_SCALE.slice(0, 6).map((color) => (
          <span key={color} style={{ background: color }} />
        ))}
        More
      </div>
    </div>
  );
}

export function ProgressBar({ percent, tone = "ok" }: { percent: number; tone?: string }) {
  return (
    <div className={`progress ${tone}`} role="progressbar" aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100}>
      <div style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
    </div>
  );
}

export function DataGrid({ table }: { table: TablePresentation }) {
  const numeric = table.columns.map((_, index) => table.rows.length > 0 && table.rows.every((row) => row[index] === null || isNumeric(row[index])));
  return (
    <div className="grid-wrap">
      <table className="grid">
        {table.caption && <caption>{table.caption}</caption>}
        <thead>
          <tr>
            {table.columns.map((column, index) => (
              <th key={column} scope="col" className={numeric[index] ? "num" : undefined}>{column}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((value, index) => (
                <td key={index} className={numeric[index] ? "num" : undefined}>
                  {cellText(table.columns[index], value)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {(table.rowsTruncated || table.columnsTruncated) && (
        <p className="grid-note">
          Preview: {number(table.rows.length)} of {number(table.totalRows)} rows
          {table.columnsTruncated ? `, ${table.columns.length} of ${table.totalColumns} columns` : ""}
        </p>
      )}
    </div>
  );
}

export function KpiCards({ table }: { table: TablePresentation }) {
  const row = table.rows[0] ?? [];
  return (
    <div className="kpis">
      {table.columns.map((column, index) => (
        <div className="kpi" key={column}>
          <span>{column}</span>
          <strong>{cellText(column, row[index] ?? null) || "-"}</strong>
        </div>
      ))}
    </div>
  );
}

export function VegaChart({ spec }: { spec: Record<string, unknown> }) {
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    let finalize: (() => void) | null = null;
    let cancelled = false;
    setError(null);
    import("vega-embed")
      .then(({ default: embed }) =>
        embed(element, { ...spec, width: "container", autosize: { type: "fit-x", contains: "padding" } } as never, {
          actions: false,
          renderer: "svg",
        }),
      )
      .then((result) => {
        if (cancelled) return result.finalize();
        finalize = () => result.finalize();
      })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)));
    return () => {
      cancelled = true;
      finalize?.();
    };
  }, [spec]);

  if (error) return <p className="error-text">Could not draw this chart: {error}</p>;
  return <div className="vega" ref={ref} />;
}

export function CellView({ cell }: { cell: Cell }) {
  if (cell.kind === "table") return <DataGrid table={cell.presentation} />;
  if (cell.kind === "chart") return <VegaChart spec={cell.presentation.spec} />;
  return <HtmlFrame html={cell.presentation.html} />;
}

const FRAME_STYLE =
  "<style>body{font:14px/1.55 Inter,system-ui,sans-serif;color:#1f2a2a;margin:0;padding:2px 4px}h1,h2,h3{font-size:15px;margin:.2em 0 .4em}code{background:#f1f5f4;padding:1px 4px;border-radius:4px;font-size:12px}ul{padding-left:20px;margin:.3em 0}p{margin:.3em 0}</style>";

export function HtmlFrame({ html }: { html: string }) {
  const text = html.replace(/<[^>]+>/g, " ");
  const blocks = (html.match(/<(p|li|h\d)\b/g) ?? []).length;
  const height = Math.min(420, 24 + blocks * 26 + Math.ceil(text.length / 95) * 22);
  return <iframe className="html-frame" title="Notebook note" sandbox="" srcDoc={FRAME_STYLE + html} style={{ height }} />;
}
