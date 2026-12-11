import { useEffect, useMemo, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertTriangle,
  ArrowUp,
  Bookmark,
  BookmarkCheck,
  Check,
  ChevronDown,
  Copy,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  Loader2,
  Square,
  Star,
} from "lucide-react";
import { ApiError, exportCell, get, post, previewFile, saveBlob, streamUrl } from "../api";
import { DataGrid, HtmlFrame, KpiCards, ProgressBar, VegaChart } from "../charts";
import { ago, day, number, quotaTone, seconds } from "../format";
import type { Bootstrap, Cell, ChatSnapshot, ExportFormat, Quota, SavedResult, Turn } from "../types";

const TERMINAL = new Set(["completed", "failed", "cancelled"]);
const FORMATS: { format: ExportFormat; label: string; icon: typeof FileText }[] = [
  { format: "csv", label: "CSV file", icon: FileSpreadsheet },
  { format: "tsv", label: "TSV file", icon: FileText },
  { format: "json", label: "JSON records", icon: FileJson },
];

type TableCell = Extract<Cell, { kind: "table" }>;
type ChartCell = Extract<Cell, { kind: "chart" }>;
type Pending = { queryId: string; text: string };

function message(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

function rowsLabel(count: number): string {
  return count === 1 ? "1 row" : `${number(count)} rows`;
}

function tableOf(turn: Turn): TableCell | undefined {
  return turn.cells.find((cell): cell is TableCell => cell.kind === "table");
}

function chartOf(turn: Turn): ChartCell | undefined {
  return turn.cells.find((cell): cell is ChartCell => cell.kind === "chart");
}

function onlyHeading(html: string): boolean {
  const withoutHeadings = html.replace(/<h[12][^>]*>[\s\S]*?<\/h[12]>/gi, "");
  return withoutHeadings.replace(/<[^>]+>/g, "").trim() === "";
}

function useTicker(active: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

export function ChatScreen({ boot, chatId, refreshBoot }: {
  boot: Bootstrap;
  chatId: string | null;
  refreshBoot: () => Promise<void>;
}) {
  const [snapshot, setSnapshot] = useState<ChatSnapshot | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [streamKey, setStreamKey] = useState(0);
  const [sending, setSending] = useState(false);
  const firstSeen = useRef(new Map<string, number>());
  const endRef = useRef<HTMLDivElement>(null);
  const finishedCount = useRef(0);

  useEffect(() => {
    setSnapshot(null);
    setNotice(null);
    if (!chatId) {
      setPending(null);
      return;
    }
    let cancelled = false;
    const source = new EventSource(streamUrl(chatId));
    const loadHistory = () =>
      get<ChatSnapshot>(`/api/chats/${encodeURIComponent(chatId)}`)
        .then((value) => !cancelled && setSnapshot(value))
        .catch((reason) => !cancelled && setNotice(message(reason)));
    source.onmessage = (event) => {
      if (cancelled) return;
      setSnapshot(JSON.parse(event.data) as ChatSnapshot);
    };
    source.onerror = () => {
      if (cancelled || source.readyState !== EventSource.CLOSED) return;
      source.close();
      loadHistory();
    };
    return () => {
      cancelled = true;
      source.close();
    };
  }, [chatId, streamKey]);

  const turns = snapshot?.turns ?? [];
  const showPending = pending && !turns.some((turn) => turn.queryId === pending.queryId);
  const running = turns.some((turn) => !TERMINAL.has(turn.status)) || Boolean(showPending) || snapshot?.state === "opening";
  const now = useTicker(running);

  useEffect(() => {
    const done = turns.filter((turn) => TERMINAL.has(turn.status)).length;
    if (done > finishedCount.current && finishedCount.current > 0) refreshBoot();
    finishedCount.current = done;
  }, [turns, refreshBoot]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns.length, showPending]);

  const started = (key: string) => {
    if (!firstSeen.current.has(key)) firstSeen.current.set(key, Date.now());
    return firstSeen.current.get(key)!;
  };

  const ask = async (text: string) => {
    const prompt = text.trim();
    if (!prompt || sending) return;
    setSending(true);
    setNotice(null);
    try {
      if (!chatId) {
        const created = await post<{ chatId: string; queryId: string }>("/api/chats", { text: prompt });
        setPending({ queryId: created.queryId, text: prompt });
        started(created.queryId);
        window.location.hash = `#chat/${encodeURIComponent(created.chatId)}`;
        refreshBoot();
        return;
      }
      const created = await post<{ chatId: string; queryId: string }>(`/api/chats/${encodeURIComponent(chatId)}/messages`, { text: prompt });
      setPending({ queryId: created.queryId, text: prompt });
      started(created.queryId);
      if (!snapshot || snapshot.state === "closed" || snapshot.state === "failed") setStreamKey((key) => key + 1);
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 429) setNotice(`Quota reached: ${reason.message}`);
      else if (reason instanceof ApiError && reason.status === 409) setNotice(reason.message);
      else setNotice(`Could not send the question: ${message(reason)}`);
    } finally {
      setSending(false);
    }
  };

  const cancel = async () => {
    if (!chatId) return;
    try {
      await post(`/api/chats/${encodeURIComponent(chatId)}/cancel`);
    } catch (reason) {
      setNotice(`Could not cancel: ${message(reason)}`);
    }
  };

  const lastResult = useMemo(() => {
    for (const turn of [...turns].reverse()) {
      const table = tableOf(turn);
      if (turn.status === "completed" && table) return { turn, table };
    }
    return null;
  }, [turns]);

  const exportable = snapshot?.exportable ?? [];

  const runExport = async (turn: Turn, table: TableCell, format: ExportFormat) => {
    setNotice(null);
    const live = exportable.includes(table.cellId) && turn.queryId;
    if (!live) {
      saveBlob(previewFile(table.presentation, format), `preview-${table.cellId}.${format}`);
      return;
    }
    try {
      await exportCell(turn.queryId!, table.cellId, format);
    } catch (reason) {
      saveBlob(previewFile(table.presentation, format), `preview-${table.cellId}.${format}`);
      setNotice(`Full export unavailable (${message(reason)}). Downloaded the preview rows instead.`);
    }
  };

  const empty = !chatId && !showPending;

  return (
    <div className="chat-layout">
      <section className="conversation" aria-label="Conversation">
        <div className="turns">
          {empty && (
            <div className="welcome">
              <span className="logo big" aria-hidden="true">A</span>
              <h1>Ask a question about your data</h1>
              <p className="muted">
                Answers run live against the {boot.workspace.name} workspace ({boot.datasources.join(", ") || "no datasource"}) with {boot.model}.
              </p>
            </div>
          )}
          {chatId && !snapshot && !showPending && <p className="muted pad">Loading conversation...</p>}
          {snapshot?.state === "failed" && (
            <div className="alert danger" role="alert">
              <AlertTriangle size={16} aria-hidden="true" /> The session failed to start: {snapshot.error ?? "unknown error"}
            </div>
          )}
          {turns.map((turn, index) => (
            <TurnView
              key={turn.queryId ?? `${index}`}
              turn={turn}
              opening={snapshot?.state === "opening"}
              elapsed={(now - started(turn.queryId ?? `${chatId}-${index}`)) / 1000}
              saved={boot.saved}
              exportable={exportable}
              onCancel={cancel}
              onExport={runExport}
              onSaved={refreshBoot}
            />
          ))}
          {showPending && pending && (
            <div className="turn">
              <div className="bubble-row">
                <p className="bubble">{pending.text}</p>
              </div>
              <Progress
                steps={[]}
                opening={!snapshot || snapshot.state === "opening"}
                elapsed={(now - started(pending.queryId)) / 1000}
                messages={[]}
                onCancel={cancel}
              />
            </div>
          )}
          <div ref={endRef} />
        </div>
        <Composer
          questions={boot.questions}
          wrapChips={empty}
          disabled={sending || running}
          busyLabel={running ? "Wait for the current answer to finish" : undefined}
          notice={notice}
          onAsk={ask}
        />
      </section>
      <RightRail
        quota={boot.quota}
        saved={boot.saved}
        last={lastResult}
        live={lastResult ? exportable.includes(lastResult.table.cellId) : false}
        onExport={runExport}
      />
    </div>
  );
}

