import { AlertTriangle, Brain, RefreshCw, Trash2 } from "./icons";
import { useCallback, useEffect, useState } from "react";
import { MekoEngine } from "../context/meko/engine";
import { deleteMemory, listMemories } from "../context/store";
import type { MemoryItem, MemoryKind, MemoryScope } from "../context/types";
import { errorMessage } from "../context/util";
import { formatDate } from "./format";
import type { LabPanelProps } from "./panelTypes";

const SCOPES: readonly {
  readonly id: MemoryScope;
  readonly label: string;
  readonly hint: string;
}[] = [
  {
    id: "book",
    label: "Book memory",
    hint: "Findings about a book, shared across sessions and agents (e.g. Researcher evidence packs).",
  },
  {
    id: "session",
    label: "Session memory",
    hint: "Working notes for one reading session, such as the Tutor's answers and follow-ups.",
  },
  {
    id: "user",
    label: "User memory",
    hint: "Durable learnings about the reader, such as Examiner notes on gaps and review tips.",
  },
];

const KIND_LABEL: Record<MemoryKind, string> = {
  evidence: "Evidence",
  answer: "Answer",
  finding: "Finding",
  learning: "Learning",
  note: "Note",
};

function engineLabel(engine: MemoryItem["engine"]): string {
  return engine === "meko" ? "Meko" : "Native";
}

