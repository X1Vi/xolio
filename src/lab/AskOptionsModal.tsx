import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  Globe,
  History,
  Layers3,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from "./icons";
import type { AgentMode } from "../context/agents";
import type { ChatRecord } from "../context/desktopStore";
import {
  PUBLIC_MCP_CONNECTORS,
  publicMcpConnectorsForIds,
} from "../context/mcp/catalog";
import type { Cluster, EngineKind } from "../context/types";
import {
  DEFAULT_CLUSTER_CONTEXT_CHAT_LIMIT,
  MAX_CLUSTER_CONTEXT_CHAT_LIMIT,
  clampClusterContextLimit,
  existingContextChatIds,
} from "./chatContext";
import { formatDate } from "./format";

const MODE_OPTIONS: readonly {
  readonly value: AgentMode;
  readonly label: string;
  readonly hint: string;
}[] = [
  {
    value: "tutor",
    label: "Answer",
    hint: "Direct, concise answer with citations",
  },
  {
    value: "deep",
    label: "Deep research",
    hint: "Plan sub-queries, gather evidence, then synthesize",
  },
  {
    value: "team",
    label: "3-agent review",
    hint: "Researcher → Tutor → Examiner review",
  },
  {
    value: "researcher",
    label: "Evidence brief",
    hint: "Structured research notes only",
  },
  {
    value: "examiner",
    label: "Review or quiz",
    hint: "Check an answer or create practice questions",
  },
];

interface AskOptionsModalProps {
  readonly mode: AgentMode;
  readonly onModeChange: (mode: AgentMode) => void;
  readonly engineKind: EngineKind;
  readonly onEngineChange: (engine: EngineKind) => void;
  readonly webSearch: boolean;
  readonly onWebSearchChange: (enabled: boolean) => void;
  readonly webSearchAvailable: boolean;
  readonly clusters: readonly Cluster[];
  readonly selectedClusterIds: readonly string[];
  readonly onToggleCluster: (clusterId: string) => void;
  readonly onClearClusters: () => void;
  readonly mcpConnectorIds: readonly string[];
  readonly onToggleMcpConnector: (connectorId: string) => void;
  readonly onClearMcpConnectors: () => void;
  readonly chats: readonly ChatRecord[];
  readonly activeChatId: string | null;
  readonly contextChatIds: readonly string[];
  readonly onToggleContextChat: (chatId: string) => void;
  readonly onClearContextChats: () => void;
  /** Explicit context clusters, or `null` to follow the focus clusters. */
  readonly contextClusterIds: readonly string[] | null;
  /** Chats automatically remembered from the effective context clusters. */
  readonly autoContextChatIds: readonly string[];
  readonly onFollowFocusClustersForContext: () => void;
  readonly onChooseContextClusters: () => void;
  readonly onToggleContextCluster: (clusterId: string) => void;
  readonly onClearContextClusters: () => void;
  /** Whether recent same-cluster chats are held automatically. */
  readonly holdClusterContext?: boolean;
  /** How many recent same-cluster chats are held (1-20). */
  readonly clusterContextLimit?: number;
  readonly running: boolean;
  readonly onClose: () => void;
}