function TurnView({ turn, opening, elapsed, saved, exportable, onCancel, onExport, onSaved }: {
  turn: Turn;
  opening: boolean;
  elapsed: number;
  saved: SavedResult[];
  exportable: string[];
  onCancel: () => void;
  onExport: (turn: Turn, table: TableCell, format: ExportFormat) => void;
  onSaved: () => Promise<void>;
}) {
  const done = TERMINAL.has(turn.status);
  const table = tableOf(turn);
  const chart = chartOf(turn);
  const notes = turn.cells.filter(
    (cell): cell is Extract<Cell, { kind: "html" }> => cell.kind === "html" && !onlyHeading(cell.presentation.html),
  );
  const answer = turn.answer ?? turn.messages[turn.messages.length - 1] ?? null;

  return (
    <article className="turn">
      {turn.prompt && (
        <div className="bubble-row">
          <p className="bubble">{turn.prompt}</p>
        </div>
      )}
      {!done && (
        <Progress steps={turn.steps} opening={opening} elapsed={elapsed} messages={turn.messages} onCancel={onCancel} />
      )}
      {done && (
        <div className="answer-row">
          <span className="logo small" aria-hidden="true">M</span>
          <div className="answer-body">
            {turn.status === "failed" && (
              <div className="alert danger" role="alert">
                <AlertTriangle size={16} aria-hidden="true" /> This question failed: {turn.error ?? "unknown error"}
              </div>
            )}
            {turn.status === "cancelled" && <div className="alert warning">Cancelled before an answer was ready.</div>}
            {answer && (
              <div className="markdown">
                <Markdown remarkPlugins={[remarkGfm]}>{answer}</Markdown>
              </div>
            )}
            <SqlPanel turn={turn} table={table} />
            <MetaLine turn={turn} table={table} />
            {(table || chart) && (
              <ResultCard
                turn={turn}
                table={table}
                chart={chart}
                live={table ? exportable.includes(table.cellId) : false}
                saved={saved}
                onExport={onExport}
                onSaved={onSaved}
              />
            )}
            {notes.length > 0 && (
              <details className="notes">
                <summary>Notebook notes ({notes.length})</summary>
                {notes.map((cell) => (
                  <HtmlFrame key={cell.cellId} html={cell.presentation.html} />
                ))}
              </details>
            )}
          </div>
        </div>
      )}
    </article>
  );
}