export function MemoryPanel(props: LabPanelProps) {
  const { contextConfig, notify, summaries } = props;
  const [all, setAll] = useState<MemoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [scope, setScope] = useState<MemoryScope>("book");
  const [sourceFilter, setSourceFilter] = useState("");
  const [sessionFilter, setSessionFilter] = useState("");
  const [search, setSearch] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [confirmBulk, setConfirmBulk] = useState(false);

  useEffect(() => {
    let cancelled = false;
    listMemories()
      .then((items) => {
        if (!cancelled) setAll(items);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(errorMessage(cause, "Could not read stored memories."));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tick]);

  const refresh = useCallback((): void => {
    setConfirmBulk(false);
    setLoading(true);
    setError(null);
    setTick((value) => value + 1);
  }, []);

  const deleteOne = useCallback(
    async (item: MemoryItem): Promise<string | null> => {
      if (item.engine === "meko") {
        const remoteReady =
          contextConfig.mekoApiKey.trim() !== "" &&
          contextConfig.mekoDatapackId.trim() !== "" &&
          item.remoteId !== undefined &&
          item.remoteId !== "";
        if (item.remoteId !== undefined && item.remoteId !== "" && !remoteReady) {
          await deleteMemory(item.id);
          notify(
            "Meko key or datapack is missing, so only the local copy was deleted. The remote memory may still exist in Meko.",
            "info",
          );
          return null;
        }
        await new MekoEngine(contextConfig).forget(item);
        return null;
      }
      await deleteMemory(item.id);
      return null;
    },
    [contextConfig, notify],
  );

  const removeItem = useCallback(
    async (item: MemoryItem): Promise<void> => {
      const remoteNote =
        item.engine === "meko" && item.remoteId !== undefined
          ? " It will also be deleted from Meko if your key and datapack are configured."
          : "";
      if (
        !window.confirm(
          `Delete this ${item.scope} memory (${KIND_LABEL[item.kind]})?\n\n“${item.text.slice(0, 180)}”${remoteNote}`,
        )
      ) {
        return;
      }
      setDeletingId(item.id);
      try {
        await deleteOne(item);
        notify("Memory deleted.", "success");
      } catch (cause) {
        notify(errorMessage(cause, "Could not delete that memory."), "error");
      } finally {
        setDeletingId(null);
        refresh();
      }
    },
    [deleteOne, notify, refresh],
  );

  const scopeInfo = SCOPES.find((entry) => entry.id === scope) ?? {
    id: "book" as const,
    label: "Book memory",
    hint: "",
  };
  const normalizedSearch = search.trim().toLowerCase();
  const visible = all.filter((item) => {
    if (item.scope !== scope) return false;
    if (sourceFilter !== "" && item.sourceId !== sourceFilter) return false;
    if (sessionFilter.trim() !== "" && item.sessionId !== sessionFilter.trim()) return false;
    if (normalizedSearch !== "") {
      const haystack = `${item.text} ${item.kind} ${item.agent ?? ""} ${item.sourceId ?? ""} ${
        item.sessionId ?? ""
      }`.toLowerCase();
      if (!haystack.includes(normalizedSearch)) return false;
    }
    return true;
  });

  const countFor = (target: MemoryScope): number =>
    all.filter((item) => item.scope === target).length;

  const removeVisible = useCallback(async (): Promise<void> => {
    if (visible.length === 0) return;
    if (
      !window.confirm(
        `Delete all ${visible.length} ${scope} memories currently shown? This also tries to delete Meko copies when their remote id is known.`,
      )
    ) {
      return;
    }
    setBulkBusy(true);
    let deleted = 0;
    const failures: string[] = [];
    for (const item of visible) {
      try {
        await deleteOne(item);
        deleted += 1;
      } catch (cause) {
        failures.push(errorMessage(cause, "delete failed"));
      }
    }
    setBulkBusy(false);
    setConfirmBulk(false);
    refresh();
    if (failures.length > 0) {
      notify(
        `Deleted ${deleted} memories; ${failures.length} failed. ${failures[0] ?? ""}`,
        "error",
      );
    } else {
      notify(`Deleted ${deleted} ${scope} memories.`, "success");
    }
  }, [deleteOne, notify, refresh, scope, visible]);

  // Include source ids found in memories even if their index was removed.
  const extraSourceIds = [
    ...new Set(
      all
        .map((item) => item.sourceId)
        .filter(
          (id): id is string =>
            id !== undefined && id !== "" && !summaries.some((s) => s.sourceId === id),
        ),
    ),
  ];

  return (
    <div className="lab-panel">
      <section className="lab-card">
        <div className="lab-card-head">
          <div>
            <h2>
              <Brain size={18} /> Shared memory
            </h2>
            <p className="lab-muted">
              Inspect and delete memories stored by the three agents. Native memories live only in
              this browser; Meko memories are mirrored locally for inspection and deletion, while
              recall and writes go through Meko.
            </p>
          </div>
          <button type="button" className="lab-btn" onClick={refresh}>
            <RefreshCw size={15} /> Refresh
          </button>
        </div>

        <div className="lab-tabs lab-tabs-inner" role="tablist" aria-label="Memory scope">
          {SCOPES.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={scope === entry.id}
              className={`lab-subtab ${scope === entry.id ? "is-active" : ""}`}
              onClick={() => {
                setScope(entry.id);
                setConfirmBulk(false);
              }}
            >
              {entry.label}
              <span className="lab-count">{countFor(entry.id)}</span>
            </button>
          ))}
        </div>
        <p className="lab-muted lab-small">{scopeInfo.hint}</p>

        <div className="lab-form-grid lab-form-grid-3">
          <label className="lab-field">
            <span className="lab-field-label">Filter by source</span>
            <select
              value={sourceFilter}
              onChange={(event) => {
                setSourceFilter(event.target.value);
              }}
            >
              <option value="">All sources</option>
              {summaries.map((summary) => (
                <option key={summary.sourceId} value={summary.sourceId}>
                  {summary.title}
                </option>
              ))}
              {extraSourceIds.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          </label>
          <label className="lab-field">
            <span className="lab-field-label">Filter by session id</span>
            <input
              type="text"
              value={sessionFilter}
              placeholder="Exact session id"
              onChange={(event) => {
                setSessionFilter(event.target.value);
              }}
            />
          </label>
          <label className="lab-field">
            <span className="lab-field-label">Search text</span>
            <input
              type="text"
              value={search}
              placeholder="Words in memory…"
              onChange={(event) => {
                setSearch(event.target.value);
              }}
            />
          </label>
        </div>

        <div className="lab-row lab-row-wrap">
          <span className="lab-chip">
            {visible.length} shown · {all.length} total stored
          </span>
          {visible.length > 0 &&
            (confirmBulk ? (
              <>
                <button
                  type="button"
                  className="lab-btn lab-btn-danger"
                  disabled={bulkBusy}
                  onClick={() => void removeVisible()}
                >
                  <Trash2 size={15} />{" "}
                  {bulkBusy ? "Deleting…" : `Confirm delete ${visible.length} memories`}
                </button>
                <button
                  type="button"
                  className="lab-btn"
                  disabled={bulkBusy}
                  onClick={() => {
                    setConfirmBulk(false);
                  }}
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                className="lab-btn lab-btn-danger"
                onClick={() => {
                  setConfirmBulk(true);
                }}
              >
                <Trash2 size={15} /> Delete all shown…
              </button>
            ))}
        </div>
      </section>

      {error !== null && (
        <div className="lab-alert lab-alert-error">
          <AlertTriangle size={15} /> {error}
        </div>
      )}
      {loading && <p className="lab-muted">Loading memories…</p>}
      {!loading && error === null && visible.length === 0 && (
        <div className="lab-empty lab-card">
          <Brain size={22} />
          <p>
            No {scopeInfo.label.toLowerCase()} yet. Run the agents in the Ask tab with shared memory
            enabled — the Researcher stores evidence, the Tutor stores session answers, and the
            Examiner stores user learnings.
          </p>
        </div>
      )}

      <div className="lab-list">
        {visible.map((item) => (
          <article key={item.id} className="lab-card lab-memory-card">
            <div className="lab-row lab-row-wrap lab-memory-head">
              <span className="lab-badge">{KIND_LABEL[item.kind]}</span>
              <span className={`lab-badge lab-badge-engine lab-badge-engine-${item.engine}`}>
                {engineLabel(item.engine)}
              </span>
              {item.agent !== undefined && <span className="lab-badge">{item.agent}</span>}
              {item.sessionId !== undefined && (
                <span className="lab-badge lab-badge-muted">session {item.sessionId}</span>
              )}
              <span className="lab-muted lab-small">{formatDate(item.createdAt)}</span>
            </div>
            <p className="lab-memory-text">{item.text}</p>
            <div className="lab-memory-meta lab-small lab-muted">
              <span>id {item.id}</span>
              {item.remoteId !== undefined && <span>remote {item.remoteId}</span>}
              {item.sourceId !== undefined && <span>source {item.sourceId}</span>}
              {item.refs !== undefined && item.refs.length > 0 && (
                <span>refs: {item.refs.map((ref) => ref.label).join(", ")}</span>
              )}
            </div>
            <div className="lab-row lab-row-wrap">
              <button
                type="button"
                className="lab-btn lab-btn-danger"
                disabled={deletingId === item.id || bulkBusy}
                onClick={() => void removeItem(item)}
              >
                <Trash2 size={14} /> {deletingId === item.id ? "Deleting…" : "Delete memory"}
              </button>
              {item.engine === "meko" && item.remoteId !== undefined && (
                <span className="lab-muted lab-small">
                  Deletes the local mirror and calls Meko <code>memory_delete_by_id</code>.
                </span>
              )}
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
