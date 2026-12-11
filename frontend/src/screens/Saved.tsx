import { useEffect, useState } from "react";
import { BookmarkX, Loader2, MessageSquare, RefreshCw } from "lucide-react";
import { get, post, remove } from "../api";
import { CellView } from "../charts";
import { ago, seconds } from "../format";
import type { SavedResult } from "../types";
import { PageState } from "./Dashboard";

export function SavedScreen({ refreshBoot }: { refreshBoot: () => Promise<void> }) {
  const [items, setItems] = useState<SavedResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    get<SavedResult[]>("/api/saved")
      .then(setItems)
      .catch((reason) => setError(reason instanceof Error ? reason.message : String(reason)));
  }, []);

  const replace = (next: SavedResult) => setItems((current) => current?.map((item) => (item.id === next.id ? next : item)) ?? null);
  const drop = (id: string) => {
    setItems((current) => current?.filter((item) => item.id !== id) ?? null);
    refreshBoot();
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Saved queries</h1>
          <p className="muted">Bookmarked results. Refresh reruns the saved notebook against live data without asking the AI again.</p>
        </div>
      </header>
      {!items && <PageState error={error} label="saved results" />}
      {items && items.length === 0 && (
        <div className="card empty-card">Nothing saved yet. Use Bookmark on a result in Chat to keep it here.</div>
      )}
      <div className="saved-grid">
        {items?.map((item) => (
          <SavedCard key={item.id} item={item} onReplace={replace} onRemove={drop} />
        ))}
      </div>
    </div>
  );
}

function SavedCard({ item, onReplace, onRemove }: {
  item: SavedResult;
  onReplace: (item: SavedResult) => void;
  onRemove: (id: string) => void;
}) {
  const [busy, setBusy] = useState<"refresh" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [took, setTook] = useState<number | null>(null);

  const refresh = async () => {
    setBusy("refresh");
    setError(null);
    try {
      const next = await post<SavedResult>(`/api/saved/${encodeURIComponent(item.id)}/refresh`);
      onReplace(next);
      setTook(next.seconds ?? null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  };

  const drop = async () => {
    setBusy("remove");
    setError(null);
    try {
      await remove(`/api/saved/${encodeURIComponent(item.id)}`);
      onRemove(item.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setBusy(null);
    }
  };

  return (
    <article className="card saved-card">
      <header className="saved-head">
        <div>
          <h2>{item.title}</h2>
          <p className="muted small">
            <span className="pill neutral">{item.kind}</span> Saved {ago(item.created_at)} - refreshed {ago(item.refreshed_at)}
            {took !== null && <span className="took"> - refreshed in {seconds(took)}</span>}
          </p>
        </div>
        <div className="saved-actions">
          <a className="btn small ghost" href={`#chat/${encodeURIComponent(item.notebook_id)}`}>
            <MessageSquare size={14} aria-hidden="true" /> Conversation
          </a>
          <button className="btn small" onClick={refresh} disabled={busy !== null}>
            {busy === "refresh" ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />}
            {busy === "refresh" ? "Refreshing..." : "Refresh"}
          </button>
          <button className="btn small ghost danger-text" onClick={drop} disabled={busy !== null} aria-label={`Remove ${item.title}`}>
            <BookmarkX size={14} aria-hidden="true" /> Remove
          </button>
        </div>
      </header>
      {busy === "refresh" && (
        <p className="muted small" aria-live="polite">
          Rerunning the notebook against live data. This usually takes 20 to 60 seconds.
        </p>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className={busy === "refresh" ? "saved-body dim" : "saved-body"}>
        {item.snapshot ? <CellView cell={item.snapshot} /> : <p className="muted small">No snapshot yet. Refresh to run it.</p>}
      </div>
    </article>
  );
}
