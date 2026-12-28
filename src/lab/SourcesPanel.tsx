import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CloudUpload,
  FileText,
  Info,
  Library,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
  XCircle,
} from "./icons";
import { useCallback, useEffect, useRef, useState } from "react";
import { writeDesktopFile } from "../context/desktopStore";
import { errorMessage, formatChars, newId } from "../context/util";
import { loadActiveSourceIds, saveActiveSourceIds, type IndexProgress } from "../context/indexes";
import { getIndex } from "../context/indexes";
import { indexToReadableDoc } from "../context/readable";
import { deleteCluster, listDocs, putCluster } from "../context/store";
import {
  addContextDoc,
  addContextDocFile,
  fetchLinkContextDoc,
  indexLibraryBook,
  isPreparedForMeko,
  prepareSourceForMeko,
  removeContextDoc,
  removeSourceIndex,
} from "../context/service";
import type { Cluster, ContextDoc, IndexSummary } from "../context/types";
import type { LibraryEntry } from "../lib/library";
import { getAllLibraryEntries, getLibraryEntry } from "../lib/db";
import { openEntry } from "../lib/libraryOps";
import { downloadText, formatBytes, formatDate, isAbortError } from "./format";
import type { LabPanelProps } from "./panelTypes";

interface JobProgress {
  readonly message: string;
  readonly fraction?: number;
}