export function AskOptionsModal(props: AskOptionsModalProps) {
  const {
    mode,
    onModeChange,
    engineKind,
    onEngineChange,
    webSearch,
    onWebSearchChange,
    webSearchAvailable,
    clusters,
    selectedClusterIds,
    onToggleCluster,
    onClearClusters,
    mcpConnectorIds,
    onToggleMcpConnector,
    onClearMcpConnectors,
    chats,
    activeChatId,
    contextChatIds,
    onToggleContextChat,
    onClearContextChats,
    contextClusterIds,
    autoContextChatIds,
    onFollowFocusClustersForContext,
    onChooseContextClusters,
    onToggleContextCluster,
    onClearContextClusters,
    holdClusterContext = true,
    clusterContextLimit = DEFAULT_CLUSTER_CONTEXT_CHAT_LIMIT,
    running,
    onClose,
  } = props;
  const safeContextLimit = clampClusterContextLimit(clusterContextLimit);

  const [chatSearch, setChatSearch] = useState("");
  const dialogRef = useRef<HTMLElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const selectedContextIds = useMemo(() => {
    const ids = existingContextChatIds(contextChatIds, [...chats]);
    return new Set(ids);
  }, [chats, contextChatIds]);
  const autoContextIds = useMemo(
    () =>
      new Set(
        holdClusterContext ? existingContextChatIds(autoContextChatIds, [...chats]) : [],
      ),
    [autoContextChatIds, chats, holdClusterContext],
  );
  const includedContextCount = new Set([...autoContextIds, ...selectedContextIds]).size;

  const normalizedChatSearch = chatSearch.trim().toLowerCase();
  const visibleChats = useMemo(
    () =>
      normalizedChatSearch === ""
        ? chats
        : chats.filter((chat) => chat.question.toLowerCase().includes(normalizedChatSearch)),
    [chats, normalizedChatSearch],
  );

  const selectedClusters = useMemo(
    () => clusters.filter((cluster) => selectedClusterIds.includes(cluster.id)),
    [clusters, selectedClusterIds],
  );
  const contextUsesFocusClusters = contextClusterIds === null;
  const effectiveContextClusterIds = useMemo(
    () => contextClusterIds ?? selectedClusterIds,
    [contextClusterIds, selectedClusterIds],
  );
  const effectiveContextClusters = useMemo(
    () => clusters.filter((cluster) => effectiveContextClusterIds.includes(cluster.id)),
    [clusters, effectiveContextClusterIds],
  );
  const selectedClusterSourceCount = useMemo(
    () => new Set(selectedClusters.flatMap((cluster) => cluster.sourceIds)).size,
    [selectedClusters],
  );
  const selectedMode = MODE_OPTIONS.find((option) => option.value === mode) ?? MODE_OPTIONS[0];
  const selectedMcpConnectors = useMemo(
    () => publicMcpConnectorsForIds(mcpConnectorIds),
    [mcpConnectorIds],
  );

  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();

    const handler = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || dialogRef.current === null) return;
      const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (first === undefined || last === undefined) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", handler);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handler);
      previousFocus?.focus();
    };
  }, []);

  const content = (
    <div
      className="lab-options-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCloseRef.current();
      }}
    >
      <section
        ref={dialogRef}
        className="lab-options-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lab-options-title"
      >
        <header className="lab-options-head">
          <div className="lab-options-heading">
            <span className="lab-eyebrow">Ask workspace</span>
            <h2 id="lab-options-title">
              <SlidersHorizontal size={18} aria-hidden /> Options
            </h2>
            <p className="lab-muted lab-small lab-options-subtitle">
              These settings apply to your next question and every follow-up in this thread.
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="lab-options-close"
            aria-label="Close options"
            onClick={() => {
              onCloseRef.current();
            }}
          >
            <X size={19} aria-hidden />
          </button>
        </header>

        <div className="lab-options-body">
          <div className="lab-options-grid">
            <div className="lab-options-col">
              <section className="lab-options-section" aria-label="Answer mode">
                <div className="lab-options-section-head">
                  <span className="lab-options-section-title">
                    <Sparkles size={14} aria-hidden /> Answer mode
                  </span>
                  <span className="lab-muted lab-small">Pick the job, not the prompt</span>
                </div>
                <div className="lab-options-mode-list" role="group" aria-label="Answer mode">
                  {MODE_OPTIONS.map((option) => {
                    const selected = option.value === mode;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        className={`lab-options-mode ${selected ? "is-active" : ""}`}
                        aria-pressed={selected}
                        disabled={running}
                        onClick={() => {
                          onModeChange(option.value);
                        }}
                      >
                        <span className="lab-options-mode-mark" aria-hidden>
                          {selected ? <Check size={12} /> : null}
                        </span>
                        <span className="lab-options-mode-copy">
                          <span className="lab-options-mode-label">{option.label}</span>
                          <span className="lab-options-mode-hint">{option.hint}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
                {mode === "deep" && (
                  <p className="lab-options-note">
                    Deep research makes several model calls. You will see a plan and cost estimate
                    before it runs.
                  </p>
                )}
              </section>

              <section className="lab-options-section" aria-label="Context engine">
                <div className="lab-options-section-head">
                  <span className="lab-options-section-title">Context engine</span>
                  <span className="lab-muted lab-small">Changes where retrieval runs</span>
                </div>
                <div className="lab-options-segmented" role="group" aria-label="Context engine">
                  <button
                    type="button"
                    className={`lab-options-segment ${engineKind === "native" ? "is-active" : ""}`}
                    aria-pressed={engineKind === "native"}
                    disabled={running}
                    onClick={() => {
                      onEngineChange("native");
                    }}
                  >
                    <strong>Native</strong>
                    <span>Local BM25 · private</span>
                  </button>
                  <button
                    type="button"
                    className={`lab-options-segment ${engineKind === "meko" ? "is-active" : ""}`}
                    aria-pressed={engineKind === "meko"}
                    disabled={running}
                    onClick={() => {
                      onEngineChange("meko");
                    }}
                  >
                    <strong>Meko</strong>
                    <span>Cloud context datapack</span>
                  </button>
                </div>
              </section>

              <section className="lab-options-section" aria-label="Web search">
                <label
                  className={`lab-options-toggle ${webSearch && webSearchAvailable ? "is-active" : ""}`}
                  title={
                    webSearchAvailable
                      ? "Use the provider's live web-search tool for this question."
                      : "Available with DeepSeek Flash, OpenAI, Anthropic, or Google Gemini."
                  }
                >
                  <span className="lab-options-toggle-copy">
                    <span className="lab-options-toggle-title">
                      <Search size={15} aria-hidden /> Search the web
                    </span>
                    <span className="lab-muted lab-small">
                      {webSearchAvailable
                        ? "Let the provider look up current information when sources fall short."
                        : "Available with DeepSeek Flash, OpenAI, Anthropic, or Gemini."}
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={webSearch && webSearchAvailable}
                    disabled={running || !webSearchAvailable}
                    onChange={(event) => {
                      onWebSearchChange(event.target.checked);
                    }}
                  />
                </label>
              </section>

              <section className="lab-options-section" aria-label="Public MCP connectors">
                <div className="lab-options-section-head">
                  <span className="lab-options-section-title">
                    <Globe size={14} /> Public MCP connectors
                  </span>
                  <span className="lab-muted lab-small">
                    {selectedMcpConnectors.length === 0
                      ? "Off · free · no auth"
                      : `${selectedMcpConnectors.length} selected · free · no auth`}
                  </span>
                </div>
                <p className="lab-muted lab-small lab-options-hint">
                  Selected connectors run read-only tools on public data for your next question.
                  You can also type <code>@</code> in the question box to pick one inline.
                </p>
                {selectedMcpConnectors.length > 0 && (
                  <button
                    type="button"
                    className="lab-link-btn lab-options-clear"
                    disabled={running}
                    onClick={onClearMcpConnectors}
                  >
                    Turn off all MCPs
                  </button>
                )}
                <div
                  className="lab-options-mcp-list"
                  role="group"
                  aria-label="Public MCP connectors to use for Ask"
                >
                  {PUBLIC_MCP_CONNECTORS.map((connector) => {
                    const selected = mcpConnectorIds.includes(connector.id);
                    return (
                      <button
                        key={connector.id}
                        type="button"
                        className={`lab-options-mcp ${selected ? "is-active" : ""}`}
                        aria-pressed={selected}
                        disabled={running}
                        title={`${connector.name} — ${connector.summary}`}
                        onClick={() => {
                          onToggleMcpConnector(connector.id);
                        }}
                      >
                        <span
                          className="lab-options-cluster-mark lab-options-mcp-mark"
                          aria-hidden
                        >
                          {selected ? <Check size={12} /> : null}
                        </span>
                        <span className="lab-options-mcp-copy">
                          <span className="lab-options-mcp-name">{connector.name}</span>
                          <span className="lab-options-mcp-hint">{connector.askHint}</span>
                        </span>
                        <span className="lab-options-mcp-cat">{connector.category}</span>
                      </button>
                    );
                  })}
                </div>
              </section>
            </div>

            <div className="lab-options-col">
              <section className="lab-options-section" aria-label="Concept clusters">
                <div className="lab-options-section-head">
                  <span className="lab-options-section-title">
                    <Layers3 size={14} aria-hidden /> Focus clusters
                  </span>
                  <span className="lab-muted lab-small">
                    {selectedClusters.length === 0
                      ? "All active sources"
                      : `${selectedClusters.length} selected · ${selectedClusterSourceCount} file${
                          selectedClusterSourceCount === 1 ? "" : "s"
                        }`}
                  </span>
                </div>
                <p className="lab-muted lab-small lab-options-hint">
                  Leave empty to search every active source. Pick one or more clusters to limit
                  retrieval and apply their concept lenses.
                </p>
                {selectedClusters.length > 0 && (
                  <button
                    type="button"
                    className="lab-link-btn lab-options-clear"
                    disabled={running}
                    onClick={onClearClusters}
                  >
                    Use all active sources
                  </button>
                )}
                {clusters.length === 0 ? (
                  <div className="lab-options-empty">
                    <Layers3 size={18} aria-hidden />
                    <p>
                      No clusters yet. Create them in <strong>Sources</strong> to group files by
                      concept, then choose them here.
                    </p>
                  </div>
                ) : (
                  <div
                    className="lab-options-cluster-list"
                    role="group"
                    aria-label="Clusters to include in retrieval"
                  >
                    {clusters.map((cluster) => {
                      const selected = selectedClusterIds.includes(cluster.id);
                      return (
                        <button
                          key={cluster.id}
                          type="button"
                          className={`lab-options-cluster ${selected ? "is-active" : ""}`}
                          aria-pressed={selected}
                          disabled={running}
                          title={cluster.description || `${cluster.name} cluster`}
                          onClick={() => {
                            onToggleCluster(cluster.id);
                          }}
                        >
                          <span className="lab-options-cluster-mark" aria-hidden>
                            {selected ? <Check size={12} /> : null}
                          </span>
                          <span className="lab-options-cluster-copy">
                            <span className="lab-options-cluster-name">{cluster.name}</span>
                            {cluster.description !== "" && (
                              <span className="lab-options-cluster-desc">
                                {cluster.description}
                              </span>
                            )}
                          </span>
                          <span className="lab-cluster-count">
                            {cluster.sourceIds.length} file
                            {cluster.sourceIds.length === 1 ? "" : "s"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
                {selectedClusters.length > 0 && selectedClusterSourceCount === 0 && (
                  <p className="lab-options-warn">
                    These clusters have no files assigned yet. Add files in Sources or clear the
                    selection.
                  </p>
                )}
              </section>

              <section className="lab-options-section" aria-label="Previous chat context">
                <div className="lab-options-section-head">
                  <span className="lab-options-section-title">
                    <History size={14} aria-hidden /> Previous chat context
                  </span>
                  <span className="lab-muted lab-small">
                    {includedContextCount === 0
                      ? "Open thread only"
                      : `${includedContextCount} chat${
                          includedContextCount === 1 ? "" : "s"
                        } included${
                          autoContextIds.size > 0 ? ` · ${autoContextIds.size} auto` : ""
                        }`}
                  </span>
                </div>
                <div className="lab-context-clusters">
                  <div className="lab-options-subhead">
                    <span className="lab-options-subtitle">
                      <Layers3 size={13} aria-hidden /> Context clusters
                    </span>
                    <span className="lab-muted lab-small">
                      {contextUsesFocusClusters
                        ? selectedClusters.length === 0
                          ? "Following focus clusters"
                          : `Same as focus: ${selectedClusters.map((cluster) => cluster.name).join(", ")}`
                        : effectiveContextClusters.length === 0
                          ? "Automatic context off"
                          : `Custom: ${effectiveContextClusters.map((cluster) => cluster.name).join(", ")}`}
                    </span>
                  </div>
                  <label className="lab-options-check">
                    <input
                      type="checkbox"
                      checked={contextUsesFocusClusters}
                      disabled={running}
                      onChange={(event) => {
                        if (event.target.checked) onFollowFocusClustersForContext();
                        else onChooseContextClusters();
                      }}
                    />
                    <span>Use the same clusters as focus clusters</span>
                  </label>
                  {!contextUsesFocusClusters && (
                    <>
                      <p className="lab-muted lab-small lab-options-hint">
                        Pick different clusters for chat context. The last {safeContextLimit} chats
                        from these clusters are carried into each question when Hold context is on.
                      </p>
                      {clusters.length === 0 ? (
                        <p className="lab-muted lab-small">
                          No clusters yet. Create them in Sources, then choose them here.
                        </p>
                      ) : (
                        <div
                          className="lab-options-context-cluster-list"
                          role="group"
                          aria-label="Clusters to use for chat context"
                        >
                          {clusters.map((cluster) => {
                            const selected = effectiveContextClusterIds.includes(cluster.id);
                            return (
                              <button
                                key={cluster.id}
                                type="button"
                                className={`lab-options-cluster ${selected ? "is-active" : ""}`}
                                aria-pressed={selected}
                                disabled={running}
                                title={cluster.description || `${cluster.name} cluster`}
                                onClick={() => {
                                  onToggleContextCluster(cluster.id);
                                }}
                              >
                                <span className="lab-options-cluster-mark" aria-hidden>
                                  {selected ? <Check size={12} /> : null}
                                </span>
                                <span className="lab-options-cluster-copy">
                                  <span className="lab-options-cluster-name">{cluster.name}</span>
                                </span>
                                <span className="lab-cluster-count">
                                  {cluster.sourceIds.length} file
                                  {cluster.sourceIds.length === 1 ? "" : "s"}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                      {effectiveContextClusterIds.length > 0 && (
                        <button
                          type="button"
                          className="lab-link-btn lab-options-clear"
                          disabled={running}
                          onClick={onClearContextClusters}
                        >
                          Turn off cluster context
                        </button>
                      )}
                    </>
                  )}
                  <p className="lab-muted lab-small lab-options-hint">
                    {!holdClusterContext
                      ? "Hold context is off. Turn it on next to the question box to carry recent same-cluster chats."
                      : effectiveContextClusters.length === 0
                        ? `No automatic cluster context. Pick focus clusters or choose context clusters to hold the last ${safeContextLimit} chats from those clusters.`
                        : `Automatically holds the last ${safeContextLimit} chats from ${effectiveContextClusters.map((cluster) => cluster.name).join(", ")}. Adjust the count next to the question box (up to ${MAX_CLUSTER_CONTEXT_CHAT_LIMIT}).`}
                  </p>
                </div>
                {chats.length === 0 ? (
                  <div className="lab-options-empty">
                    <History size={18} aria-hidden />
                    <p>Saved chats you pick here will be given as context for future questions.</p>
                  </div>
                ) : (
                  <>
                    {chats.length > 4 && (
                      <label className="lab-options-search">
                        <Search size={14} aria-hidden />
                        <input
                          type="search"
                          value={chatSearch}
                          placeholder="Find a previous chat"
                          aria-label="Search previous chats"
                          onChange={(event) => {
                            setChatSearch(event.target.value);
                          }}
                        />
                        {chatSearch !== "" && (
                          <button
                            type="button"
                            aria-label="Clear chat search"
                            onClick={() => {
                              setChatSearch("");
                            }}
                          >
                            <X size={13} aria-hidden />
                          </button>
                        )}
                      </label>
                    )}
                    <div
                      className="lab-options-chat-list"
                      role="group"
                      aria-label="Previous chats to include as context"
                    >
                      {visibleChats.length === 0 ? (
                        <p className="lab-muted lab-small lab-options-empty-line">
                          No chats match “{chatSearch.trim()}”.
                        </p>
                      ) : (
                        visibleChats.map((chat) => {
                          const auto = autoContextIds.has(chat.id);
                          const selected = auto || selectedContextIds.has(chat.id);
                          return (
                            <label
                              key={chat.id}
                              className={`lab-context-chat-item ${selected ? "is-selected" : ""}`}
                            >
                              <input
                                type="checkbox"
                                checked={selected}
                                disabled={running || auto}
                                onChange={() => {
                                  onToggleContextChat(chat.id);
                                }}
                              />
                              <span className="lab-context-chat-copy">
                                <span className="lab-context-chat-title">{chat.question}</span>
                                <span className="lab-context-chat-meta">
                                  {formatDate(chat.createdAt)} ·{" "}
                                  {chat.engine === "native" ? "Native" : "Meko"}
                                  {auto ? " · auto context (same clusters)" : ""}
                                  {chat.id === activeChatId
                                    ? " · current thread (already included)"
                                    : ""}
                                </span>
                              </span>
                            </label>
                          );
                        })
                      )}
                    </div>
                    {selectedContextIds.size > 0 && (
                      <button
                        type="button"
                        className="lab-link-btn lab-options-clear"
                        disabled={running}
                        onClick={onClearContextChats}
                      >
                        {autoContextIds.size > 0 ? "Clear manual chat picks" : "Clear selected chats"}
                      </button>
                    )}
                  </>
                )}
              </section>
            </div>
          </div>
        </div>

        <footer className="lab-options-foot">
          <span className="lab-muted lab-small lab-options-summary">
            {selectedMode?.label} · {engineKind === "native" ? "Native context" : "Meko context"}
            {" · "}
            {selectedClusters.length === 0
              ? "All active sources"
              : `${selectedClusters.length} cluster${selectedClusters.length === 1 ? "" : "s"}`}
            {!contextUsesFocusClusters && (
              <>
                {" · context "}
                {effectiveContextClusters.length === 0
                  ? "off"
                  : effectiveContextClusters.map((cluster) => cluster.name).join(", ")}
              </>
            )}
            {selectedMcpConnectors.length > 0
              ? ` · ${selectedMcpConnectors.length} MCP${selectedMcpConnectors.length === 1 ? "" : "s"}`
              : ""}
          </span>
          <button
            type="button"
            className="lab-btn lab-btn-primary lab-options-done"
            onClick={onClose}
          >
            Done
          </button>
        </footer>
      </section>
    </div>
  );

  return createPortal(content, document.body);
}