function Progress({ steps, opening, elapsed, messages, onCancel }: {
  steps: string[];
  opening: boolean;
  elapsed: number;
  messages: string[];
  onCancel: () => void;
}) {
  const list = opening ? ["Starting a secure session"] : ["Question received", ...steps];
  return (
    <div className="answer-row">
      <span className="logo small" aria-hidden="true">M</span>
      <div className="answer-body">
        <div className="progress-card" aria-live="polite">
          <div className="progress-head">
            <strong>{opening ? "Starting a secure session" : "Working on it"}</strong>
            <span className="muted mono">{seconds(Math.max(0, elapsed))}</span>
            <button className="btn small ghost" onClick={onCancel} disabled={opening}>
              <Square size={12} aria-hidden="true" /> Cancel
            </button>
          </div>
          <ol className="steps">
            {list.map((step, index) => {
              const current = index === list.length - 1;
              return (
                <li key={`${step}-${index}`} className={current ? "current" : "done"}>
                  {current ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
                  {step}
                </li>
              );
            })}
          </ol>
          {messages.length > 0 && (
            <div className="markdown streaming">
              <Markdown remarkPlugins={[remarkGfm]}>{messages.join("\n\n")}</Markdown>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function SqlPanel({ turn, table }: { turn: Turn; table?: TableCell }) {
  const [copied, setCopied] = useState(false);
  const sql = table?.sql[0] ?? turn.cells.find((cell) => cell.sql.length)?.sql[0];
  const code = table?.code ?? turn.cells.find((cell) => cell.code)?.code;

  if (!sql && !code) return null;
  if (!sql) {
    return (
      <details className="code-panel">
        <summary>Code</summary>
        <pre>
          <code>{code}</code>
        </pre>
      </details>
    );
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(sql);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="sql-panel">
      <div className="sql-head">
        <span>Generated SQL</span>
        <span className="sql-tools">
          <span>SQL Server</span>
          <button className="link-btn" onClick={copy} aria-label="Copy SQL">
            <Copy size={12} aria-hidden="true" /> {copied ? "Copied" : "Copy"}
          </button>
        </span>
      </div>
      <pre>
        <code>{sql}</code>
      </pre>
    </div>
  );
}

function MetaLine({ turn, table }: { turn: Turn; table?: TableCell }) {
  const parts = [
    table ? rowsLabel(table.presentation.totalRows) : null,
    turn.seconds !== null ? seconds(turn.seconds) : null,
    turn.model,
    turn.tokens.input + turn.tokens.output > 0 ? `${number(turn.tokens.input + turn.tokens.output)} tokens` : null,
  ].filter(Boolean);
  if (!parts.length) return null;
  return (
    <p className="meta-line">
      {turn.status === "completed" && <Check size={13} aria-hidden="true" className="ok-icon" />}
      {parts.map((part) => (
        <span key={part}>{part}</span>
      ))}
    </p>
  );
}

type Tab = "grid" | "chart" | "kpi";

function ResultCard({ turn, table, chart, live, saved, onExport, onSaved }: {
  turn: Turn;
  table?: TableCell;
  chart?: ChartCell;
  live: boolean;
  saved: SavedResult[];
  onExport: (turn: Turn, table: TableCell, format: ExportFormat) => void;
  onSaved: () => Promise<void>;
}) {
  const [tab, setTab] = useState<Tab>(table ? "grid" : "chart");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const target = chart ?? table;
  const isSaved = Boolean(target && saved.some((entry) => entry.cell_id === target.cellId));
  const kpiEnabled = table?.presentation.rows.length === 1;

  const bookmark = async () => {
    if (!target || !turn.queryId || isSaved) return;
    setSaving(true);
    setSaveError(null);
    try {
      await post("/api/saved", { queryId: turn.queryId, cellId: target.cellId, title: (turn.prompt ?? "Saved result").slice(0, 200) });
      await onSaved();
    } catch (reason) {
      setSaveError(message(reason));
    } finally {
      setSaving(false);
    }
  };

  const tabs: { key: Tab; label: string; enabled: boolean; hint?: string }[] = [
    { key: "grid", label: "Data grid", enabled: Boolean(table) },
    { key: "chart", label: "Chart", enabled: Boolean(chart), hint: "No chart for this answer" },
    { key: "kpi", label: "KPI cards", enabled: kpiEnabled, hint: "KPI cards need a single-row result" },
  ];

  return (
    <section className="card result-card" aria-label="Result">
      <header className="result-head">
        <span className="result-title">
          <Check size={14} aria-hidden="true" className="ok-icon" /> Result
          {table ? ` - ${rowsLabel(table.presentation.totalRows)}` : ""}
        </span>
        <span className="result-actions">
          <button className="btn small ghost" onClick={bookmark} disabled={saving || isSaved || !turn.queryId} aria-label={isSaved ? "Saved" : "Bookmark this result"}>
            {isSaved ? <BookmarkCheck size={14} aria-hidden="true" /> : <Star size={14} aria-hidden="true" />}
            {isSaved ? "Saved" : saving ? "Saving..." : "Bookmark"}
          </button>
          {table && <ExportMenu live={live} onPick={(format) => onExport(turn, table, format)} />}
        </span>
      </header>
      {saveError && <p className="error-text">Could not save: {saveError}</p>}
      <div className="tabs" role="tablist">
        {tabs.map((item) => (
          <button
            key={item.key}
            role="tab"
            aria-selected={tab === item.key}
            className={tab === item.key ? "tab active" : "tab"}
            disabled={!item.enabled}
            title={item.enabled ? undefined : item.hint}
            onClick={() => setTab(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="tab-panel" role="tabpanel">
        {tab === "grid" && table && <DataGrid table={table.presentation} />}
        {tab === "chart" && chart && <VegaChart spec={chart.presentation.spec} />}
        {tab === "kpi" && table && kpiEnabled && <KpiCards table={table.presentation} />}
      </div>
    </section>
  );
}

function ExportMenu({ live, onPick }: { live: boolean; onPick: (format: ExportFormat) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  const pick = (format: ExportFormat) => {
    setOpen(false);
    onPick(format);
  };

  return (
    <div className="menu-wrap" ref={ref}>
      <button className="btn small ghost" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Download size={14} aria-hidden="true" /> Export <ChevronDown size={12} aria-hidden="true" />
      </button>
      {open && (
        <ul className="menu right" role="menu">
          {live ? (
            FORMATS.map((item) => (
              <li key={item.format} role="none">
                <button role="menuitem" className="menu-item" onClick={() => pick(item.format)}>
                  {item.format.toUpperCase()} <span className="muted small">full result</span>
                </button>
              </li>
            ))
          ) : (
            <>
              <li role="none">
                <button role="menuitem" className="menu-item" onClick={() => pick("csv")}>
                  Download preview CSV
                </button>
              </li>
              <li className="menu-note">Full exports need the live session. Ask again to reopen it.</li>
            </>
          )}
          <li role="none">
            <button role="menuitem" className="menu-item" disabled title="Not in the Querio API yet">
              XLS <span className="muted small">not in the API yet</span>
            </button>
          </li>
          <li role="none">
            <button role="menuitem" className="menu-item" disabled title="Not in the Querio API yet">
              PDF <span className="muted small">not in the API yet</span>
            </button>
          </li>
        </ul>
      )}
    </div>
  );
}

function Composer({ questions, wrapChips, disabled, busyLabel, notice, onAsk }: {
  questions: string[];
  wrapChips: boolean;
  disabled: boolean;
  busyLabel?: string;
  notice: string | null;
  onAsk: (text: string) => void;
}) {
  const [text, setText] = useState("");
  const submit = () => {
    if (disabled || !text.trim()) return;
    onAsk(text);
    setText("");
  };
  return (
    <div className="composer-wrap">
      {notice && (
        <div className="alert warning" role="alert">
          <AlertTriangle size={15} aria-hidden="true" /> {notice}
        </div>
      )}
      <form
        className="composer"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label className="sr-only" htmlFor="ask">Ask a question</label>
        <textarea
          id="ask"
          rows={1}
          value={text}
          placeholder="Ask a question about your data..."
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              submit();
            }
          }}
        />
        <button className="send" type="submit" disabled={disabled || !text.trim()} aria-label="Send question" title={busyLabel}>
          <ArrowUp size={17} />
        </button>
      </form>
      <div className={wrapChips ? "chips wrap" : "chips"} aria-label="Suggested questions">
        {questions.map((suggestion) => (
          <button key={suggestion} className="chip" disabled={disabled} onClick={() => onAsk(suggestion)}>
            {suggestion}
          </button>
        ))}
      </div>
    </div>
  );
}

function RightRail({ quota, saved, last, live, onExport }: {
  quota: Quota;
  saved: SavedResult[];
  last: { turn: Turn; table: TableCell } | null;
  live: boolean;
  onExport: (turn: Turn, table: TableCell, format: ExportFormat) => void;
}) {
  const tone = quotaTone(quota.percent);
  return (
    <aside className="rail" aria-label="Quota, saved results and export">
      <section className="card rail-card">
        <header className="rail-head">
          <h2>Monthly quota</h2>
          <span className={`pill ${tone === "ok" ? "success" : tone === "warning" ? "warning" : "danger"}`}>{quota.percent}%</span>
        </header>
        <p className="quota-big">
          <strong>{number(quota.used)}</strong> <span className="muted">/ {number(quota.limit)} queries</span>
        </p>
        <ProgressBar percent={quota.percent} tone={tone} />
        <p className="rail-foot">
          <span>{number(quota.remaining)} remaining</span>
          <span>Resets {day(quota.resetsAt)}</span>
        </p>
        {quota.percent >= 75 && (
          <div className="alert warning compact">
            <AlertTriangle size={14} aria-hidden="true" /> Approaching your monthly limit.
          </div>
        )}
      </section>
      <section className="card rail-card">
        <header className="rail-head">
          <h2>Saved &amp; favorites</h2>
          <Star size={15} className="star" aria-hidden="true" />
        </header>
        {saved.length === 0 && <p className="muted small">Bookmark a result to keep it here.</p>}
        <ul className="saved-list">
          {saved.slice(0, 5).map((entry) => (
            <li key={entry.id}>
              <a href="#saved">
                <Bookmark size={14} aria-hidden="true" />
                <span>
                  <strong>{entry.title}</strong>
                  <span className="muted small">Updated {ago(entry.refreshed_at ?? entry.created_at)}</span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      </section>
      <section className="card rail-card">
        <header className="rail-head">
          <h2>Export last result</h2>
        </header>
        {!last && <p className="muted small">Run a question to export its table.</p>}
        {last && !live && <p className="muted small">Preview rows only. The live session has ended.</p>}
        <div className="export-list">
          {FORMATS.map((item) => {
            const Icon = item.icon;
            return (
              <button key={item.format} className="export-btn" disabled={!last} onClick={() => last && onExport(last.turn, last.table, item.format)}>
                <span className={`file-tag ${item.format}`}>{item.format.toUpperCase()}</span>
                <span>{item.label}</span>
                <Icon size={14} aria-hidden="true" className="muted" />
              </button>
            );
          })}
          <button className="export-btn" disabled title="Not in the Querio API yet">
            <span className="file-tag xls">XLS</span>
            <span>Excel workbook</span>
          </button>
          <button className="export-btn" disabled title="Not in the Querio API yet">
            <span className="file-tag pdf">PDF</span>
            <span>Report with charts</span>
          </button>
        </div>
      </section>
    </aside>
  );
}