export function SourcesPanel(props: LabPanelProps) {
  const {
    contextConfig,
    summaries,
    clusters,
    refreshSources,
    refreshClusters,
    setContextConfig,
    notify,
    onReadDoc,
    onReadBook,
    desktop,
  } = props;
  const [library, setLibrary] = useState<LibraryEntry[]>([]);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [libraryLoading, setLibraryLoading] = useState(true);
  const [libraryTick, setLibraryTick] = useState(0);
  const [activeIds, setActiveIds] = useState<string[] | null>(() => loadActiveSourceIds());
  const [indexing, setIndexing] = useState<Record<string, JobProgress>>({});
  const [preparing, setPreparing] = useState<Record<string, string>>({});
  const [openingSourceId, setOpeningSourceId] = useState<string | null>(null);
  const [docBusy, setDocBusy] = useState(false);
  const [docProgress, setDocProgress] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [createMarkdownOpen, setCreateMarkdownOpen] = useState(false);
  const [newMarkdownName, setNewMarkdownName] = useState("");
  const [newMarkdownText, setNewMarkdownText] = useState("");
  const [docs, setDocs] = useState<readonly ContextDoc[]>([]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [newClusterName, setNewClusterName] = useState("");
  const [newClusterDescription, setNewClusterDescription] = useState("");
  const [editingClusterId, setEditingClusterId] = useState<string | null>(null);
  const [editClusterName, setEditClusterName] = useState("");
  const [editClusterDescription, setEditClusterDescription] = useState("");
  const indexControllers = useRef(new Map<string, AbortController>());
  const docController = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);

  const refreshLibrary = useCallback((): void => {
    setLibraryLoading(true);
    setLibraryError(null);
    setLibraryTick((tick) => tick + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    getAllLibraryEntries()
      .then((entries) => {
        if (!cancelled) setLibrary(entries);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setLibraryError(errorMessage(cause, "Could not read your library."));
      })
      .finally(() => {
        if (!cancelled) setLibraryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [libraryTick]);

  useEffect(() => {
    let cancelled = false;
    listDocs()
      .then((list) => {
        if (!cancelled) setDocs(list);
      })
      .catch(() => {
        // docs are optional for rendering; ignore read errors here
      });
    return () => {
      cancelled = true;
    };
  }, [summaries]);

  useEffect(
    () => () => {
      for (const controller of indexControllers.current.values()) controller.abort();
      docController.current?.abort();
    },
    [],
  );

  const workInFlight =
    Object.keys(indexing).length > 0 || Object.keys(preparing).length > 0 || docBusy;
  useEffect(() => {
    if (!workInFlight) return;
    const warn = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      // eslint-disable-next-line @typescript-eslint/no-deprecated -- Required for legacy browsers.
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
    };
  }, [workInFlight]);

  const summaryById = new Map(summaries.map((summary) => [summary.sourceId, summary]));
  const isActive = (sourceId: string): boolean =>
    activeIds === null || activeIds.includes(sourceId);

  const toggleActive = (sourceId: string, active: boolean): void => {
    const allIds = summaries.map((summary) => summary.sourceId);
    const base = activeIds ?? allIds;
    const next = active ? [...new Set([...base, sourceId])] : base.filter((id) => id !== sourceId);
    const allOn = allIds.length > 0 && allIds.every((id) => next.includes(id));
    const value = allOn ? null : next;
    setActiveIds(value);
    saveActiveSourceIds(value);
  };

  const ensureActive = useCallback((sourceId: string): void => {
    setActiveIds((previous) => {
      if (previous === null || previous.includes(sourceId)) return previous;
      const next = [...previous, sourceId];
      saveActiveSourceIds(next);
      return next;
    });
  }, []);

  const enableAll = (): void => {
    setActiveIds(null);
    saveActiveSourceIds(null);
  };

  const startIndex = useCallback(
    async (entry: LibraryEntry): Promise<void> => {
      const controller = new AbortController();
      indexControllers.current.set(entry.id, controller);
      setIndexing((previous) => ({
        ...previous,
        [entry.id]: { message: "Starting extraction…" },
      }));
      try {
        const index = await indexLibraryBook(entry.id, {
          onProgress: (progress: IndexProgress) => { setIndexing((previous) => ({
              ...previous,
              [entry.id]: {
                message: progress.message,
                ...(progress.fraction !== undefined ? { fraction: progress.fraction } : {}),
              },
            })); },
          signal: controller.signal,
        });
        ensureActive(index.sourceId);
        await refreshSources();
        notify(
          `Indexed “${index.title}” — ${index.chapters.length} chapters, ${index.chunks.length.toLocaleString()} passages.`,
          "success",
        );
      } catch (cause) {
        if (isAbortError(cause)) notify(`Indexing “${entry.name}” cancelled.`, "info");
        else notify(errorMessage(cause, "Could not index that book."), "error");
      } finally {
        indexControllers.current.delete(entry.id);
        setIndexing((previous) => {
          const next = { ...previous };
          Reflect.deleteProperty(next, entry.id);
          return next;
        });
      }
    },
    [ensureActive, notify, refreshSources],
  );

  const addFiles = useCallback(
    async (files: readonly File[]): Promise<void> => {
      if (files.length === 0 || docBusy) return;
      const controller = new AbortController();
      docController.current = controller;
      setDocBusy(true);
      let added = 0;
      for (const [index, file] of files.entries()) {
        if (controller.signal.aborted) break;
        setDocProgress(`Reading ${file.name} (${index + 1}/${files.length})…`);
        try {
          const result = await addContextDocFile(file, {
            onProgress: (progress) => { setDocProgress(
                `${file.name}: ${progress.message}${
                  progress.fraction !== undefined
                    ? ` (${Math.round(progress.fraction * 100)}%)`
                    : ""
                }`,
              ); },
            signal: controller.signal,
          });
          ensureActive(result.index.sourceId);
          added += 1;
          await refreshSources();
          notify(
            `Added “${file.name}” as a context source — ${result.index.chapters.length} chapters, ${result.index.chunks.length.toLocaleString()} passages.`,
            "success",
          );
        } catch (cause) {
          if (isAbortError(cause)) {
            notify("Adding context documents cancelled.", "info");
            break;
          }
          notify(`${file.name}: ${errorMessage(cause, "Could not index that file.")}`, "error");
        }
      }
      setDocBusy(false);
      setDocProgress("");
      docController.current = null;
      if (added > 0) await refreshSources();
    },
    [docBusy, ensureActive, notify, refreshSources],
  );

  const addLink = useCallback(async (): Promise<void> => {
    const raw = linkUrl.trim();
    if (raw === "" || docBusy) return;
    const controller = new AbortController();
    docController.current = controller;
    setDocBusy(true);
    setDocProgress("Fetching link…");
    try {
      const result = await fetchLinkContextDoc(raw, {
        onProgress: (progress) => { setDocProgress(
            `${progress.message}${
              progress.fraction !== undefined
                ? ` (${Math.round(progress.fraction * 100)}%)`
                : ""
            }`,
          ); },
        signal: controller.signal,
      });
      ensureActive(result.index.sourceId);
      setLinkUrl("");
      await refreshSources();
      notify(
        `Added “${result.index.title}” from link — ${result.index.chapters.length} chapters, ${result.index.chunks.length.toLocaleString()} passages.`,
        "success",
      );
    } catch (cause) {
      if (isAbortError(cause)) notify("Adding link cancelled.", "info");
      else notify(errorMessage(cause, "Could not index that link."), "error");
    } finally {
      setDocBusy(false);
      setDocProgress("");
      docController.current = null;
    }
  }, [docBusy, ensureActive, linkUrl, notify, refreshSources]);

  const createMarkdown = useCallback(async (): Promise<void> => {
    const rawName = newMarkdownName.trim();
    const name =
      rawName === ""
        ? "xolio-notes.md"
        : /\.(?:md|markdown|mdown|txt|text)$/i.test(rawName)
          ? rawName
          : `${rawName}.md`;
    if (newMarkdownText.trim() === "") {
      notify("Add some Markdown content before saving.", "error");
      return;
    }
    setDocBusy(true);
    try {
      const { index } = await addContextDoc(name, newMarkdownText);
      ensureActive(index.sourceId);
      let savedName: string | null = null;
      if (desktop.connected) savedName = await writeDesktopFile(name, newMarkdownText);
      if (savedName === null) downloadText(name, newMarkdownText, "text/markdown;charset=utf-8");
      await refreshSources();
      setDocs(await listDocs());
      setNewMarkdownName("");
      setNewMarkdownText("");
      setCreateMarkdownOpen(false);
      notify(
        savedName !== null
          ? `Created and indexed “${name}” as “${savedName}” in your Desktop folder.`
          : `Created and indexed “${name}” and downloaded it.`,
        "success",
      );
    } catch (cause) {
      notify(errorMessage(cause, "Could not create that Markdown source."), "error");
    } finally {
      setDocBusy(false);
    }
  }, [
    desktop.connected,
    ensureActive,
    newMarkdownName,
    newMarkdownText,
    notify,
    refreshSources,
  ]);

  const createCluster = useCallback(async (): Promise<void> => {
    const name = newClusterName.trim();
    if (name === "") {
      notify("Give the cluster a name first.", "error");
      return;
    }
    try {
      const now = Date.now();
      await putCluster({
        id: newId("cluster"),
        name,
        description: newClusterDescription.trim(),
        sourceIds: [],
        createdAt: now,
        updatedAt: now,
      });
      setNewClusterName("");
      setNewClusterDescription("");
      await refreshClusters();
      notify(`Created cluster “${name}”.`, "success");
    } catch (cause) {
      notify(errorMessage(cause, "Could not create that cluster."), "error");
    }
  }, [newClusterDescription, newClusterName, notify, refreshClusters]);

  const startEditCluster = useCallback((cluster: Cluster): void => {
    setEditingClusterId(cluster.id);
    setEditClusterName(cluster.name);
    setEditClusterDescription(cluster.description);
  }, []);

  const saveClusterEdit = useCallback(
    async (cluster: Cluster): Promise<void> => {
      const name = editClusterName.trim();
      if (name === "") {
        notify("Cluster name cannot be empty.", "error");
        return;
      }
      try {
        await putCluster({
          ...cluster,
          name,
          description: editClusterDescription.trim(),
          updatedAt: Date.now(),
        });
        setEditingClusterId(null);
        await refreshClusters();
        notify(`Updated cluster “${name}”.`, "success");
      } catch (cause) {
        notify(errorMessage(cause, "Could not update that cluster."), "error");
      }
    },
    [editClusterDescription, editClusterName, notify, refreshClusters],
  );

  const removeCluster = useCallback(
    async (cluster: Cluster): Promise<void> => {
      if (!window.confirm(`Delete cluster “${cluster.name}”? Its files stay in Sources.`)) return;
      try {
        await deleteCluster(cluster.id);
        await refreshClusters();
        notify(`Deleted cluster “${cluster.name}”.`, "success");
      } catch (cause) {
        notify(errorMessage(cause, "Could not delete that cluster."), "error");
      }
    },
    [notify, refreshClusters],
  );

  const toggleClusterSource = useCallback(
    async (cluster: Cluster, sourceId: string): Promise<void> => {
      const sourceIds = cluster.sourceIds.includes(sourceId)
        ? cluster.sourceIds.filter((id) => id !== sourceId)
        : [...cluster.sourceIds, sourceId];
      try {
        await putCluster({ ...cluster, sourceIds, updatedAt: Date.now() });
        await refreshClusters();
      } catch (cause) {
        notify(errorMessage(cause, "Could not update cluster membership."), "error");
      }
    },
    [notify, refreshClusters],
  );

  const openSummary = useCallback(
    async (summary: IndexSummary): Promise<void> => {
      if (openingSourceId === summary.sourceId) return;
      setOpeningSourceId(summary.sourceId);
      try {
        if (summary.sourceKind === "doc") {
          const doc =
            docs.find((item) => item.id === summary.sourceId) ??
            (await listDocs()).find((item) => item.id === summary.sourceId);
          if (doc !== undefined) {
            onReadDoc(doc);
            return;
          }
        } else {
          let bookError: unknown = null;
          const entry =
            library.find((item) => item.id === summary.sourceId) ??
            (await getLibraryEntry(summary.sourceId));
          if (entry !== undefined) {
            try {
              const book = await openEntry(entry);
              onReadBook(book);
              return;
            } catch (cause) {
              bookError = cause;
            }
          }
          const index = await getIndex(summary.sourceId);
          if (index === undefined) {
            throw new Error(
              errorMessage(
                bookError,
                "This book is no longer in your library and its stored index is missing. Re-index it or add it again.",
              ),
            );
          }
          onReadDoc(indexToReadableDoc(index));
          return;
        }
        const index = await getIndex(summary.sourceId);
        if (index === undefined) {
          throw new Error(
            "The original file is no longer available and its stored index is missing. Add the source again.",
          );
        }
        onReadDoc(indexToReadableDoc(index));
      } catch (cause) {
        notify(errorMessage(cause, "Could not open that source."), "error");
      } finally {
        setOpeningSourceId(null);
      }
    },
    [docs, library, notify, onReadBook, onReadDoc, openingSourceId],
  );

  const removeSummary = useCallback(
    async (summary: IndexSummary): Promise<void> => {
      const label = summary.sourceKind === "doc" ? "context document" : "book index";
      const question =
        summary.sourceKind === "doc"
          ? `Delete “${summary.title}” and its index? The uploaded document text is removed from this browser.`
          : `Remove the index for “${summary.title}”? The book stays in your library; you can re-index it later.`;
      if (!window.confirm(question)) return;
      try {
        if (summary.sourceKind === "doc") await removeContextDoc(summary.sourceId);
        else await removeSourceIndex(summary.sourceId);
        setActiveIds((previous) => {
          if (!previous?.includes(summary.sourceId)) return previous;
          const next = previous.filter((id) => id !== summary.sourceId);
          saveActiveSourceIds(next);
          return next;
        });
        await refreshSources();
        await refreshClusters();
        notify(`Removed the ${label} for “${summary.title}”.`, "success");
      } catch (cause) {
        notify(errorMessage(cause, "Could not remove that index."), "error");
      }
    },
    [notify, refreshClusters, refreshSources],
  );

  const prepareInMeko = useCallback(
    async (summary: IndexSummary): Promise<void> => {
      setPreparing((previous) => ({ ...previous, [summary.sourceId]: "Opening index…" }));
      try {
        const index = await getIndex(summary.sourceId);
        if (index === undefined) {
          throw new Error("That index was not found in local storage. Re-index the source first.");
        }
        const next = await prepareSourceForMeko(index, contextConfig, (message) => { setPreparing((previous) => ({ ...previous, [summary.sourceId]: message })); },
        );
        setContextConfig(next);
        notify(`Uploaded “${summary.title}” to Meko knowledge base.`, "success");
      } catch (cause) {
        notify(errorMessage(cause, "Meko upload failed."), "error");
      } finally {
        setPreparing((previous) => {
          const next = { ...previous };
          Reflect.deleteProperty(next, summary.sourceId);
          return next;
        });
      }
    },
    [contextConfig, notify, setContextConfig],
  );

  const activeCount = summaries.filter((summary) => isActive(summary.sourceId)).length;
  const mekoReady =
    contextConfig.mekoApiKey.trim() !== "" && contextConfig.mekoDatapackId.trim() !== "";

  return (
    <div className="lab-panel">
      <section className="lab-card">
        <div className="lab-card-head">
          <div>
            <h2>Context sources</h2>
            <p className="lab-muted">
              Index whole books and Markdown documents into passages with chapter, section, and page
              references. Originals stay untouched; indexes live in a separate local database.
            </p>
          </div>
          <button
            type="button"
            className="lab-btn"
            onClick={refreshLibrary}
            title="Refresh library and context docs"
          >
            <RefreshCw size={15} /> Refresh
          </button>
        </div>
        <div className="lab-note-row">
          <span className="lab-chip">
            {summaries.length} indexed source{summaries.length === 1 ? "" : "s"}
          </span>
          <span className="lab-chip">{activeCount} active for retrieval</span>
          {activeIds !== null && (
            <button type="button" className="lab-link-btn" onClick={enableAll}>
              Enable all
            </button>
          )}
        </div>
      </section>

      <section className="lab-card">
        <div className="lab-card-head">
          <div>
            <h3>Clusters &amp; concepts</h3>
            <p className="lab-muted">
              Group indexed files into named concepts. One file can belong to many clusters;
              selecting a cluster in Ask limits retrieval to its files and passes its concept lens
              to the agents.
            </p>
          </div>
          <span className="lab-chip">
            {clusters.length} cluster{clusters.length === 1 ? "" : "s"}
          </span>
        </div>
        <div className="lab-cluster-form">
          <label className="lab-field">
            <span className="lab-field-label">New cluster name</span>
            <input
              type="text"
              value={newClusterName}
              placeholder="e.g. Strategy"
              onChange={(event) => {
                setNewClusterName(event.target.value);
              }}
            />
          </label>
          <label className="lab-field">
            <span className="lab-field-label">Concept lens / instruction (optional)</span>
            <textarea
              rows={2}
              value={newClusterDescription}
              placeholder="e.g. Answer through the lens of negotiation and planning"
              onChange={(event) => {
                setNewClusterDescription(event.target.value);
              }}
            />
          </label>
          <button
            type="button"
            className="lab-btn lab-btn-primary"
            disabled={newClusterName.trim() === ""}
            onClick={() => {
              void createCluster();
            }}
          >
            Create cluster
          </button>
        </div>
        {clusters.length === 0 ? (
          <div className="lab-empty lab-cluster-empty">
            No clusters yet. Create one above, then assign files to it from Indexed sources.
          </div>
        ) : (
          <div className="lab-cluster-grid">
            {clusters.map((cluster) => {
              const editing = editingClusterId === cluster.id;
              const memberSummaries = cluster.sourceIds
                .map((sourceId) => summaryById.get(sourceId))
                .filter((summary): summary is IndexSummary => summary !== undefined);
              return (
                <article key={cluster.id} className="lab-cluster-card">
                  {editing ? (
                    <div className="lab-cluster-edit">
                      <label className="lab-field">
                        <span className="lab-field-label">Cluster name</span>
                        <input
                          type="text"
                          value={editClusterName}
                          onChange={(event) => {
                            setEditClusterName(event.target.value);
                          }}
                        />
                      </label>
                      <label className="lab-field">
                        <span className="lab-field-label">Concept lens / instruction</span>
                        <textarea
                          rows={2}
                          value={editClusterDescription}
                          onChange={(event) => {
                            setEditClusterDescription(event.target.value);
                          }}
                        />
                      </label>
                      <div className="lab-row lab-row-wrap">
                        <button
                          type="button"
                          className="lab-btn lab-btn-primary lab-btn-small"
                          onClick={() => {
                            void saveClusterEdit(cluster);
                          }}
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          className="lab-btn lab-btn-small"
                          onClick={() => {
                            setEditingClusterId(null);
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="lab-cluster-card-head">
                      <div>
                        <h4>{cluster.name}</h4>
                        <p className="lab-muted lab-small">
                          {cluster.description !== ""
                            ? cluster.description
                            : "No concept lens set — files only."}
                        </p>
                      </div>
                      <div className="lab-row">
                        <button
                          type="button"
                          className="lab-btn lab-btn-small"
                          onClick={() => {
                            startEditCluster(cluster);
                          }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="lab-btn lab-btn-danger lab-btn-small"
                          onClick={() => {
                            void removeCluster(cluster);
                          }}
                        >
                          <Trash2 size={13} /> Delete
                        </button>
                      </div>
                    </div>
                  )}
                  <div className="lab-cluster-members">
                    <span className="lab-muted lab-small">
                      {memberSummaries.length} source{memberSummaries.length === 1 ? "" : "s"}
                    </span>
                    {memberSummaries.length === 0 ? (
                      <span className="lab-muted lab-small">
                        Assign files from Indexed sources below.
                      </span>
                    ) : (
                      memberSummaries.map((summary) => {
                        const opening = openingSourceId === summary.sourceId;
                        return (
                          <span key={summary.sourceId} className="lab-cluster-member">
                            <button
                              type="button"
                              className="lab-cluster-member-open"
                              title={`Read ${summary.title}`}
                              aria-label={`Read ${summary.title}`}
                              disabled={opening}
                              onClick={() => {
                                void openSummary(summary);
                              }}
                            >
                              {opening ? (
                                <Loader2 size={12} className="lab-spin" />
                              ) : (
                                <BookOpen size={12} />
                              )}
                              <span>{summary.title}</span>
                            </button>
                            <button
                              type="button"
                              className="lab-cluster-member-remove"
                              aria-label={`Remove ${summary.title} from ${cluster.name}`}
                              onClick={() => {
                                void toggleClusterSource(cluster, summary.sourceId);
                              }}
                            >
                              <XCircle size={12} />
                            </button>
                          </span>
                        );
                      })
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="lab-card">
        <h3>
          <Upload size={17} /> Context documents (.md, .markdown, .txt, .pdf) or links
        </h3>
        <p className="lab-muted">
          Add several separate documents as extra context sources for <code>/lab</code> — playbooks,
          notes, book summaries, exported chapters, PDFs, or links to web pages and PDFs. Markdown
          and text are indexed by heading; PDFs are extracted page by page with progress and a
          safety page cap. Each file or link becomes its own indexed source; up to{" "}
          {formatChars(2_000_000)} characters per text file for safety.
        </p>
        <div className="lab-row lab-row-wrap">
          <input
            ref={fileInput}
            type="file"
            accept=".md,.markdown,.txt,.text,.pdf,text/markdown,text/plain,application/pdf"
            multiple
            className="lab-visually-hidden"
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              event.target.value = "";
              void addFiles(files);
            }}
          />
          <button
            type="button"
            className="lab-btn lab-btn-primary"
            disabled={docBusy}
            onClick={() => fileInput.current?.click()}
          >
            <FileText size={15} /> {docBusy ? "Indexing…" : "Choose Markdown / text / PDF files"}
          </button>
          <span className="lab-muted lab-small">You can select multiple files at once.</span>
          <button
            type="button"
            className="lab-btn"
            onClick={() => { setCreateMarkdownOpen((open) => !open); }}
          >
            <FileText size={15} /> {createMarkdownOpen ? "Close editor" : "Create Markdown"}
          </button>
        </div>
        <div className="lab-row lab-row-wrap">
          <label className="lab-field lab-link-field">
            <span className="lab-field-label">Add from link (web page, text, or PDF)</span>
            <input
              type="url"
              value={linkUrl}
              placeholder="https://example.com/article or https://example.com/paper.pdf"
              disabled={docBusy}
              onChange={(event) => { setLinkUrl(event.target.value); }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  if (!docBusy && linkUrl.trim() !== "") void addLink();
                }
              }}
            />
          </label>
          <button
            type="button"
            className="lab-btn lab-btn-primary"
            disabled={docBusy || linkUrl.trim() === ""}
            onClick={() => {
              void addLink();
            }}
          >
            {docBusy ? <Loader2 size={15} className="lab-spin" /> : <Upload size={15} />} Add
            link
          </button>
        </div>
        {createMarkdownOpen && (
          <div className="lab-create-markdown">
            <label className="lab-field">
              <span className="lab-field-label">File name</span>
              <input
                type="text"
                value={newMarkdownName}
                placeholder="reading-notes.md"
                onChange={(event) => { setNewMarkdownName(event.target.value); }}
                disabled={docBusy}
              />
            </label>
            <label className="lab-field">
              <span className="lab-field-label">Markdown content</span>
              <textarea
                className="lab-markdown-editor"
                rows={12}
                value={newMarkdownText}
                placeholder={"# My notes\n\nWrite Markdown here…"}
                onChange={(event) => { setNewMarkdownText(event.target.value); }}
                disabled={docBusy}
              />
            </label>
            <div className="lab-row lab-row-wrap">
              <button
                type="button"
                className="lab-btn lab-btn-primary"
                disabled={docBusy || newMarkdownText.trim() === ""}
                onClick={() => void createMarkdown()}
              >
                {docBusy ? <Loader2 size={15} className="lab-spin" /> : <CheckCircle2 size={15} />}
                Save, index &amp; create .md
              </button>
              <span className="lab-muted lab-small">
                Saves as an active source and writes to Desktop when connected.
              </span>
            </div>
          </div>
        )}
        {docBusy && (
          <div className="lab-progress-box">
            <div className="lab-progress-text">
              {docProgress !== "" ? docProgress : "Preparing…"}
            </div>
            <button
              type="button"
              className="lab-btn lab-btn-danger lab-btn-small"
              onClick={() => docController.current?.abort()}
            >
              <XCircle size={14} /> Cancel
            </button>
          </div>
        )}
      </section>

      <section className="lab-card">
        <h3>
          <Library size={17} /> Library books
        </h3>
        <p className="lab-muted">
          Index PDF, EPUB, or Markdown books from your library. Large PDFs are extracted page by
          page with progress and a safety page cap so the browser never freezes.
        </p>
        {libraryLoading && <p className="lab-muted">Reading your library…</p>}
        {libraryError !== null && (
          <div className="lab-alert lab-alert-error">
            <AlertTriangle size={15} /> {libraryError}
          </div>
        )}
        {!libraryLoading && libraryError === null && library.length === 0 && (
          <div className="lab-empty">
            <BookOpen size={22} />
            <p>
              Your library is empty. Import a PDF, EPUB, or Markdown book in the reader, or add{" "}
              <code>.md</code> / <code>.pdf</code> context documents above.
            </p>
          </div>
        )}
        <div className="lab-list">
          {library.map((entry) => {
            const summary = summaryById.get(entry.id);
            const progress = indexing[entry.id];
            const busy = progress !== undefined;
            return (
              <div key={entry.id} className="lab-list-row">
                <div className="lab-list-main">
                  <div className="lab-list-title">
                    <span className="lab-badge">{entry.format.toUpperCase()}</span>
                    <strong>{entry.name}</strong>
                    {summary !== undefined && (
                      <span className="lab-badge lab-badge-ok">
                        <CheckCircle2 size={12} /> Indexed
                      </span>
                    )}
                  </div>
                  <div className="lab-list-meta">
                    {formatBytes(entry.size)} · added {formatDate(entry.addedAt)}
                    {summary !== undefined
                      ? ` · ${summary.chapterCount} chapters · ${summary.chunkCount.toLocaleString()} passages`
                      : " · not indexed yet"}
                  </div>
                  {busy && (
                    <div className="lab-progress-box">
                      <div className="lab-progress-text">{progress.message}</div>
                      {progress.fraction !== undefined && (
                        <div className="lab-progress-track">
                          <div
                            className="lab-progress-fill"
                            style={{
                              width: `${Math.round(Math.max(0, Math.min(1, progress.fraction)) * 100)}%`,
                            }}
                          />
                        </div>
                      )}
                      <button
                        type="button"
                        className="lab-btn lab-btn-danger lab-btn-small"
                        onClick={() => indexControllers.current.get(entry.id)?.abort()}
                      >
                        <XCircle size={14} /> Cancel
                      </button>
                    </div>
                  )}
                </div>
                <div className="lab-list-actions">
                  <button
                    type="button"
                    className="lab-btn lab-btn-primary"
                    disabled={busy}
                    onClick={() => void startIndex(entry)}
                  >
                    {summary !== undefined ? "Re-index book" : "Index book"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="lab-card">
        <h3>
          <CloudUpload size={17} /> Indexed sources
        </h3>
        <p className="lab-muted">
          Toggle which sources retrieval searches. Native indexes and memories stay in this browser;
          uploading a source to Meko sends its indexed text to your Meko datapack (explicit action,
          Free plan limit 5 MB per file).
        </p>
        {summaries.length === 0 && (
          <div className="lab-empty">
            <Info size={22} />
            <p>
              No indexed sources yet. Index a library book or add Markdown / PDF context documents
              above.
            </p>
          </div>
        )}
        {!mekoReady && summaries.length > 0 && (
          <div className="lab-alert lab-alert-info">
            <Info size={15} /> Add a Meko API key and prepare a datapack in Settings to enable Meko
            uploads.
          </div>
        )}
        <div className="lab-list">
          {summaries.map((summary) => {
            const prepared = isPreparedForMeko(summary, contextConfig);
            const uploadMessage = preparing[summary.sourceId];
            const uploading = uploadMessage !== undefined;
            const open = expanded[summary.sourceId] === true;
            const assignedClusters = clusters.filter((cluster) =>
              cluster.sourceIds.includes(summary.sourceId),
            );
            return (
              <div key={summary.sourceId} className="lab-source-card">
                <div className="lab-list-row">
                  <div className="lab-list-main">
                    <div className="lab-list-title">
                      <label className="lab-check-inline" title="Include this source in retrieval">
                        <input
                          type="checkbox"
                          checked={isActive(summary.sourceId)}
                          onChange={(event) => { toggleActive(summary.sourceId, event.target.checked); }}
                        />
                        <span className="lab-visually-hidden">Active</span>
                      </label>
                      <span className="lab-badge">
                        {summary.sourceKind === "book" ? "Book" : "Doc"} ·{" "}
                        {summary.format.toUpperCase()}
                      </span>
                      <strong>{summary.title}</strong>
                      {!isActive(summary.sourceId) && (
                        <span className="lab-badge lab-badge-muted">Inactive</span>
                      )}
                      {prepared && (
                        <span className="lab-badge lab-badge-ok">
                          <CloudUpload size={12} /> In Meko
                        </span>
                      )}
                      {summary.truncated === true && (
                        <span className="lab-badge lab-badge-warn">Truncated</span>
                      )}
                    </div>
                    <div className="lab-list-meta">
                      {summary.chapterCount} chapters · {summary.chunkCount.toLocaleString()}{" "}
                      passages · {formatChars(summary.charCount)} chars
                      {summary.pageCount !== undefined ? ` · ${summary.pageCount} pages` : ""} ·
                      indexed {formatDate(summary.builtAt)}
                    </div>
                    {summary.note !== undefined && (
                      <div className="lab-alert lab-alert-warn lab-small">{summary.note}</div>
                    )}
                    <details className="lab-source-clusters">
                      <summary>
                        Clusters:{" "}
                        {assignedClusters.length > 0
                          ? assignedClusters.map((cluster) => cluster.name).join(", ")
                          : "None"}
                      </summary>
                      {clusters.length === 0 ? (
                        <p className="lab-muted lab-small">
                          Create a cluster above, then assign this source here.
                        </p>
                      ) : (
                        <div className="lab-cluster-picker">
                          {clusters.map((cluster) => (
                            <label key={cluster.id} className="lab-check-inline">
                              <input
                                type="checkbox"
                                checked={cluster.sourceIds.includes(summary.sourceId)}
                                onChange={() => {
                                  void toggleClusterSource(cluster, summary.sourceId);
                                }}
                              />
                              <span>{cluster.name}</span>
                            </label>
                          ))}
                        </div>
                      )}
                    </details>
                    <button
                      type="button"
                      className="lab-link-btn"
                      onClick={() => { setExpanded((previous) => ({
                          ...previous,
                          [summary.sourceId]: !(previous[summary.sourceId] === true),
                        })); }
                      }
                    >
                      {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      {open
                        ? "Hide chapter outline"
                        : `Show chapter outline (${summary.chapterCount})`}
                    </button>
                    {" "}
                    <button
                      type="button"
                      className="lab-link-btn"
                      disabled={openingSourceId === summary.sourceId}
                      onClick={() => {
                        void openSummary(summary);
                      }}
                    >
                      {openingSourceId === summary.sourceId ? (
                        <Loader2 size={14} className="lab-spin" />
                      ) : (
                        <BookOpen size={14} />
                      )}{" "}
                      {openingSourceId === summary.sourceId ? "Opening…" : "Open reader"}
                    </button>
                    {open && (
                      <ol className="lab-chapter-list">
                        {summary.chapterTitles.map((title, index) => (
                          <li key={`${summary.sourceId}:${index}`}>
                            <span className="lab-chapter-num">{index + 1}</span> {title}
                          </li>
                        ))}
                      </ol>
                    )}
                    {uploading && <div className="lab-progress-text">{uploadMessage}</div>}
                  </div>
                  <div className="lab-list-actions">
                    <button
                      type="button"
                      className="lab-btn"
                      disabled={!mekoReady || uploading}
                      title={
                        mekoReady
                          ? "Upload this indexed source to the configured Meko datapack"
                          : "Add a Meko key and datapack ID in Settings first"
                      }
                      onClick={() => void prepareInMeko(summary)}
                    >
                      <CloudUpload size={15} /> {prepared ? "Re-upload to Meko" : "Upload to Meko"}
                    </button>
                    <button
                      type="button"
                      className="lab-btn lab-btn-danger"
                      onClick={() => void removeSummary(summary)}
                    >
                      <Trash2 size={15} />{" "}
                      {summary.sourceKind === "doc" ? "Delete document" : "Remove index"}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
