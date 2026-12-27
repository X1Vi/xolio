import {
  AlertTriangle,
  BookOpen,
  Brain,
  Copy,
  FileText,
  History,
  Info,
  Loader2,
  MessageSquare,
  Search,
  Sparkles,
  Square,
  X,
} from "./icons";
import { useCallback, useEffect, useRef, useState } from "react";
import { runAgents, verifyAnswer, type AgentMode } from "../context/agents";
import {
  XOLIO_LAB_FILE,
  type ChatRecord,
  writeDesktopFile,
} from "../context/desktopStore";
import { ensureSourceActive } from "../context/indexes";
import {
  addContextDoc,
  createEngine,
  fetchLinkContextDoc,
} from "../context/service";
import { listDocs } from "../context/store";
import {
  auditCitations,
  auditQuotes,
  formatTokens,
  formatUsd,
  sumTotals,
  totalsFromSteps,
} from "../context/trace";
import type {
  AgentReview,
  ChatTurn,
  EngineKind,
  RetrievedPassage,
  TraceStep,
} from "../context/types";
import { errorMessage } from "../context/util";
import { supportsWebSearch } from "../ai/providers";
import { validateConfig } from "../ai/settings";
import { MarkdownText } from "../components/MarkdownText";
import {
  buildRunHistory,
  existingContextChatIds,
  historyFromChat,
} from "./chatContext";
import { downloadText, formatDate, formatMs, isAbortError } from "./format";
import { createSessionId, loadLabUiState, saveLabUiState } from "./labUiState";
import { chatToMarkdown, markdownFilename } from "./markdownExport";
import type { LabPanelProps } from "./panelTypes";
import { generateFollowUpQuestions } from "./recommendations";

const MODE_LABELS: Readonly<Record<AgentMode, string>> = {
  team: "3-agent team · deep review",
  tutor: "Answer · direct",
  researcher: "Researcher only · evidence brief",
  examiner: "Examiner only · review & quiz",
  deep: "Deep research",
};

const MODE_OPTIONS: readonly {
  readonly value: AgentMode;
  readonly label: string;
}[] = [
  { value: "tutor", label: "Answer · direct & concise" },
  { value: "deep", label: "Deep research · plan → search → synthesize" },
  { value: "team", label: "3-agent team · research, answer & review" },
  { value: "researcher", label: "Researcher only · evidence brief" },
  { value: "examiner", label: "Examiner only · review & quiz" },
];

const STARTER_QUESTIONS: readonly string[] = [
  "Summarize the key ideas in my sources.",
  "Explain the main concept in my sources with a simple example.",
  "Write a short code example based on my sources.",
];

function refsLabel(refs: readonly { readonly label: string }[]): string {
  return refs.length === 0 ? "—" : refs.map((ref) => ref.label).join(", ");
}

function citedPassageList(
  answer: string,
  passages: readonly RetrievedPassage[],
): readonly { readonly number: number; readonly passage: RetrievedPassage }[] {
  const seen = new Set<number>();
  const cited: { number: number; passage: RetrievedPassage }[] = [];
  const pattern = /\[(\d{1,3})\](?!\()/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(answer)) !== null) {
    const value = Number(match[1]);
    if (
      !Number.isInteger(value) ||
      value < 1 ||
      value > passages.length ||
      seen.has(value)
    ) {
      continue;
    }
    const passage = passages[value - 1];
    if (passage === undefined) continue;
    seen.add(value);
    cited.push({ number: value, passage });
  }
  return cited.sort((a, b) => a.number - b.number);
}

const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi;

function extractUrls(text: string): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(URL_PATTERN)) {
    const cleaned = match[0].replace(/[.,;:!?)\]}]+$/g, "");
    if (cleaned === "" || seen.has(cleaned)) continue;
    seen.add(cleaned);
    urls.push(cleaned);
  }
  return urls;
}

function reviewBadgeLabel(review: AgentReview): string {
  const issueCount = review.issues.length;
  if (review.revised) {
    return issueCount > 0
      ? `Revised after review · ${issueCount} issue${issueCount === 1 ? "" : "s"} fixed`
      : "Revised after review";
  }
  if (issueCount > 0) {
    return `Reviewed · ${issueCount} issue${issueCount === 1 ? "" : "s"} flagged`;
  }
  if (review.missing.length > 0) {
    return `Reviewed · ${review.missing.length} missing point${review.missing.length === 1 ? "" : "s"}`;
  }
  return "Reviewed · no issues found";
}

function researchQueriesFromSteps(
  steps: readonly TraceStep[],
): readonly string[] {
  const seen = new Set<string>();
  const queries: string[] = [];
  for (const step of steps) {
    if (step.action !== "plan" && step.action !== "expand") continue;
    for (const line of (step.text ?? "").split("\n")) {
      const query = line.trim();
      if (query === "" || query.startsWith("(") || seen.has(query)) continue;
      seen.add(query);
      queries.push(query);
    }
  }
  return queries;
}

export function AskPanel(props: LabPanelProps) {
  const {
    aiForRequests,
    contextConfig,
    summaries,
    clusters,
    notify,
    goTab,
    chats,
    lastChatId,
    setLastChatId,
    desktop,
    connectDesktopFolder,
    appendChat,
    updateChat,
    refreshSources,
    onReadDoc,
  } = props;
  const [initialUi] = useState(loadLabUiState);
  const [question, setQuestion] = useState("");
  const [mode, setMode] = useState<AgentMode>(initialUi.mode);
  const [engineOverride, setEngineOverride] = useState<EngineKind | null>(
    initialUi.engineOverride,
  );
  const engineKind = engineOverride ?? contextConfig.engine;
  const [sessionId, setSessionId] = useState(initialUi.sessionId);
  const [selectedClusterIds, setSelectedClusterIds] = useState<
    readonly string[]
  >(initialUi.clusterIds);
  const [contextChatIds, setContextChatIds] = useState<readonly string[]>(
    initialUi.contextChatIds,
  );
  const [webSearch, setWebSearch] = useState(initialUi.webSearch);
  const [running, setRunning] = useState(false);
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);
  const [streamingAnswer, setStreamingAnswer] = useState("");
  const [slowHint, setSlowHint] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [generatingRecommendations, setGeneratingRecommendations] =
    useState(false);
  const [savingMarkdown, setSavingMarkdown] = useState(false);
  const [liveLog, setLiveLog] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [errorTone, setErrorTone] = useState<"error" | "info">("error");
  const [auditOpen, setAuditOpen] = useState(false);
  const [chatSearch, setChatSearch] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  const historyRef = useRef<readonly ChatTurn[]>([]);
  const questionInputRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const activeChat: ChatRecord | null =
    lastChatId === null
      ? null
      : (chats.find((chat) => chat.id === lastChatId) ?? null);
  const sortedChats = [...chats].sort((a, b) => b.createdAt - a.createdAt);
  const normalizedChatSearch = chatSearch.trim().toLowerCase();
  const filteredChats =
    normalizedChatSearch === ""
      ? sortedChats
      : sortedChats.filter((chat) => {
          const clusterNames = (chat.clusterIds ?? [])
            .map(
              (id) => clusters.find((cluster) => cluster.id === id)?.name ?? "",
            )
            .join(" ");
          return `${chat.question} ${chat.answer} ${chat.mode} ${clusterNames}`
            .toLowerCase()
            .includes(normalizedChatSearch);
        });
  const configIssue = validateConfig(aiForRequests);
  const configReady = configIssue === null;
  const startersDisabled = running || !configReady;
  const activeSourceCount = summaries.length;
  const webSearchAvailable = supportsWebSearch(aiForRequests);
  const selectedContextChats = existingContextChatIds(contextChatIds, chats)
    .map((id) => chats.find((chat) => chat.id === id))
    .filter((chat): chat is ChatRecord => chat !== undefined);
  const selectedContextChatSet = new Set(
    selectedContextChats.map((chat) => chat.id),
  );
  const activeChatInContext =
    activeChat !== null && selectedContextChatSet.has(activeChat.id);
  const selectedClusters = clusters.filter((cluster) =>
    selectedClusterIds.includes(cluster.id),
  );
  const selectedClusterSourceIds = [
    ...new Set(selectedClusters.flatMap((cluster) => cluster.sourceIds)),
  ];
  const mekoMissing =
    contextConfig.mekoApiKey.trim() === "" ||
    contextConfig.mekoDatapackId.trim() === "";

  useEffect(() => {
    saveLabUiState({ mode, engineOverride, sessionId, webSearch });
  }, [mode, engineOverride, sessionId, webSearch]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  useEffect(() => {
    const viewport = scrollRef.current;
    if (viewport !== null) {
      viewport.scrollTop = viewport.scrollHeight;
    }
  }, [
    lastChatId,
    pendingQuestion,
    running,
    activeChat?.recommendations,
    streamingAnswer,
  ]);

  useEffect(() => {
    // Restored chats can be active on load; seed their last turn for follow-ups.
    if (activeChat !== null && historyRef.current.length === 0) {
      historyRef.current = historyFromChat(activeChat);
    }
  }, [activeChat]);

  useEffect(() => {
    if (!auditOpen) return;
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setAuditOpen(false);
    };
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("keydown", handleKey);
    };
  }, [auditOpen]);

  const handleNewChat = useCallback((): void => {
    if (running) return;
    historyRef.current = [];
    setStreamingAnswer("");
    setLastChatId(null);
    setQuestion("");
    setError(null);
    setErrorTone("error");
    setPendingQuestion(null);
    setAuditOpen(false);
  }, [running, setLastChatId]);

  const toggleCluster = useCallback((clusterId: string): void => {
    setSelectedClusterIds((previous) => {
      const next = previous.includes(clusterId)
        ? previous.filter((id) => id !== clusterId)
        : [...previous, clusterId];
      saveLabUiState({ clusterIds: next });
      return next;
    });
  }, []);

  const toggleContextChat = useCallback((chatId: string): void => {
    setContextChatIds((previous) => {
      const next = previous.includes(chatId)
        ? previous.filter((id) => id !== chatId)
        : [...previous, chatId];
      saveLabUiState({ contextChatIds: next });
      return next;
    });
  }, []);

  const clearContextChats = useCallback((): void => {
    setContextChatIds([]);
    saveLabUiState({ contextChatIds: [] });
  }, []);

  const openSavedChat = useCallback(
    (chat: ChatRecord): void => {
      historyRef.current = historyFromChat(chat);
      setStreamingAnswer("");
      setLastChatId(chat.id);
      setError(null);
      setErrorTone("error");
      setAuditOpen(false);
      const ids = chat.clusterIds ?? [];
      setSelectedClusterIds(ids);
      setWebSearch(chat.webSearch ?? false);
      saveLabUiState({ clusterIds: ids, webSearch: chat.webSearch ?? false });
    },
    [setLastChatId],
  );

  const handleRun = useCallback(
    async (
      questionOverride?: string,
      modeOverride?: AgentMode,
    ): Promise<void> => {
      const asked = (questionOverride ?? question).trim();
      if (asked === "") {
        notify("Type a question first.", "error");
        return;
      }
      if (running) return;
      if (configIssue !== null) {
        setErrorTone("error");
        setError(configIssue);
        notify(configIssue, "error");
        return;
      }
      const runClusters = clusters.filter((cluster) =>
        selectedClusterIds.includes(cluster.id),
      );
      const clusterSourceIds = [
        ...new Set(runClusters.flatMap((cluster) => cluster.sourceIds)),
      ];
      if (runClusters.length > 0 && clusterSourceIds.length === 0) {
        setErrorTone("error");
        setError(
          "The selected concept clusters have no files assigned yet. Add files in Sources or deselect the clusters.",
        );
        return;
      }
      const threadHistory = historyRef.current.slice(-6);
      const selectedForRun = existingContextChatIds(contextChatIds, chats)
        .map((id) => chats.find((chat) => chat.id === id))
        .filter((chat): chat is ChatRecord => chat !== undefined);
      const contextChats = selectedForRun.filter(
        (chat) => chat.id !== activeChat?.id,
      );
      const runHistory = buildRunHistory({ contextChats, threadHistory });
      const runMode = modeOverride ?? mode;
      setQuestion("");
      setPendingQuestion(asked);
      setStreamingAnswer("");
      setSlowHint(false);
      setError(null);
      setErrorTone("error");
      setLastChatId(null);
      setAuditOpen(false);
      setRunning(true);
      setLiveLog([]);
      const slowTimer = window.setTimeout(() => {
        setSlowHint(true);
      }, 12_000);
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        const urls = extractUrls(asked);
        let questionForRun = asked;
        if (urls.length > 0) {
          const existingDocs = await listDocs();
          for (const url of urls) {
            const existing = existingDocs.find((doc) => doc.url === url);
            if (existing !== undefined) {
              ensureSourceActive(existing.id);
              continue;
            }
            setLiveLog((previous) => [
              ...previous.slice(-40),
              `Fetching link: ${url}`,
            ]);
            const result = await fetchLinkContextDoc(url, {
              signal: controller.signal,
              onProgress: (progress) => {
                setLiveLog((previous) => [
                  ...previous.slice(-40),
                  `${url}: ${progress.message}`,
                ]);
              },
            });
            ensureSourceActive(result.index.sourceId);
            await refreshSources();
          }
          questionForRun = asked
            .replace(URL_PATTERN, " ")
            .replace(/\s+/g, " ")
            .trim();
          if (questionForRun === "")
            questionForRun = "Summarize the linked content.";
        }
        const engine = createEngine({ ...contextConfig, engine: engineKind });
        const runSessionId =
          sessionId.trim() === "" ? "lab-session" : sessionId.trim();
        const conceptPrompts = runClusters.map((cluster) =>
          cluster.description.trim() === ""
            ? cluster.name
            : `${cluster.name}: ${cluster.description.trim()}`,
        );
        const outcome = await runAgents({
          question: questionForRun,
          mode: runMode,
          engine,
          aiConfig: aiForRequests,
          sessionId: runSessionId,
          ...(runClusters.length > 0 ? { sourceIds: clusterSourceIds } : {}),
          ...(conceptPrompts.length > 0 ? { conceptPrompts } : {}),
          ...(webSearch && webSearchAvailable ? { webSearch: true } : {}),
          ...(runHistory.length > 0 ? { history: runHistory } : {}),
          onAnswerText: (text) => {
            setStreamingAnswer(text);
          },
          onProgress: (message) => {
            setLiveLog((previous) => [...previous.slice(-40), message]);
          },
          signal: controller.signal,
        });
        const chat: ChatRecord = {
          ...outcome,
          question: asked,
          id: `chat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
          createdAt: Date.now(),
          sessionId: runSessionId,
          mode: runMode,
          useMemory: false,
          sourceIds: summaries.map((summary) => summary.sourceId),
          clusterIds: runClusters.map((cluster) => cluster.id),
          webSearch: webSearch && webSearchAvailable,
          ...(threadHistory.length > 0 ? { history: threadHistory } : {}),
          ...(selectedForRun.length > 0
            ? { contextChatIds: selectedForRun.map((chat) => chat.id) }
            : {}),
        };
        const nextHistory: ChatTurn[] = [
          ...threadHistory,
          { role: "user", content: asked },
          { role: "assistant", content: outcome.answer },
        ];
        historyRef.current = nextHistory.slice(-6);
        appendChat(chat);
        setLastChatId(chat.id);
        setPendingQuestion(null);
        setStreamingAnswer("");
        notify(
          desktop.connected
            ? "Answer saved to this chat and the Desktop file."
            : "Answer saved in this browser. Connect a Desktop folder to also save it on your Desktop.",
          "success",
        );
      } catch (cause) {
        if (isAbortError(cause)) {
          setErrorTone("info");
          setError("Request cancelled.");
        } else {
          setErrorTone("error");
          setError(errorMessage(cause, "The AI request failed."));
        }
      } finally {
        window.clearTimeout(slowTimer);
        setPendingQuestion(null);
        setStreamingAnswer("");
        setSlowHint(false);
        setRunning(false);
        abortRef.current = null;
      }
    },
    [
      activeChat,
      aiForRequests,
      appendChat,
      chats,
      clusters,
      configIssue,
      contextChatIds,
      contextConfig,
      desktop.connected,
      engineKind,
      mode,
      notify,
      question,
      refreshSources,
      running,
      selectedClusterIds,
      sessionId,
      setLastChatId,
      summaries,
      webSearch,
      webSearchAvailable,
    ],
  );

  const verifyCurrentAnswer = useCallback(async (): Promise<void> => {
    if (activeChat === null || verifying) return;
    if (configIssue !== null) {
      setErrorTone("error");
      setError(configIssue);
      return;
    }
    setVerifying(true);
    setError(null);
    setErrorTone("error");
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const result = await verifyAnswer({
        question: activeChat.question,
        answer: activeChat.answer,
        passages: activeChat.passages,
        engine: activeChat.engine,
        aiConfig: aiForRequests,
        signal: controller.signal,
      });
      const updated: ChatRecord = {
        ...activeChat,
        exam: result.exam,
        review: result.review,
        steps: [...activeChat.steps, result.step],
        totals: sumTotals([activeChat.totals, totalsFromSteps([result.step])]),
      };
      updateChat(updated);
      notify(
        result.review.issues.length > 0
          ? `Review found ${result.review.issues.length} issue${result.review.issues.length === 1 ? "" : "s"}.`
          : "Review complete — no issues found.",
        result.review.issues.length > 0 ? "info" : "success",
      );
    } catch (cause) {
      if (isAbortError(cause)) {
        setErrorTone("info");
        setError("Verification cancelled.");
      } else {
        setErrorTone("error");
        setError(errorMessage(cause, "Could not verify the answer."));
      }
    } finally {
      setVerifying(false);
      abortRef.current = null;
    }
  }, [activeChat, aiForRequests, configIssue, notify, updateChat, verifying]);

  const makeRecommendations = useCallback(async (): Promise<void> => {
    if (activeChat === null) {
      notify("Ask a question or open a saved chat first.", "info");
      return;
    }
    if (generatingRecommendations) return;
    if (configIssue !== null) {
      notify(configIssue, "error");
      return;
    }
    setGeneratingRecommendations(true);
    setError(null);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const result = await generateFollowUpQuestions(
        aiForRequests,
        activeChat,
        controller.signal,
      );
      const updated: ChatRecord = {
        ...activeChat,
        recommendations: result.questions,
        recommendationUsage: {
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          costUsd: result.costUsd,
          latencyMs: result.latencyMs,
          model: result.model,
        },
      };
      updateChat(updated);
      notify("Suggestions ready — click any question to ask it.", "success");
    } catch (cause) {
      if (isAbortError(cause)) {
        setErrorTone("info");
        setError("Suggestion generation cancelled.");
      } else {
        setErrorTone("error");
        setError(
          errorMessage(cause, "Could not generate follow-up questions."),
        );
      }
    } finally {
      setGeneratingRecommendations(false);
      abortRef.current = null;
    }
  }, [
    activeChat,
    aiForRequests,
    configIssue,
    generatingRecommendations,
    notify,
    updateChat,
  ]);

  const saveMarkdown = useCallback(async (): Promise<void> => {
    if (activeChat === null) return;
    const filename = markdownFilename(activeChat);
    const markdown = chatToMarkdown(activeChat);
    setSavingMarkdown(true);
    try {
      await addContextDoc(filename, markdown);
      await refreshSources();
      let written = false;
      if (desktop.connected) {
        written = await writeDesktopFile(filename, markdown);
      }
      if (!written)
        downloadText(filename, markdown, "text/markdown;charset=utf-8");
      notify(
        `Created “${filename}” as an indexed source${written ? " in your Desktop folder" : " and downloaded it"}.`,
        "success",
      );
    } catch (cause) {
      notify(
        errorMessage(cause, "Could not create the Markdown document."),
        "error",
      );
    } finally {
      setSavingMarkdown(false);
    }
  }, [activeChat, desktop.connected, notify, refreshSources]);

  const copyAnswer = useCallback((): void => {
    if (activeChat === null) return;
    void navigator.clipboard
      .writeText(activeChat.answer)
      .then(() => {
        notify("Answer copied to clipboard.", "success");
      })
      .catch(() => {
        notify("Could not copy to clipboard.", "error");
      });
  }, [activeChat, notify]);

  const audit =
    activeChat !== null
      ? auditCitations(activeChat.answer, activeChat.steps, activeChat.passages)
      : null;
  const citedPassages =
    activeChat !== null
      ? citedPassageList(activeChat.answer, activeChat.passages)
      : [];
  const deepMode = activeChat?.mode === "deep";
  const researchQueries =
    activeChat !== null ? researchQueriesFromSteps(activeChat.steps) : [];
  const quoteAudit =
    activeChat !== null
      ? (activeChat.quoteAudit ??
        auditQuotes(
          activeChat.answer,
          activeChat.passages.map((passage) => passage.text),
        ))
      : null;
  const answerHeading =
    activeChat === null
      ? "Answer"
      : activeChat.mode === "researcher"
        ? "Researcher brief"
        : activeChat.mode === "examiner"
          ? "Examiner review"
          : activeChat.mode === "deep"
            ? "Research answer"
            : "Answer";
  const evidenceVisible =
    activeChat !== null &&
    activeChat.evidence !== "" &&
    activeChat.evidence.trim() !== activeChat.answer.trim();
  const examVisible =
    activeChat?.exam !== undefined && activeChat.exam.trim() !== "";

  return (
    <div className="lab-panel lab-chat-panel">
      <section className="lab-card lab-chat-shell">
        <aside className="lab-chat-sidebar" aria-label="Chat history">
          <div className="lab-chat-sidebar-head">
            <div className="lab-chat-sidebar-title">
              <MessageSquare size={16} /> Chats
            </div>
            <button
              type="button"
              className="lab-btn lab-btn-primary lab-chat-new-btn"
              disabled={running}
              onClick={handleNewChat}
            >
              <MessageSquare size={14} /> New chat
            </button>
          </div>
          <div className="lab-chat-search-wrap">
            <label className="lab-chat-search">
              <Search size={14} />
              <input
                type="search"
                value={chatSearch}
                placeholder="Search chats"
                aria-label="Search chats"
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
                  <X size={12} />
                </button>
              )}
            </label>
            {normalizedChatSearch !== "" && (
              <span className="lab-chat-search-count">
                {filteredChats.length} of {chats.length}
              </span>
            )}
          </div>
          <nav className="lab-chat-history" aria-label="Saved chats">
            {chats.length === 0 ? (
              <p className="lab-chat-history-empty">
                No chats yet. Ask a question about your sources to start one.
              </p>
            ) : filteredChats.length === 0 ? (
              <p className="lab-chat-history-empty">
                No chats match “{chatSearch.trim()}”.
              </p>
            ) : (
              filteredChats.map((chat) => (
                <button
                  key={chat.id}
                  type="button"
                  className={`lab-chat-history-item ${lastChatId === chat.id ? "is-active" : ""}`}
                  title={chat.question}
                  disabled={running}
                  onClick={() => {
                    openSavedChat(chat);
                  }}
                >
                  <span className="lab-chat-history-title">
                    {chat.question}
                  </span>
                  <span className="lab-chat-history-meta">
                    {formatDate(chat.createdAt)} ·{" "}
                    {chat.engine === "native" ? "Native" : "Meko"}
                    {selectedContextChatSet.has(chat.id) ? " · in context" : ""}
                  </span>
                </button>
              ))
            )}
          </nav>
          <div className="lab-chat-sidebar-foot">
            {desktop.connected ? (
              <>
                <span className="lab-chat-save-status">
                  Saving to {desktop.folderName}/{XOLIO_LAB_FILE}
                </span>
                <span className="lab-chat-save-local">
                  Local backup in this browser is on
                </span>
              </>
            ) : desktop.supported ? (
              <>
                <button
                  type="button"
                  className="lab-link-btn"
                  onClick={() => {
                    void connectDesktopFolder();
                  }}
                >
                  {desktop.needsPermission
                    ? `Allow Desktop saving in “${desktop.folderName}”`
                    : "Choose Desktop folder & allow saving"}
                </button>
                <span className="lab-chat-save-local">
                  {desktop.needsPermission
                    ? "Your browser needs permission again to write the Desktop copy."
                    : "Chats are kept in this browser until you pick a Desktop folder."}
                </span>
              </>
            ) : (
              <span className="lab-muted lab-small">
                Desktop folders need Chrome or Edge; chats are still saved in
                this browser.
              </span>
            )}
            <span className="lab-muted lab-small lab-chat-sidebar-count">
              {activeSourceCount} active source
              {activeSourceCount === 1 ? "" : "s"}
            </span>
          </div>
        </aside>

        <div className="lab-chat-main">
          <header className="lab-chat-header">
            <div className="lab-chat-heading">
              <h2>{activeChat !== null ? activeChat.question : "New chat"}</h2>
              <div className="lab-chat-meta">
                <span className="lab-chip">
                  {engineKind === "native" ? "Native context" : "Meko context"}
                </span>
                <span className="lab-chip">{MODE_LABELS[mode]}</span>
                <span className="lab-muted lab-small">
                  {activeSourceCount} active source
                  {activeSourceCount === 1 ? "" : "s"}
                </span>
                {activeChat?.webSearch === true && (
                  <span className="lab-chip lab-chip-web-search">
                    <Search size={12} /> Web search
                  </span>
                )}
                {selectedContextChats.length > 0 && (
                  <span className="lab-chip lab-chip-context">
                    <History size={12} /> {selectedContextChats.length} previous
                    chat
                    {selectedContextChats.length === 1 ? "" : "s"} as context
                  </span>
                )}
              </div>
            </div>
            <div className="lab-chat-header-actions">
              {activeChat !== null && (
                <>
                  <button
                    type="button"
                    className="lab-btn lab-btn-small"
                    disabled={
                      running ||
                      generatingRecommendations ||
                      configIssue !== null
                    }
                    onClick={() => {
                      void makeRecommendations();
                    }}
                  >
                    {generatingRecommendations ? (
                      <Loader2 size={14} className="lab-spin" />
                    ) : (
                      <Sparkles size={14} />
                    )}
                    Suggest
                  </button>
                  <button
                    type="button"
                    className="lab-btn lab-btn-small"
                    onClick={() => {
                      setAuditOpen(true);
                    }}
                  >
                    <Info size={14} /> Context &amp; audit
                  </button>
                </>
              )}
            </div>
          </header>

          <div className="lab-chat-scroll" ref={scrollRef}>
            {configIssue !== null && (
              <div className="lab-alert lab-alert-warn">
                <AlertTriangle size={15} /> {configIssue}{" "}
                <button
                  type="button"
                  className="lab-link-btn"
                  onClick={() => {
                    goTab("settings");
                  }}
                >
                  Open Settings
                </button>
              </div>
            )}
            {engineKind === "meko" && mekoMissing && (
              <div className="lab-alert lab-alert-warn">
                <AlertTriangle size={15} /> Meko needs an API key and a
                datapack.{" "}
                <button
                  type="button"
                  className="lab-link-btn"
                  onClick={() => {
                    goTab("settings");
                  }}
                >
                  Connect in Settings
                </button>
              </div>
            )}
            {activeSourceCount === 0 && (
              <div className="lab-alert lab-alert-info">
                <Info size={15} /> No sources are indexed yet.{" "}
                <button
                  type="button"
                  className="lab-link-btn"
                  onClick={() => {
                    goTab("sources");
                  }}
                >
                  Add sources
                </button>{" "}
                to give the agents something to read.
              </div>
            )}
            {desktop.supported && !desktop.connected && chats.length > 0 && (
              <div className="lab-alert lab-alert-info">
                <Info size={15} />{" "}
                {desktop.needsPermission
                  ? `Chats are saved in this browser. Grant permission to keep saving them to “${desktop.folderName}” on your Desktop.`
                  : "Chats are saved in this browser. Choose a Desktop folder to save chat history there as well."}{" "}
                <button
                  type="button"
                  className="lab-link-btn"
                  onClick={() => {
                    void connectDesktopFolder();
                  }}
                >
                  {desktop.needsPermission
                    ? "Grant permission"
                    : "Choose folder"}
                </button>
              </div>
            )}

            {activeChat === null && pendingQuestion === null && !running && (
              <div className="lab-chat-welcome">
                <div className="lab-chat-welcome-mark">
                  <Sparkles size={22} />
                </div>
                <h2>Ask your sources</h2>
                <p className="lab-muted">
                  Ask a question about your active books and Markdown sources,
                  or request code and explanations. Chats are kept in the
                  sidebar and saved with your Desktop file.
                </p>
                <div className="lab-chat-starters">
                  {STARTER_QUESTIONS.map((starter) => (
                    <button
                      key={starter}
                      type="button"
                      className="lab-starter-btn"
                      disabled={startersDisabled}
                      onClick={() => {
                        void handleRun(starter);
                      }}
                    >
                      {starter}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {(activeChat !== null || pendingQuestion !== null) && (
              <article className="lab-chat-row lab-chat-row-user">
                <div className="lab-chat-bubble lab-chat-bubble-user">
                  <span className="lab-chat-speaker">You</span>
                  <p>{activeChat?.question ?? pendingQuestion}</p>
                </div>
              </article>
            )}

            {running && (
              <article className="lab-chat-row lab-chat-row-assistant">
                <div className="lab-chat-avatar">
                  <Sparkles size={16} />
                </div>
                <div className="lab-chat-bubble lab-chat-bubble-assistant">
                  <div className="lab-chat-bubble-head">
                    <div className="lab-chat-working">
                      <strong>
                        {streamingAnswer !== ""
                          ? "Writing answer"
                          : "Agents are working"}
                      </strong>
                      <Loader2 size={15} className="lab-spin" />
                    </div>
                    <button
                      type="button"
                      className="lab-btn lab-btn-danger lab-btn-small"
                      onClick={() => abortRef.current?.abort()}
                    >
                      <Square size={13} /> Stop
                    </button>
                  </div>
                  {streamingAnswer !== "" ? (
                    <MarkdownText
                      text={streamingAnswer}
                      className="lab-chat-markdown ai-answer lab-markdown lab-chat-streaming"
                    />
                  ) : (
                    <p className="lab-muted lab-small">
                      {slowHint
                        ? "Still working — the model is taking longer than usual. You can keep waiting or press Stop."
                        : "Searching your sources and drafting an answer…"}
                    </p>
                  )}
                  {liveLog.length > 0 && (
                    <details className="lab-chat-progress">
                      <summary>Progress</summary>
                      <pre className="lab-pre lab-pre-small">
                        {liveLog.join("\n")}
                      </pre>
                    </details>
                  )}
                </div>
              </article>
            )}

            {activeChat !== null && (
              <article className="lab-chat-row lab-chat-row-assistant">
                <div className="lab-chat-avatar">
                  <Sparkles size={16} />
                </div>
                <div className="lab-chat-bubble lab-chat-bubble-assistant">
                  <div className="lab-chat-bubble-head">
                    <div>
                      <strong>{answerHeading}</strong>{" "}
                      <span className="lab-muted lab-small">
                        {activeChat.engine === "native" ? "Native" : "Meko"} ·{" "}
                        {formatDate(activeChat.createdAt)}
                      </span>
                    </div>
                    <div className="lab-chat-actions">
                      <button
                        type="button"
                        className="lab-btn lab-btn-small"
                        onClick={copyAnswer}
                      >
                        <Copy size={13} /> Copy
                      </button>
                      <button
                        type="button"
                        className={`lab-btn lab-btn-small ${
                          activeChatInContext ? "lab-btn-primary" : ""
                        }`}
                        aria-pressed={activeChatInContext}
                        title="Include this chat's question and answer as context for future questions"
                        onClick={() => {
                          toggleContextChat(activeChat.id);
                        }}
                      >
                        <History size={13} />{" "}
                        {activeChatInContext ? "In context" : "Use as context"}
                      </button>
                      {activeChat.mode === "researcher" && (
                        <button
                          type="button"
                          className="lab-btn lab-btn-small"
                          disabled={running || configIssue !== null}
                          onClick={() => {
                            void handleRun(activeChat.question, "tutor");
                          }}
                        >
                          <Sparkles size={13} /> Turn into answer
                        </button>
                      )}
                      {activeChat.mode !== "examiner" &&
                        activeChat.answer.trim() !== "" && (
                          <button
                            type="button"
                            className="lab-btn lab-btn-small"
                            disabled={
                              running || verifying || configIssue !== null
                            }
                            onClick={() => {
                              void verifyCurrentAnswer();
                            }}
                          >
                            {verifying ? (
                              <Loader2 size={13} className="lab-spin" />
                            ) : (
                              <Info size={13} />
                            )}
                            {verifying
                              ? "Verifying…"
                              : activeChat.review !== undefined
                                ? "Re-verify"
                                : "Verify"}
                          </button>
                        )}
                      <button
                        type="button"
                        className="lab-btn lab-btn-small"
                        onClick={() => {
                          onReadDoc({
                            id: `answer:${activeChat.id}`,
                            name: markdownFilename(activeChat),
                            text: chatToMarkdown(activeChat),
                            addedAt: activeChat.createdAt,
                          });
                        }}
                      >
                        <BookOpen size={13} /> Read full view
                      </button>
                      <button
                        type="button"
                        className="lab-btn lab-btn-small"
                        disabled={savingMarkdown}
                        onClick={() => {
                          void saveMarkdown();
                        }}
                      >
                        {savingMarkdown ? (
                          <Loader2 size={13} className="lab-spin" />
                        ) : (
                          <FileText size={13} />
                        )}
                        {savingMarkdown ? "Creating…" : "Create .md"}
                      </button>
                    </div>
                  </div>
                  <MarkdownText
                    text={
                      activeChat.answer !== ""
                        ? activeChat.answer
                        : "(no answer text)"
                    }
                    className="lab-chat-markdown ai-answer lab-markdown"
                  />
                  {activeChat.review !== undefined && (
                    <div
                      className={`lab-review-badge ${
                        activeChat.review.issues.length > 0 &&
                        !activeChat.review.revised
                          ? "is-warn"
                          : "is-ok"
                      }`}
                    >
                      {reviewBadgeLabel(activeChat.review)}
                    </div>
                  )}
                  {citedPassages.length > 0 && (
                    <div className="lab-chat-sources" aria-label="Sources used">
                      <span className="lab-chat-sources-title">Sources</span>
                      <ol>
                        {citedPassages.map(({ number, passage }) => (
                          <li key={number}>
                            <span className="lab-chat-source-num">
                              [{number}]
                            </span>{" "}
                            <span className="lab-chat-source-title">
                              {passage.ref.sourceTitle}
                            </span>{" "}
                            <span className="lab-muted lab-small">
                              {passage.ref.label}
                            </span>
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}
                  {(examVisible ||
                    evidenceVisible ||
                    (deepMode && researchQueries.length > 0)) && (
                    <details className="lab-chat-details">
                      <summary>
                        {deepMode
                          ? "Research dossier & trail"
                          : "Review & evidence"}
                      </summary>
                      {examVisible && (
                        <>
                          <h4>Examiner review</h4>
                          <MarkdownText
                            text={activeChat.exam ?? ""}
                            className="lab-markdown"
                          />
                        </>
                      )}
                      {evidenceVisible && (
                        <>
                          <h4>
                            {deepMode
                              ? "Research dossier"
                              : "Researcher evidence"}
                          </h4>
                          <MarkdownText
                            text={activeChat.evidence}
                            className="lab-markdown"
                          />
                        </>
                      )}
                      {deepMode && researchQueries.length > 0 && (
                        <>
                          <h4>Research trail</h4>
                          <ol className="lab-research-queries">
                            {researchQueries.map((query) => (
                              <li key={query}>{query}</li>
                            ))}
                          </ol>
                          <p className="lab-muted lab-small">
                            {activeChat.passages.length} passage
                            {activeChat.passages.length === 1 ? "" : "s"}{" "}
                            examined across{" "}
                            {
                              new Set(
                                activeChat.passages.map(
                                  (passage) => passage.ref.sourceId,
                                ),
                              ).size
                            }{" "}
                            source
                            {new Set(
                              activeChat.passages.map(
                                (passage) => passage.ref.sourceId,
                              ),
                            ).size === 1
                              ? ""
                              : "s"}
                            .
                          </p>
                        </>
                      )}
                    </details>
                  )}
                </div>
              </article>
            )}

            {activeChat !== null &&
              (generatingRecommendations ||
                (activeChat.recommendations !== undefined &&
                  activeChat.recommendations.length > 0)) && (
                <section
                  className="lab-chat-suggestions"
                  aria-label="Suggested questions"
                >
                  <div className="lab-chat-suggestions-head">
                    <div>
                      <Sparkles size={15} />{" "}
                      <strong>
                        {generatingRecommendations
                          ? "Generating suggestions…"
                          : "Suggested next questions"}
                      </strong>
                    </div>
                    {!generatingRecommendations &&
                      activeChat.recommendations !== undefined &&
                      activeChat.recommendations.length > 0 && (
                        <button
                          type="button"
                          className="lab-link-btn"
                          disabled={configIssue !== null}
                          onClick={() => {
                            void makeRecommendations();
                          }}
                        >
                          Regenerate
                        </button>
                      )}
                  </div>
                  {generatingRecommendations && (
                    <p className="lab-muted lab-small">
                      Asking the model for useful follow-ups from this answer
                      and its context…
                    </p>
                  )}
                  {!generatingRecommendations &&
                    activeChat.recommendations !== undefined &&
                    activeChat.recommendations.length > 0 && (
                      <div className="lab-chat-suggestion-list">
                        {activeChat.recommendations.map((followUp, index) => (
                          <button
                            key={`${activeChat.id}:${index}`}
                            type="button"
                            className="lab-chat-suggestion"
                            disabled={running}
                            onClick={() => {
                              void handleRun(followUp);
                            }}
                          >
                            <span className="lab-chat-suggestion-num">
                              {index + 1}
                            </span>
                            <span>{followUp}</span>
                            <span className="lab-chat-suggestion-cta">Ask</span>
                          </button>
                        ))}
                      </div>
                    )}
                  {activeChat.recommendationUsage !== undefined && (
                    <p className="lab-muted lab-small">
                      Generated with {activeChat.recommendationUsage.model} ·{" "}
                      {formatTokens(activeChat.recommendationUsage.inputTokens)}{" "}
                      in /{" "}
                      {formatTokens(
                        activeChat.recommendationUsage.outputTokens,
                      )}{" "}
                      out · {formatUsd(activeChat.recommendationUsage.costUsd)}
                    </p>
                  )}
                </section>
              )}

            {error !== null && (
              <div
                className={`lab-alert ${errorTone === "info" ? "lab-alert-info" : "lab-alert-error"}`}
              >
                {errorTone === "info" ? (
                  <Info size={15} />
                ) : (
                  <AlertTriangle size={15} />
                )}{" "}
                {error}{" "}
                <button
                  type="button"
                  className="lab-link-btn"
                  onClick={() => {
                    setError(null);
                  }}
                >
                  Dismiss
                </button>
              </div>
            )}
          </div>

          <footer className="lab-chat-composer-wrap">
            <div className="lab-chat-concepts">
              <div className="lab-chat-concepts-head">
                <span>
                  <Sparkles size={13} /> Concept clusters
                </span>
                <span className="lab-muted lab-small">
                  {selectedClusters.length > 0
                    ? `${selectedClusters.length} selected · ${selectedClusterSourceIds.length} file${
                        selectedClusterSourceIds.length === 1 ? "" : "s"
                      }`
                    : "Using all active sources"}
                </span>
              </div>
              {clusters.length === 0 ? (
                <button
                  type="button"
                  className="lab-link-btn"
                  onClick={() => {
                    goTab("sources");
                  }}
                >
                  Create clusters in Sources
                </button>
              ) : (
                <div className="lab-chip-row">
                  {clusters.map((cluster) => {
                    const selected = selectedClusterIds.includes(cluster.id);
                    return (
                      <button
                        key={cluster.id}
                        type="button"
                        className={`lab-cluster-chip ${selected ? "is-active" : ""}`}
                        aria-pressed={selected}
                        title={cluster.description || `${cluster.name} cluster`}
                        disabled={running}
                        onClick={() => {
                          toggleCluster(cluster.id);
                        }}
                      >
                        <span>{cluster.name}</span>
                        <span className="lab-cluster-count">
                          {cluster.sourceIds.length}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
              {selectedClusters.length > 0 &&
                selectedClusterSourceIds.length === 0 && (
                  <p className="lab-muted lab-small">
                    The selected clusters have no files assigned yet. Add files
                    in Sources.
                  </p>
                )}
              <label
                className={`lab-chat-web-search ${webSearch && webSearchAvailable ? "is-active" : ""}`}
                title={
                  webSearchAvailable
                    ? "Use the provider's live web-search tool for this question."
                    : "Available with DeepSeek Flash, OpenAI, Anthropic, or Google Gemini."
                }
              >
                <input
                  type="checkbox"
                  checked={webSearch && webSearchAvailable}
                  disabled={running || !webSearchAvailable}
                  onChange={(event) => {
                    setWebSearch(event.target.checked);
                  }}
                />
                <Search size={13} />
                <span>Search web</span>
              </label>
              {!webSearchAvailable && (
                <span className="lab-chat-web-search-note">
                  DeepSeek Flash, OpenAI, Anthropic, or Gemini
                </span>
              )}
            </div>
            <div className="lab-chat-context">
              <div className="lab-chat-context-head">
                <span>
                  <History size={13} /> Previous chat context
                </span>
                <span className="lab-muted lab-small">
                  {selectedContextChats.length === 0
                    ? "Open thread only"
                    : `${selectedContextChats.length} chat${
                        selectedContextChats.length === 1 ? "" : "s"
                      } included in future answers`}
                </span>
              </div>
              {chats.length === 0 ? (
                <p className="lab-muted lab-small">
                  Saved chats you pick here will be given to the agents as
                  context for future questions.
                </p>
              ) : (
                <details className="lab-chat-context-picker">
                  <summary>
                    {selectedContextChats.length > 0
                      ? `Edit selected chats (${selectedContextChats.length} of ${chats.length})`
                      : `Choose from ${chats.length} saved chat${chats.length === 1 ? "" : "s"}`}
                  </summary>
                  <div
                    className="lab-context-chat-list"
                    role="group"
                    aria-label="Previous chats to include as context"
                  >
                    {sortedChats.map((chat) => {
                      const selected = selectedContextChatSet.has(chat.id);
                      return (
                        <label
                          key={chat.id}
                          className={`lab-context-chat-item ${selected ? "is-selected" : ""}`}
                        >
                          <input
                            type="checkbox"
                            checked={selected}
                            disabled={running}
                            onChange={() => {
                              toggleContextChat(chat.id);
                            }}
                          />
                          <span className="lab-context-chat-copy">
                            <span className="lab-context-chat-title">
                              {chat.question}
                            </span>
                            <span className="lab-context-chat-meta">
                              {formatDate(chat.createdAt)} ·{" "}
                              {chat.engine === "native" ? "Native" : "Meko"}
                              {chat.id === activeChat?.id
                                ? " · current thread (already included)"
                                : ""}
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                  {selectedContextChats.length > 0 && (
                    <button
                      type="button"
                      className="lab-link-btn"
                      disabled={running}
                      onClick={clearContextChats}
                    >
                      Clear selected chats
                    </button>
                  )}
                </details>
              )}
            </div>
            <details className="lab-chat-options">
              <summary>Options</summary>
              <div className="lab-chat-options-grid">
                <label className="lab-field">
                  <span className="lab-field-label">Agent mode</span>
                  <select
                    value={mode}
                    disabled={running}
                    onChange={(event) => {
                      setMode(event.target.value as AgentMode);
                    }}
                  >
                    {MODE_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="lab-field">
                  <span className="lab-field-label">Context engine</span>
                  <select
                    value={engineKind}
                    disabled={running}
                    onChange={(event) => {
                      setEngineOverride(event.target.value as EngineKind);
                    }}
                  >
                    <option value="native">Native · local BM25</option>
                    <option value="meko">Meko · cloud context</option>
                  </select>
                </label>
                <label className="lab-field">
                  <span className="lab-field-label">Session id</span>
                  <div className="lab-inline-control">
                    <input
                      type="text"
                      value={sessionId}
                      disabled={running}
                      onChange={(event) => {
                        setSessionId(event.target.value);
                      }}
                    />
                    <button
                      type="button"
                      className="lab-btn"
                      disabled={running}
                      onClick={() => {
                        setSessionId(createSessionId());
                      }}
                    >
                      New
                    </button>
                  </div>
                </label>
              </div>
              {mode === "deep" && (
                <p className="lab-muted lab-small">
                  Deep research plans sub-queries, searches each, drafts a cited
                  dossier, then writes the answer. It runs several model calls —
                  slower and costs more.
                </p>
              )}
            </details>

            <div className="lab-chat-composer">
              <textarea
                ref={questionInputRef}
                rows={2}
                value={question}
                placeholder={
                  activeChat !== null
                    ? "Ask a follow-up or request changes…"
                    : "Ask a question or request code…"
                }
                disabled={running}
                onChange={(event) => {
                  setQuestion(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    if (
                      !running &&
                      question.trim() !== "" &&
                      configIssue === null
                    ) {
                      void handleRun();
                    }
                  }
                }}
              />
              <div className="lab-chat-composer-buttons">
                {activeChat !== null && (
                  <button
                    type="button"
                    className="lab-btn lab-chat-suggest-btn"
                    disabled={
                      running ||
                      generatingRecommendations ||
                      configIssue !== null
                    }
                    title="Generate suggested follow-up questions"
                    onClick={() => {
                      void makeRecommendations();
                    }}
                  >
                    {generatingRecommendations ? (
                      <Loader2 size={15} className="lab-spin" />
                    ) : (
                      <Sparkles size={15} />
                    )}
                    Suggest
                  </button>
                )}
                {running ? (
                  <button
                    type="button"
                    className="lab-btn lab-btn-danger"
                    onClick={() => abortRef.current?.abort()}
                  >
                    <Square size={14} /> Stop
                  </button>
                ) : (
                  <button
                    type="button"
                    className="lab-btn lab-btn-primary"
                    disabled={question.trim() === "" || configIssue !== null}
                    onClick={() => {
                      void handleRun();
                    }}
                  >
                    <Search size={15} /> Ask
                  </button>
                )}
              </div>
            </div>
            <p className="lab-chat-hint">
              Enter to send · Shift+Enter for a new line
            </p>
          </footer>
        </div>
      </section>

      {auditOpen && activeChat !== null && (
        <div
          className="lab-audit-backdrop"
          onClick={() => {
            setAuditOpen(false);
          }}
          role="presentation"
        >
          <aside
            className="lab-audit-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Context and audit"
            onClick={(event) => {
              event.stopPropagation();
            }}
          >
            <header className="lab-audit-drawer-head">
              <div>
                <span className="lab-eyebrow">Optional details</span>
                <h2>Context &amp; audit</h2>
              </div>
              <button
                type="button"
                className="lab-btn lab-btn-small"
                aria-label="Close context and audit"
                onClick={() => {
                  setAuditOpen(false);
                }}
              >
                <X size={15} /> Close
              </button>
            </header>
            <div className="lab-audit-drawer-body">
              <p className="lab-muted lab-small">{activeChat.question}</p>
              {(activeChat.clusterIds?.length ?? 0) > 0 && (
                <div className="lab-note-row">
                  <span className="lab-badge">Concepts</span>
                  {clusters
                    .filter((cluster) =>
                      activeChat.clusterIds?.includes(cluster.id),
                    )
                    .map((cluster) => (
                      <span key={cluster.id} className="lab-chip">
                        {cluster.name}
                      </span>
                    ))}
                </div>
              )}
              {(activeChat.contextChatIds?.length ?? 0) > 0 && (
                <section className="lab-detail-section">
                  <h3>
                    Previous chats used as context (
                    {activeChat.contextChatIds?.length ?? 0})
                  </h3>
                  <div className="lab-note-row">
                    {activeChat.contextChatIds
                      ?.map((id) => chats.find((chat) => chat.id === id))
                      .filter((chat): chat is ChatRecord => chat !== undefined)
                      .map((chat) => (
                        <span
                          key={chat.id}
                          className="lab-chip"
                          title={chat.question}
                        >
                          {chat.question}
                        </span>
                      ))}
                  </div>
                </section>
              )}
              <div className="lab-detail-summary">
                <span>{activeChat.steps.length} trace steps</span>
                <span>{activeChat.passages.length} passages</span>
                <span>{activeChat.memoriesWritten?.length ?? 0} memories</span>
                <span>{formatTokens(activeChat.totals.inputTokens)} input</span>
                <span>
                  {formatTokens(activeChat.totals.outputTokens)} output
                </span>
                <span>{formatUsd(activeChat.totals.costUsd)}</span>
                <span>{formatMs(activeChat.totals.latencyMs)}</span>
              </div>
              {deepMode && researchQueries.length > 0 && (
                <section className="lab-detail-section">
                  <h3>Research queries ({researchQueries.length})</h3>
                  <ol className="lab-research-queries">
                    {researchQueries.map((query) => (
                      <li key={query}>{query}</li>
                    ))}
                  </ol>
                </section>
              )}
              {audit !== null && (
                <section className="lab-detail-section">
                  <h3>Citation audit</h3>
                  <div className="lab-note-row">
                    <span className="lab-chip">
                      {audit.citations.length} citations
                    </span>
                    <span className="lab-chip lab-chip-ok">
                      {audit.citedRefs.length} matched
                    </span>
                    <span className="lab-chip">
                      {audit.uncitedRefs.length} uncited
                    </span>
                    {audit.unknown.length > 0 && (
                      <span className="lab-chip lab-chip-warn">
                        Unmatched: {audit.unknown.slice(0, 4).join(", ")}
                      </span>
                    )}
                  </div>
                  {audit.citedRefs.length > 0 && (
                    <p className="lab-muted lab-small">
                      Matched:{" "}
                      {audit.citedRefs.map((ref) => ref.label).join(" · ")}
                    </p>
                  )}
                  {quoteAudit !== null && quoteAudit.total > 0 && (
                    <>
                      <div className="lab-note-row">
                        <span className="lab-chip">
                          {quoteAudit.total} quotes checked
                        </span>
                        <span className="lab-chip lab-chip-ok">
                          {quoteAudit.verified} verified
                        </span>
                        {quoteAudit.unverified > 0 && (
                          <span className="lab-chip lab-chip-warn">
                            {quoteAudit.unverified} not found in source
                          </span>
                        )}
                      </div>
                      {quoteAudit.unverified > 0 && (
                        <p className="lab-muted lab-small">
                          Not found:{" "}
                          {quoteAudit.entries
                            .filter((entry) => !entry.verified)
                            .map((entry) => `“${entry.quote}”`)
                            .join(" · ")}
                        </p>
                      )}
                    </>
                  )}
                </section>
              )}
              <section className="lab-detail-section">
                <h3>Retrieved context ({activeChat.passages.length})</h3>
                {activeChat.passages.length === 0 ? (
                  <p className="lab-muted lab-small">
                    No passages were retrieved.
                  </p>
                ) : (
                  <div className="lab-passages">
                    {activeChat.passages.map(
                      (passage: RetrievedPassage, index: number) => (
                        <article
                          key={`${passage.chunkId ?? passage.memoryId ?? index}`}
                          className="lab-passage"
                        >
                          <header>
                            <span className="lab-passage-label">
                              {passage.ref.label}
                            </span>
                            <span className="lab-muted lab-small">
                              {passage.ref.sourceTitle} ·{" "}
                              {passage.ref.chapterTitle} · score{" "}
                              {passage.score.toFixed(2)}
                            </span>
                          </header>
                          <MarkdownText
                            text={passage.text}
                            className="lab-passage-text lab-markdown"
                            cache
                          />
                        </article>
                      ),
                    )}
                  </div>
                )}
              </section>
              {(activeChat.memoriesWritten?.length ?? 0) > 0 && (
                <section className="lab-detail-section">
                  <h3>
                    <Brain size={16} /> Memory links (
                    {activeChat.memoriesWritten?.length ?? 0})
                  </h3>
                  <div className="lab-memory-list">
                    {activeChat.memoriesWritten?.map((item) => (
                      <article key={item.id} className="lab-memory-item">
                        <div className="lab-note-row">
                          <span className="lab-badge">
                            {item.scope} · {item.kind}
                          </span>
                          {item.agent !== undefined && (
                            <span className="lab-badge">{item.agent}</span>
                          )}
                          <span className="lab-muted lab-small">{item.id}</span>
                        </div>
                        <MarkdownText
                          text={item.text}
                          className="lab-markdown"
                        />
                        {item.refs !== undefined && item.refs.length > 0 && (
                          <p className="lab-muted lab-small">
                            Refs: {refsLabel(item.refs)}
                          </p>
                        )}
                      </article>
                    ))}
                  </div>
                </section>
              )}
              <details className="lab-details lab-detail-section">
                <summary>Audit trace ({activeChat.steps.length} steps)</summary>
                <div className="lab-trace-wrap">
                  <table className="lab-table lab-trace-table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Agent</th>
                        <th>Action</th>
                        <th>Tokens in/out</th>
                        <th>Cost</th>
                        <th>Latency</th>
                        <th>Refs / memory ids</th>
                        <th>Details</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeChat.steps.map(
                        (step: TraceStep, index: number) => (
                          <tr key={step.id}>
                            <td>{index + 1}</td>
                            <td>{step.agent}</td>
                            <td>
                              {step.action}
                              {step.usedInAnswer === true && (
                                <span className="lab-badge lab-badge-ok lab-badge-tiny">
                                  in answer
                                </span>
                              )}
                            </td>
                            <td>
                              {step.inputTokens > 0 || step.outputTokens > 0
                                ? `${step.inputTokens.toLocaleString()} / ${step.outputTokens.toLocaleString()}`
                                : "—"}
                            </td>
                            <td>
                              {step.costUsd !== undefined
                                ? formatUsd(step.costUsd)
                                : "—"}
                            </td>
                            <td>{formatMs(step.latencyMs)}</td>
                            <td>
                              {step.refs.length > 0 && (
                                <div>Refs: {refsLabel(step.refs)}</div>
                              )}
                              {step.memoryIds.length > 0 && (
                                <div className="lab-muted">
                                  Memory ids:{" "}
                                  {step.memoryIds
                                    .map((id) => id.slice(-8))
                                    .join(", ")}
                                </div>
                              )}
                            </td>
                            <td>
                              {step.detail}
                              {step.text !== undefined && step.text !== "" && (
                                <details>
                                  <summary>View step text</summary>
                                  <pre className="lab-pre lab-pre-small">
                                    {step.text}
                                  </pre>
                                </details>
                              )}
                            </td>
                          </tr>
                        ),
                      )}
                    </tbody>
                  </table>
                </div>
              </details>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
