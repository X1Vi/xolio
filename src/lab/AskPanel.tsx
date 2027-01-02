import {
  AlertTriangle,
  AtSign,
  BookOpen,
  Brain,
  Check,
  Copy,
  FileText,
  Globe,
  History,
  Info,
  Loader2,
  MessageSquare,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  X,
} from "./icons";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { runAgents, verifyAnswer, type AgentMode } from "../context/agents";
import { recordLearningEvent } from "../context/analytics";
import { runSelectedMcpTools } from "../context/mcp/ask";
import {
  normalizePublicMcpIds,
  publicMcpConnectorsForIds,
  type PublicMcpConnector,
} from "../context/mcp/catalog";
import {
  activeMcpMention,
  filterPublicMcpConnectors,
  highlightMcpText,
  removeMcpMention,
  type McpMentionToken,
} from "../context/mcp/mentions";
import {
  checkAnswerClaims,
  summarizeClaimChecks,
  type ClaimCheck,
  type ClaimVerdict,
} from "../context/claims";
import { draftResearchPlan } from "../context/deep";
import { XOLIO_LAB_FILE, type ChatRecord, writeDesktopFile } from "../context/desktopStore";
import { ensureSourceActive } from "../context/indexes";
import { createEngine, fetchLinkContextDoc } from "../context/service";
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
  ResearchPlan,
  RetrievedPassage,
  TraceStep,
} from "../context/types";
import { errorMessage } from "../context/util";
import { supportsWebSearch } from "../ai/providers";
import { validateConfig } from "../ai/settings";
import { MarkdownText } from "../components/MarkdownText";
import { AskContextHold } from "./AskContextHold";
import { AskOptionsModal } from "./AskOptionsModal";
import {
  buildRunHistory,
  clampClusterContextLimit,
  existingContextChatIds,
  historyFromChat,
  resolveContextChats,
} from "./chatContext";
import { CitationEvidenceModal } from "./CitationEvidenceModal";
import { citedPassageList, linkCitationsInMarkdown, parseCitationHref } from "./citations";
import { downloadText, formatDate, formatMs, isAbortError } from "./format";
import { loadLabUiState, saveLabUiState } from "./labUiState";
import { chatToMarkdown, markdownFilename } from "./markdownExport";
import type { LabPanelProps } from "./panelTypes";
import { generateFollowUpQuestions } from "./recommendations";
import { ResearchPlanModal } from "./ResearchPlanModal";

const MODE_LABELS: Readonly<Record<AgentMode, string>> = {
  team: "3-agent team · deep review",
  tutor: "Answer · direct",
  researcher: "Researcher only · evidence brief",
  examiner: "Examiner only · review & quiz",
  deep: "Deep research",
};

const STARTER_QUESTIONS: readonly string[] = [
  "Summarize the key ideas in my sources.",
  "Explain the main concept in my sources with a simple example.",
  "Write a short code example based on my sources.",
];

function refsLabel(refs: readonly { readonly label: string }[]): string {
  return refs.length === 0 ? "—" : refs.map((ref) => ref.label).join(", ");
}

function HighlightedMcpText({
  text,
  query,
}: {
  readonly text: string;
  readonly query: string;
}) {
  return (
    <>
      {highlightMcpText(text, query).map((segment, index) =>
        segment.match ? (
          <mark key={`${index}:${segment.text}`} className="lab-mcp-highlight">
            {segment.text}
          </mark>
        ) : (
          <span key={`${index}:${segment.text}`}>{segment.text}</span>
        ),
      )}
    </>
  );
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

const CLAIM_VERDICT_LABELS: Readonly<Record<ClaimVerdict, string>> = {
  supported: "Supported",
  partial: "Partial",
  unsupported: "Unsupported",
  no_citation: "No citation",
  not_applicable: "Not applicable",
  unchecked: "Unchecked",
};

function researchQueriesFromSteps(steps: readonly TraceStep[]): readonly string[] {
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
    onOpenPassage,
  } = props;
  const [initialUi] = useState(loadLabUiState);
  const [question, setQuestion] = useState(() => {
    try {
      return window.sessionStorage.getItem("xolio-lab-question-draft") ?? "";
    } catch {
      return "";
    }
  });
  const [mode, setMode] = useState<AgentMode>(initialUi.mode);
  const [engineOverride, setEngineOverride] = useState<EngineKind | null>(initialUi.engineOverride);
  const engineKind = engineOverride ?? contextConfig.engine;
  const [sessionId] = useState(initialUi.sessionId);
  const [selectedClusterIds, setSelectedClusterIds] = useState<readonly string[]>(
    initialUi.clusterIds,
  );
  const [contextChatIds, setContextChatIds] = useState<readonly string[]>(initialUi.contextChatIds);
  const [contextClusterOverride, setContextClusterOverrideState] = useState<
    readonly string[] | null
  >(initialUi.contextClusterIds);
  const [holdClusterContext, setHoldClusterContext] = useState(initialUi.holdClusterContext);
  const [clusterContextLimit, setClusterContextLimit] = useState(initialUi.clusterContextLimit);
  const [webSearch, setWebSearch] = useState(initialUi.webSearch);
  const [selectedMcpIds, setSelectedMcpIds] = useState<readonly string[]>(
    normalizePublicMcpIds(initialUi.mcpConnectorIds),
  );
  const [mention, setMention] = useState<McpMentionToken | null>(null);
  const [mentionActiveIndex, setMentionActiveIndex] = useState(0);
  const [dismissedMentionKey, setDismissedMentionKey] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);
  const [streamingAnswer, setStreamingAnswer] = useState("");
  const [slowHint, setSlowHint] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [checkingClaims, setCheckingClaims] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [pendingPlan, setPendingPlan] = useState<{
    readonly question: string;
    readonly plan: ResearchPlan;
  } | null>(null);
  const [generatingRecommendations, setGeneratingRecommendations] = useState(false);
  const [savingMarkdown, setSavingMarkdown] = useState(false);
  const [liveLog, setLiveLog] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [errorTone, setErrorTone] = useState<"error" | "info">("error");
  const [failedQuestion, setFailedQuestion] = useState<string | null>(null);
  const [auditOpen, setAuditOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [evidenceNumber, setEvidenceNumber] = useState<number | null>(null);
  const [chatSearch, setChatSearch] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  const historyRef = useRef<readonly ChatTurn[]>([]);
  const questionInputRef = useRef<HTMLTextAreaElement | null>(null);
  const mentionCaretRef = useRef<number | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const activeChat: ChatRecord | null =
    lastChatId === null ? null : (chats.find((chat) => chat.id === lastChatId) ?? null);
  const sortedChats = [...chats].sort((a, b) => b.createdAt - a.createdAt);
  const normalizedChatSearch = chatSearch.trim().toLowerCase();
  const filteredChats =
    normalizedChatSearch === ""
      ? sortedChats
      : sortedChats.filter((chat) => {
          const clusterNames = (chat.clusterIds ?? [])
            .map((id) => clusters.find((cluster) => cluster.id === id)?.name ?? "")
            .join(" ");
          return `${chat.question} ${chat.answer} ${chat.mode} ${clusterNames}`
            .toLowerCase()
            .includes(normalizedChatSearch);
        });
  const configIssue = validateConfig(aiForRequests);
  const configReady = configIssue === null;
  const startersDisabled = running || planning || !configReady;
  const sourceCount = summaries.length;
  const webSearchAvailable = supportsWebSearch(aiForRequests);
  const contextResolution = useMemo(
    () =>
      resolveContextChats({
        chats,
        activeChatId: activeChat?.id ?? null,
        manualChatIds: contextChatIds,
        focusClusterIds: selectedClusterIds,
        contextClusterOverride,
        holdClusterContext,
        limit: clusterContextLimit,
      }),
    [
      activeChat?.id,
      chats,
      clusterContextLimit,
      contextChatIds,
      contextClusterOverride,
      holdClusterContext,
      selectedClusterIds,
    ],
  );
  const autoContextChats = contextResolution.autoChats;
  const autoContextChatIds = useMemo(
    () => autoContextChats.map((chat) => chat.id),
    [autoContextChats],
  );
  const autoContextChatSet = new Set(autoContextChatIds);
  const effectiveContextChats = contextResolution.chats;
  const selectedContextChats = existingContextChatIds(contextChatIds, chats)
    .map((id) => chats.find((chat) => chat.id === id))
    .filter((chat): chat is ChatRecord => chat !== undefined);
  const selectedContextChatSet = new Set(selectedContextChats.map((chat) => chat.id));
  const activeChatInContext = activeChat !== null && selectedContextChatSet.has(activeChat.id);
  const selectedClusters = useMemo(
    () => clusters.filter((cluster) => selectedClusterIds.includes(cluster.id)),
    [clusters, selectedClusterIds],
  );
  const selectedClusterSourceIds = useMemo(
    () => [...new Set(selectedClusters.flatMap((cluster) => cluster.sourceIds))],
    [selectedClusters],
  );
  const mekoMissing =
    contextConfig.mekoApiKey.trim() === "" || contextConfig.mekoDatapackId.trim() === "";
  const selectedMcpConnectors = useMemo(
    () => publicMcpConnectorsForIds(selectedMcpIds),
    [selectedMcpIds],
  );
  const mentionKey =
    mention === null ? null : `${String(mention.start)}:${String(mention.end)}:${mention.query}`;
  const mentionOpen = mention !== null && dismissedMentionKey !== mentionKey;
  const mentionMatches = mention === null ? [] : filterPublicMcpConnectors(mention.query);
  const activeMentionIndex =
    mentionMatches.length === 0
      ? -1
      : Math.min(Math.max(mentionActiveIndex, 0), mentionMatches.length - 1);
  const activeMention = activeMentionIndex >= 0 ? mentionMatches[activeMentionIndex] : undefined;
  const displayedMcpConnectors = publicMcpConnectorsForIds(
    activeChat?.mcpConnectorIds ?? (pendingQuestion !== null ? selectedMcpIds : []),
  );

  useEffect(() => {
    saveLabUiState({
      mode,
      engineOverride,
      webSearch,
      holdClusterContext,
      clusterContextLimit,
      mcpConnectorIds: selectedMcpIds,
    });
  }, [
    mode,
    engineOverride,
    webSearch,
    holdClusterContext,
    clusterContextLimit,
    selectedMcpIds,
  ]);

  useEffect(() => {
    if (mentionCaretRef.current === null) return;
    const caret = mentionCaretRef.current;
    mentionCaretRef.current = null;
    const input = questionInputRef.current;
    if (input !== null) {
      input.focus();
      input.setSelectionRange(caret, caret);
    }
  }, [question]);

  useEffect(() => {
    try {
      if (question === "") window.sessionStorage.removeItem("xolio-lab-question-draft");
      else window.sessionStorage.setItem("xolio-lab-question-draft", question);
    } catch {
      // Draft persistence is a convenience; typing still works without storage.
    }
  }, [question]);

  const workInFlight =
    running || planning || verifying || checkingClaims || generatingRecommendations;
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

  useEffect(() => {
    setEvidenceNumber(null);
  }, [lastChatId]);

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
  }, [lastChatId, pendingQuestion, running, activeChat?.recommendations, streamingAnswer]);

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

  useEffect(() => {
    if (!historyOpen) return;
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setHistoryOpen(false);
    };
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("keydown", handleKey);
    };
  }, [historyOpen]);

  const handleNewChat = useCallback((): void => {
    if (running) return;
    historyRef.current = [];
    setStreamingAnswer("");
    setLastChatId(null);
    setQuestion("");
    setError(null);
    setErrorTone("error");
    setFailedQuestion(null);
    setPendingQuestion(null);
    setAuditOpen(false);
    setHistoryOpen(false);
    setEvidenceNumber(null);
    setMention(null);
    setDismissedMentionKey(null);
  }, [running, setLastChatId]);

  const syncMentionFromTextarea = useCallback((element: HTMLTextAreaElement): void => {
    const next = activeMcpMention(element.value, element.selectionStart);
    setMention(next);
    setMentionActiveIndex(0);
    if (next === null) setDismissedMentionKey(null);
  }, []);

  const selectMcpMention = useCallback(
    (connector: PublicMcpConnector): void => {
      setSelectedMcpIds((previous) => normalizePublicMcpIds([...previous, connector.id]));
      if (mention !== null) {
        const removed = removeMcpMention(question, mention);
        mentionCaretRef.current = removed.caret;
        setQuestion(removed.text);
      }
      setMention(null);
      setMentionActiveIndex(0);
      setDismissedMentionKey(null);
    },
    [mention, question],
  );

  const toggleMcpConnector = useCallback((connectorId: string): void => {
    setSelectedMcpIds((previous) =>
      previous.includes(connectorId)
        ? previous.filter((id) => id !== connectorId)
        : normalizePublicMcpIds([...previous, connectorId]),
    );
  }, []);

  const removeMcpConnector = useCallback((connectorId: string): void => {
    setSelectedMcpIds((previous) => previous.filter((id) => id !== connectorId));
  }, []);

  const clearMcpConnectors = useCallback((): void => {
    setSelectedMcpIds([]);
  }, []);

  const toggleCluster = useCallback((clusterId: string): void => {
    setSelectedClusterIds((previous) => {
      const next = previous.includes(clusterId)
        ? previous.filter((id) => id !== clusterId)
        : [...previous, clusterId];
      saveLabUiState({ clusterIds: next });
      return next;
    });
  }, []);

  const clearClusters = useCallback((): void => {
    setSelectedClusterIds([]);
    saveLabUiState({ clusterIds: [] });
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

  const toggleHoldClusterContext = useCallback((enabled: boolean): void => {
    setHoldClusterContext(enabled);
    saveLabUiState({ holdClusterContext: enabled });
  }, []);

  const changeClusterContextLimit = useCallback((limit: number): void => {
    const next = clampClusterContextLimit(limit);
    setClusterContextLimit(next);
    saveLabUiState({ clusterContextLimit: next });
  }, []);

  const setContextClusterOverride = useCallback(
    (next: readonly string[] | null): void => {
      setContextClusterOverrideState(next);
      saveLabUiState({ contextClusterIds: next });
    },
    [],
  );

  const followFocusClustersForContext = useCallback((): void => {
    setContextClusterOverride(null);
  }, [setContextClusterOverride]);

  const chooseContextClusters = useCallback((): void => {
    setContextClusterOverride([...selectedClusterIds]);
  }, [selectedClusterIds, setContextClusterOverride]);

  const toggleContextCluster = useCallback(
    (clusterId: string): void => {
      setContextClusterOverrideState((previous) => {
        const base = previous ?? selectedClusterIds;
        const next = base.includes(clusterId)
          ? base.filter((id) => id !== clusterId)
          : [...base, clusterId];
        saveLabUiState({ contextClusterIds: next });
        return next;
      });
    },
    [selectedClusterIds],
  );

  const clearContextClusters = useCallback((): void => {
    setContextClusterOverride([]);
  }, [setContextClusterOverride]);

  const openSavedChat = useCallback(
    (chat: ChatRecord): void => {
      historyRef.current = historyFromChat(chat);
      setStreamingAnswer("");
      setLastChatId(chat.id);
      setError(null);
      setErrorTone("error");
      setAuditOpen(false);
      setHistoryOpen(false);
      setMention(null);
      setDismissedMentionKey(null);
      const ids = chat.clusterIds ?? [];
      const savedMcpIds = normalizePublicMcpIds(chat.mcpConnectorIds ?? []);
      setMode(chat.mode);
      setEngineOverride(chat.engine);
      setSelectedClusterIds(ids);
      setWebSearch(chat.webSearch ?? false);
      setSelectedMcpIds(savedMcpIds);
      setFailedQuestion(null);
      setEvidenceNumber(null);
      saveLabUiState({
        mode: chat.mode,
        engineOverride: chat.engine,
        clusterIds: ids,
        webSearch: chat.webSearch ?? false,
        mcpConnectorIds: savedMcpIds,
      });
    },
    [setLastChatId],
  );

  const handleRun = useCallback(
    async (
      questionOverride?: string,
      modeOverride?: AgentMode,
      researchPlan?: ResearchPlan,
    ): Promise<void> => {
      const asked = (questionOverride ?? question).trim();
      if (asked === "") {
        notify("Type a question first.", "error");
        return;
      }
      if (running || planning) return;
      if (configIssue !== null) {
        setErrorTone("error");
        setError(configIssue);
        notify(configIssue, "error");
        return;
      }
      const runClusters = clusters.filter((cluster) => selectedClusterIds.includes(cluster.id));
      const clusterSourceIds = [...new Set(runClusters.flatMap((cluster) => cluster.sourceIds))];
      if (runClusters.length > 0 && clusterSourceIds.length === 0) {
        setErrorTone("error");
        setError(
          "The selected concept clusters have no files assigned yet. Add files in Sources or deselect the clusters.",
        );
        return;
      }
      const contextForRun = resolveContextChats({
        chats,
        activeChatId: activeChat?.id ?? null,
        manualChatIds: contextChatIds,
        focusClusterIds: selectedClusterIds,
        contextClusterOverride,
        holdClusterContext,
        limit: clusterContextLimit,
      });
      const contextChats = contextForRun.chats.filter((chat) => chat.id !== activeChat?.id);
      const threadHistory = historyRef.current.slice(-6);
      const runHistory = buildRunHistory({ contextChats, threadHistory });
      const runMode = modeOverride ?? mode;
      const runMcpIds = normalizePublicMcpIds(selectedMcpIds);
      if (runMode === "deep" && researchPlan === undefined) {
        setPlanning(true);
        setQuestion(asked);
        setMention(null);
        setDismissedMentionKey(null);
        setError(null);
        setErrorTone("error");
        try {
          const plan = await draftResearchPlan({
            question: asked,
            history: runHistory,
            aiConfig: aiForRequests,
            engineKind,
          });
          setPendingPlan({ question: asked, plan });
        } catch (cause) {
          if (isAbortError(cause)) {
            setErrorTone("info");
            setError("Research planning cancelled.");
          } else {
            setErrorTone("error");
            setError(errorMessage(cause, "Could not draft a research plan."));
          }
        } finally {
          setPlanning(false);
        }
        return;
      }
      const detectedUrls = extractUrls(asked);
      if (detectedUrls.length > 0) {
        const confirmed = window.confirm(
          `This question contains ${detectedUrls.length === 1 ? "a link" : `${detectedUrls.length} links`}. Add ${detectedUrls.length === 1 ? "it" : "them"} as source${detectedUrls.length === 1 ? "" : "s"} for this run?\n\n${detectedUrls.join("\n")}`,
        );
        if (!confirmed) return;
      }
      setQuestion("");
      setMention(null);
      setDismissedMentionKey(null);
      setPendingQuestion(asked);
      setStreamingAnswer("");
      setSlowHint(false);
      setError(null);
      setErrorTone("error");
      setFailedQuestion(null);
      setLastChatId(null);
      setAuditOpen(false);
      setEvidenceNumber(null);
      setRunning(true);
      setLiveLog([]);
      const slowTimer = window.setTimeout(() => {
        setSlowHint(true);
      }, 12_000);
      const controller = new AbortController();
      abortRef.current = controller;
      let mcpFailureNotes: string[] = [];
      try {
        const urls = detectedUrls;
        let questionForRun = asked;
        if (urls.length > 0) {
          const existingDocs = await listDocs();
          for (const url of urls) {
            const existing = existingDocs.find((doc) => doc.url === url);
            if (existing !== undefined) {
              ensureSourceActive(existing.id);
              continue;
            }
            setLiveLog((previous) => [...previous.slice(-40), `Fetching link: ${url}`]);
            const result = await fetchLinkContextDoc(url, {
              signal: controller.signal,
              onProgress: (progress) => {
                setLiveLog((previous) => [...previous.slice(-40), `${url}: ${progress.message}`]);
              },
            });
            ensureSourceActive(result.index.sourceId);
            await refreshSources();
          }
          questionForRun = asked.replace(URL_PATTERN, " ").replace(/\s+/g, " ").trim();
          if (questionForRun === "") questionForRun = "Summarize the linked content.";
        }
        let mcpPassages: readonly RetrievedPassage[] = [];
        let mcpSteps: readonly TraceStep[] = [];
        if (runMcpIds.length > 0) {
          const mcpOutcome = await runSelectedMcpTools({
            connectorIds: runMcpIds,
            question: questionForRun,
            contextText: [asked, ...runHistory.slice(-4).map((turn) => turn.content)].join(
              '\n',
            ),
            engineKind,
            signal: controller.signal,
            onProgress: (message) => {
              setLiveLog((previous) => [...previous.slice(-40), message]);
            },
          });
          mcpPassages = mcpOutcome.passages;
          mcpSteps = mcpOutcome.steps;
          mcpFailureNotes = mcpOutcome.steps
            .filter((step) => step.usedInAnswer === false)
            .map((step) => step.detail ?? 'MCP connector skipped.');
        }
        const engine = createEngine({ ...contextConfig, engine: engineKind });
        const runSessionId = sessionId.trim() === "" ? "lab-session" : sessionId.trim();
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
          ...(mcpPassages.length > 0 ? { mcpPassages } : {}),
          ...(mcpSteps.length > 0 ? { mcpSteps } : {}),
          ...(runHistory.length > 0 ? { history: runHistory } : {}),
          ...(researchPlan !== undefined ? { researchPlan } : {}),
          onAnswerText: (text) => {
            setStreamingAnswer(text);
          },
          onProgress: (message) => {
            setLiveLog((previous) => [...previous.slice(-40), message]);
          },
          signal: controller.signal,
        });
        let claimChecks: readonly ClaimCheck[] | undefined;
        let finalSteps: readonly TraceStep[] = outcome.steps;
        let finalTotals = outcome.totals;
        if (
          (runMode === "deep" || runMode === "team") &&
          outcome.answer.trim() !== "" &&
          outcome.passages.length > 0
        ) {
          setLiveLog((previous) => [
            ...previous.slice(-40),
            "Checking claims against cited passages…",
          ]);
          try {
            const checked = await checkAnswerClaims({
              question: questionForRun,
              answer: outcome.answer,
              passages: outcome.passages,
              aiConfig: aiForRequests,
              engineKind: engine.kind,
              signal: controller.signal,
            });
            if (checked.checks.some((check) => check.verdict !== "not_applicable")) {
              claimChecks = checked.checks;
              if (checked.step !== undefined) {
                finalSteps = [...outcome.steps, checked.step];
                finalTotals = sumTotals([outcome.totals, totalsFromSteps([checked.step])]);
              }
            }
          } catch (cause) {
            if (!isAbortError(cause)) {
              setLiveLog((previous) => [
                ...previous.slice(-40),
                `Claim check skipped: ${errorMessage(cause)}`,
              ]);
            }
          }
        }
        const chat: ChatRecord = {
          ...outcome,
          steps: finalSteps,
          totals: finalTotals,
          ...(claimChecks !== undefined ? { claimChecks } : {}),
          question: asked,
          id: `chat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
          createdAt: Date.now(),
          sessionId: runSessionId,
          mode: runMode,
          useMemory: false,
          sourceIds: summaries.map((summary) => summary.sourceId),
          clusterIds: runClusters.map((cluster) => cluster.id),
          webSearch: webSearch && webSearchAvailable,
          ...(runMcpIds.length > 0 ? { mcpConnectorIds: runMcpIds } : {}),
          ...(threadHistory.length > 0 ? { history: threadHistory } : {}),
          ...(contextForRun.chats.length > 0
            ? { contextChatIds: contextForRun.chats.map((chat) => chat.id) }
            : {}),
          ...(contextForRun.contextClusterIds.length > 0
            ? { contextClusterIds: contextForRun.contextClusterIds }
            : {}),
        };
        const nextHistory: ChatTurn[] = [
          ...threadHistory,
          { role: "user", content: asked },
          { role: "assistant", content: outcome.answer },
        ];
        historyRef.current = nextHistory.slice(-6);
        appendChat(chat);
        void recordLearningEvent({
          type: "question_asked",
          mode: runMode,
          ...(runClusters.length > 0
            ? {
                clusterIds: runClusters.map((cluster) => cluster.id),
                clusterNames: runClusters.map((cluster) => cluster.name),
              }
            : {}),
        });
        setLastChatId(chat.id);
        setFailedQuestion(null);
        setPendingQuestion(null);
        setStreamingAnswer("");
        notify(
          desktop.connected
            ? "Answer saved to this chat and the Desktop file."
            : "Answer saved in this browser. Connect a Desktop folder to also save it on your Desktop.",
          "success",
        );
        if (mcpFailureNotes.length > 0) {
          setErrorTone("info");
          setError(`Some public MCP connectors were skipped: ${mcpFailureNotes.join(" · ")}`);
        }
      } catch (cause) {
        setQuestion(asked);
        setFailedQuestion(asked);
        if (isAbortError(cause)) {
          setErrorTone("info");
          setError("Request cancelled. Your question is back in the box.");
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
      clusterContextLimit,
      contextChatIds,
      contextClusterOverride,
      contextConfig,
      desktop.connected,
      holdClusterContext,
      engineKind,
      mode,
      notify,
      planning,
      question,
      refreshSources,
      running,
      selectedClusterIds,
      selectedMcpIds,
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

  const runClaimCheck = useCallback(async (): Promise<void> => {
    if (activeChat === null || checkingClaims || running) return;
    if (configIssue !== null) {
      setErrorTone("error");
      setError(configIssue);
      return;
    }
    if (activeChat.passages.length === 0) {
      notify("No retrieved passages are saved for this answer to check against.", "info");
      return;
    }
    setCheckingClaims(true);
    setError(null);
    setErrorTone("error");
    const controller = new AbortController();
    try {
      const result = await checkAnswerClaims({
        question: activeChat.question,
        answer: activeChat.answer,
        passages: activeChat.passages,
        aiConfig: aiForRequests,
        engineKind: activeChat.engine,
        signal: controller.signal,
      });
      const reviewable = result.checks.filter((check) => check.verdict !== "not_applicable");
      if (reviewable.length === 0) {
        notify("No source-grounded claims with citations were found to check.", "info");
        return;
      }
      const updated: ChatRecord = {
        ...activeChat,
        claimChecks: result.checks,
        ...(result.step !== undefined
          ? {
              steps: [...activeChat.steps, result.step],
              totals: sumTotals([activeChat.totals, totalsFromSteps([result.step])]),
            }
          : {}),
      };
      updateChat(updated);
      if (result.summary.needReview === 0) {
        notify(
          `Claim check: ${result.summary.supported} supported, ${result.summary.needReview} needing review.`,
          "success",
        );
      } else {
        notify(
          `Claim check: ${result.summary.supported} supported, ${result.summary.needReview} need review.`,
          "info",
        );
      }
    } catch (cause) {
      if (isAbortError(cause)) {
        setErrorTone("info");
        setError("Claim check cancelled.");
      } else {
        setErrorTone("error");
        setError(errorMessage(cause, "Could not check claims for this answer."));
      }
    } finally {
      setCheckingClaims(false);
    }
  }, [activeChat, aiForRequests, checkingClaims, configIssue, notify, running, updateChat]);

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
      const result = await generateFollowUpQuestions(aiForRequests, activeChat, controller.signal);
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
        setError(errorMessage(cause, "Could not generate follow-up questions."));
      }
    } finally {
      setGeneratingRecommendations(false);
      abortRef.current = null;
    }
  }, [activeChat, aiForRequests, configIssue, generatingRecommendations, notify, updateChat]);

  const saveMarkdown = useCallback(async (): Promise<void> => {
    if (activeChat === null) return;
    const filename = markdownFilename(activeChat);
    const markdown = chatToMarkdown(activeChat);
    setSavingMarkdown(true);
    try {
      let writtenName: string | null = null;
      if (desktop.connected) {
        writtenName = await writeDesktopFile(filename, markdown);
      }
      if (writtenName === null) downloadText(filename, markdown, "text/markdown;charset=utf-8");
      notify(
        writtenName !== null
          ? `Exported “${writtenName}” to your Desktop folder. It was not added to your sources.`
          : `Exported “${filename}” and downloaded it. It was not added to your sources.`,
        "success",
      );
    } catch (cause) {
      notify(errorMessage(cause, "Could not export the Markdown document."), "error");
    } finally {
      setSavingMarkdown(false);
    }
  }, [activeChat, desktop.connected, notify]);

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

  const handleAnswerClick = useCallback(
    (event: MouseEvent<HTMLDivElement>): void => {
      if (activeChat === null) return;
      const target = event.target instanceof Element ? event.target : null;
      const anchor = target?.closest<HTMLAnchorElement>('a[href^="#xolio-cite-"]');
      if (anchor === null || anchor === undefined) return;
      const number = parseCitationHref(anchor.getAttribute("href") ?? undefined);
      if (number === null) return;
      const passage = activeChat.passages[number - 1];
      if (passage === undefined) return;
      event.preventDefault();
      setEvidenceNumber(number);
    },
    [activeChat],
  );

  const audit =
    activeChat !== null
      ? auditCitations(activeChat.answer, activeChat.steps, activeChat.passages)
      : null;
  const citedPassages =
    activeChat !== null ? citedPassageList(activeChat.answer, activeChat.passages) : [];
  const linkedAnswer = useMemo(
    () => (activeChat === null ? "" : linkCitationsInMarkdown(activeChat.answer)),
    [activeChat],
  );
  const evidencePassage =
    activeChat !== null && evidenceNumber !== null
      ? (activeChat.passages[evidenceNumber - 1] ?? null)
      : null;
  const evidenceIsMcp = evidencePassage?.ref.sourceId.startsWith('mcp:') ?? false;
  const quoteAudit =
    activeChat !== null
      ? (activeChat.quoteAudit ??
        auditQuotes(
          activeChat.answer,
          activeChat.passages.map((passage) => passage.text),
        ))
      : null;
  const unverifiedQuotes = quoteAudit?.entries.filter((entry) => !entry.verified) ?? [];
  const claimChecks = activeChat?.claimChecks ?? [];
  const claimSummary = summarizeClaimChecks(claimChecks);
  const reviewableClaims = claimChecks.filter((check) => check.verdict !== "not_applicable");
  const deepMode = activeChat?.mode === "deep";
  const researchQueries = activeChat !== null ? researchQueriesFromSteps(activeChat.steps) : [];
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
        <div
          className={`lab-chat-history-backdrop ${historyOpen ? "is-open" : ""}`}
          aria-hidden="true"
          onClick={() => {
            setHistoryOpen(false);
          }}
        />
        <aside
          className={`lab-chat-sidebar ${historyOpen ? "is-open" : ""}`}
          aria-label="Chat history"
        >
          <div className="lab-chat-sidebar-head">
            <div className="lab-chat-sidebar-title">
              <MessageSquare size={16} /> Chats
              <button
                type="button"
                className="lab-chat-sidebar-close"
                aria-label="Close chat history"
                onClick={() => {
                  setHistoryOpen(false);
                }}
              >
                <X size={16} />
              </button>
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
              <p className="lab-chat-history-empty">No chats match “{chatSearch.trim()}”.</p>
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
                  <span className="lab-chat-history-title">{chat.question}</span>
                  <span className="lab-chat-history-meta">
                    {formatDate(chat.createdAt)} · {chat.engine === "native" ? "Native" : "Meko"}
                    {autoContextChatSet.has(chat.id)
                      ? " · auto context"
                      : selectedContextChatSet.has(chat.id)
                        ? " · in context"
                        : ""}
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
                <span className="lab-chat-save-local">Local backup in this browser is on</span>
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
                Desktop folders need Chrome or Edge; chats are still saved in this browser.
              </span>
            )}
            <span className="lab-muted lab-small lab-chat-sidebar-count">
              {sourceCount} indexed source{sourceCount === 1 ? "" : "s"}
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
                <button
                  type="button"
                  className="lab-chip lab-chip-button"
                  title="Change clusters, answer mode, engine, and web search"
                  onClick={() => {
                    setOptionsOpen(true);
                  }}
                >
                  {selectedClusters.length > 0
                    ? `${selectedClusters.length} cluster${selectedClusters.length === 1 ? "" : "s"} · ${selectedClusterSourceIds.length} file${selectedClusterSourceIds.length === 1 ? "" : "s"}`
                    : "All active sources"}
                </button>
                {activeChat?.webSearch === true && (
                  <span className="lab-chip lab-chip-web-search">
                    <Search size={12} /> Web search
                  </span>
                )}
                {effectiveContextChats.length > 0 && (
                  <span className="lab-chip lab-chip-context">
                    <History size={12} /> {effectiveContextChats.length} previous chat
                    {effectiveContextChats.length === 1 ? "" : "s"} as context
                    {autoContextChats.length > 0 ? ` (${autoContextChats.length} auto)` : ""}
                  </span>
                )}
              </div>
            </div>
            <div className="lab-chat-header-actions">
              <button
                type="button"
                className="lab-btn lab-btn-small lab-chat-history-toggle"
                aria-label="Open chat history"
                aria-expanded={historyOpen}
                onClick={() => {
                  setHistoryOpen(true);
                }}
              >
                <MessageSquare size={14} /> Chats
              </button>
              <button
                type="button"
                className="lab-btn lab-btn-small lab-ask-options-btn"
                aria-label="Open Ask options"
                aria-haspopup="dialog"
                aria-expanded={optionsOpen}
                onClick={() => {
                  setOptionsOpen(true);
                }}
              >
                <SlidersHorizontal size={14} /> Options
              </button>
              {activeChat !== null && (
                <button
                  type="button"
                  className="lab-btn lab-btn-small"
                  onClick={() => { setAuditOpen(true); }}
                >
                  <Info size={14} /> Context &amp; audit
                </button>
              )}
            </div>
          </header>

          <div className="lab-chat-scroll" ref={scrollRef}>
            {configIssue !== null && (
              <div className="lab-alert lab-alert-warn">
                <AlertTriangle size={15} /> {configIssue}{" "}
                <button type="button" className="lab-link-btn" onClick={() => { goTab("settings"); }}>
                  Open Settings
                </button>
              </div>
            )}
            {engineKind === "meko" && mekoMissing && (
              <div className="lab-alert lab-alert-warn">
                <AlertTriangle size={15} /> Meko needs an API key and a datapack.{" "}
                <button type="button" className="lab-link-btn" onClick={() => { goTab("settings"); }}>
                  Connect in Settings
                </button>
              </div>
            )}
            {sourceCount === 0 && (
              <div className="lab-alert lab-alert-info">
                <Info size={15} /> No sources are indexed yet.{" "}
                <button type="button" className="lab-link-btn" onClick={() => { goTab("sources"); }}>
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
                  {desktop.needsPermission ? "Grant permission" : "Choose folder"}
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
                  Ask a question about your active books and Markdown sources, or request code and
                  explanations. Chats are kept in the sidebar and saved with your Desktop file.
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
                  {displayedMcpConnectors.length > 0 && (
                    <div className="lab-chat-user-mcp-row" aria-label="MCP connectors used">
                      <span className="lab-chat-user-mcp-label">
                        <AtSign size={11} /> MCP
                      </span>
                      {displayedMcpConnectors.map((connector) => (
                        <span key={connector.id} className="lab-chip lab-chat-user-mcp">
                          {connector.name}
                        </span>
                      ))}
                    </div>
                  )}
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
                        {streamingAnswer !== "" ? "Writing answer" : "Agents are working"}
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
                      <pre className="lab-pre lab-pre-small">{liveLog.join("\n")}</pre>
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
                      <button type="button" className="lab-btn lab-btn-small" onClick={copyAnswer}>
                        <Copy size={13} /> Copy
                      </button>
                      <button
                        type="button"
                        className={`lab-btn lab-btn-small ${
                          activeChatInContext ? "lab-btn-primary" : ""
                        }`}
                        aria-pressed={activeChatInContext}
                        title="Include this chat's question and answer as context for future questions"
                        onClick={() => { toggleContextChat(activeChat.id); }}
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
                      {activeChat.mode !== "examiner" && activeChat.answer.trim() !== "" && (
                        <button
                          type="button"
                          className="lab-btn lab-btn-small"
                          disabled={running || verifying || configIssue !== null}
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
                      {activeChat.answer.trim() !== "" && activeChat.passages.length > 0 && (
                        <button
                          type="button"
                          className="lab-btn lab-btn-small"
                          disabled={running || checkingClaims || configIssue !== null}
                          onClick={() => {
                            void runClaimCheck();
                          }}
                        >
                          {checkingClaims ? (
                            <Loader2 size={13} className="lab-spin" />
                          ) : (
                            <Info size={13} />
                          )}
                          {checkingClaims
                            ? "Checking claims…"
                            : activeChat.claimChecks !== undefined
                              ? "Re-check claims"
                              : "Check claims"}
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
                        {savingMarkdown ? "Exporting…" : "Export .md"}
                      </button>
                    </div>
                  </div>
                  <div className="lab-answer-body" onClick={handleAnswerClick}>
                    <MarkdownText
                      text={linkedAnswer !== "" ? linkedAnswer : "(no answer text)"}
                      className="lab-chat-markdown ai-answer lab-markdown"
                    />
                  </div>
                  {activeChat.review !== undefined && (
                    <div
                      className={`lab-review-badge ${
                        activeChat.review.issues.length > 0 && !activeChat.review.revised
                          ? "is-warn"
                          : "is-ok"
                      }`}
                    >
                      {reviewBadgeLabel(activeChat.review)}
                    </div>
                  )}
                  {activeChat.initialAnswer !== undefined &&
                    activeChat.initialAnswer !== activeChat.answer && (
                      <details className="lab-chat-revision">
                        <summary>Original answer before Examiner revision</summary>
                        <div className="lab-answer-body" onClick={handleAnswerClick}>
                          <MarkdownText
                            text={linkCitationsInMarkdown(activeChat.initialAnswer)}
                            className="lab-markdown"
                          />
                        </div>
                      </details>
                    )}
                  {deepMode && researchQueries.length > 0 && (
                    <p className="lab-muted lab-small">
                      Plan queries: {researchQueries.join(" · ")}
                    </p>
                  )}
                  {quoteAudit !== null && quoteAudit.total > 0 && (
                    <div
                      className={`lab-quote-audit ${
                        quoteAudit.unverified > 0 ? "is-warn" : "is-ok"
                      }`}
                    >
                      <span>
                        Quote check: {quoteAudit.verified}/{quoteAudit.total} quoted{" "}
                        {quoteAudit.total === 1 ? "span" : "spans"} found in the retrieved sources.
                      </span>
                      {unverifiedQuotes.length > 0 && (
                        <details>
                          <summary>
                            {unverifiedQuotes.length} quote
                            {unverifiedQuotes.length === 1 ? "" : "s"} not found — review
                          </summary>
                          <ul>
                            {unverifiedQuotes.map((entry, index) => (
                              <li key={`${index}:${entry.quote}`}>“{entry.quote}”</li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </div>
                  )}
                  {claimChecks.length > 0 && (
                    <div
                      className={`lab-claim-check ${claimSummary.needReview > 0 ? "is-warn" : "is-ok"}`}
                    >
                      <div className="lab-claim-check-head">
                        <div className="lab-claim-check-title">
                          <strong>Claim check</strong>{" "}
                          <span className="lab-muted lab-small">AI citation check · not proof</span>
                        </div>
                        <div className="lab-claim-counts">
                          <span className="lab-claim-count is-supported">
                            {claimSummary.supported} supported
                          </span>
                          {claimSummary.partial > 0 && (
                            <span className="lab-claim-count is-partial">
                              {claimSummary.partial} partial
                            </span>
                          )}
                          {claimSummary.unsupported > 0 && (
                            <span className="lab-claim-count is-unsupported">
                              {claimSummary.unsupported} unsupported
                            </span>
                          )}
                          {claimSummary.noCitation > 0 && (
                            <span className="lab-claim-count is-no-citation">
                              {claimSummary.noCitation} no citation
                            </span>
                          )}
                          {claimSummary.unchecked > 0 && (
                            <span className="lab-claim-count is-unchecked">
                              {claimSummary.unchecked} unchecked
                            </span>
                          )}
                        </div>
                      </div>
                      <details open={claimSummary.needReview > 0}>
                        <summary>
                          {claimSummary.needReview > 0
                            ? `${claimSummary.needReview} claim${claimSummary.needReview === 1 ? "" : "s"} need review`
                            : `${reviewableClaims.length} reviewed claim${reviewableClaims.length === 1 ? "" : "s"}`}
                        </summary>
                        <ul className="lab-claim-list">
                          {reviewableClaims.map((check) => (
                            <li key={check.id} className={`lab-claim-item is-${check.verdict}`}>
                              <span className="lab-claim-verdict">
                                {CLAIM_VERDICT_LABELS[check.verdict]}
                              </span>
                              <div className="lab-claim-copy">
                                <p>{check.claim}</p>
                                {check.note !== undefined && check.note !== "" && (
                                  <span className="lab-claim-note">{check.note}</span>
                                )}
                                {check.citations.length > 0 && (
                                  <div className="lab-claim-cites">
                                    {check.citations.map((number) => {
                                      const passage = activeChat.passages[number - 1];
                                      return passage !== undefined ? (
                                        <button
                                          key={number}
                                          type="button"
                                          className="lab-claim-cite"
                                          onClick={() => { setEvidenceNumber(number); }}
                                        >
                                          [{number}]
                                        </button>
                                      ) : (
                                        <span key={number} className="lab-claim-cite is-missing">
                                          [{number}]
                                        </span>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            </li>
                          ))}
                        </ul>
                      </details>
                    </div>
                  )}
                  {citedPassages.length > 0 && (
                    <div className="lab-chat-sources" aria-label="Sources used">
                      <span className="lab-chat-sources-title">Sources</span>
                      <ol>
                        {citedPassages.map(({ number, passage }) => (
                          <li key={number}>
                            <button
                              type="button"
                              className="lab-chat-source-btn"
                              onClick={() => { setEvidenceNumber(number); }}
                            >
                              <span className="lab-chat-source-num">[{number}]</span>{" "}
                              <span className="lab-chat-source-title">
                                {passage.ref.sourceTitle}
                              </span>{" "}
                              <span className="lab-muted lab-small">{passage.ref.label}</span>
                            </button>
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}
                  {(examVisible || evidenceVisible || (deepMode && researchQueries.length > 0)) && (
                    <details className="lab-chat-details">
                      <summary>
                        {deepMode ? "Research dossier & trail" : "Review & evidence"}
                      </summary>
                      {examVisible && (
                        <>
                          <h4>Examiner review</h4>
                          <MarkdownText text={activeChat.exam ?? ""} className="lab-markdown" />
                        </>
                      )}
                      {evidenceVisible && (
                        <>
                          <h4>{deepMode ? "Research dossier" : "Researcher evidence"}</h4>
                          <MarkdownText text={activeChat.evidence} className="lab-markdown" />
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
                            {activeChat.passages.length === 1 ? "" : "s"} examined across{" "}
                            {
                              new Set(activeChat.passages.map((passage) => passage.ref.sourceId))
                                .size
                            }{" "}
                            source
                            {new Set(activeChat.passages.map((passage) => passage.ref.sourceId))
                              .size === 1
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
                <section className="lab-chat-suggestions" aria-label="Suggested questions">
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
                      Asking the model for useful follow-ups from this answer and its context…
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
                            <span className="lab-chat-suggestion-num">{index + 1}</span>
                            <span>{followUp}</span>
                            <span className="lab-chat-suggestion-cta">Ask</span>
                          </button>
                        ))}
                      </div>
                    )}
                  {activeChat.recommendationUsage !== undefined && (
                    <p className="lab-muted lab-small">
                      Generated with {activeChat.recommendationUsage.model} ·{" "}
                      {formatTokens(activeChat.recommendationUsage.inputTokens)} in /{" "}
                      {formatTokens(activeChat.recommendationUsage.outputTokens)} out ·{" "}
                      {formatUsd(activeChat.recommendationUsage.costUsd)}
                    </p>
                  )}
                </section>
              )}

            {error !== null && (
              <div
                className={`lab-alert ${errorTone === "info" ? "lab-alert-info" : "lab-alert-error"}`}
              >
                {errorTone === "info" ? <Info size={15} /> : <AlertTriangle size={15} />} {error}{" "}
                {failedQuestion !== null && !running && (
                  <button
                    type="button"
                    className="lab-link-btn"
                    disabled={configIssue !== null}
                    onClick={() => {
                      setError(null);
                      void handleRun(failedQuestion);
                    }}
                  >
                    Retry
                  </button>
                )}
                <button type="button" className="lab-link-btn" onClick={() => { setError(null); }}>
                  Dismiss
                </button>
              </div>
            )}
          </div>

          <footer className="lab-chat-composer-wrap">
            <div className="lab-chat-composer">
              {mentionOpen && (
                <div
                  className="lab-mcp-mention-menu"
                  id="lab-mcp-mention-menu"
                  role="listbox"
                  aria-label="Public MCP mention suggestions"
                  onMouseDown={(event) => {
                    event.preventDefault();
                  }}
                >
                  <div className="lab-mcp-mention-head">
                    <span className="lab-mcp-mention-head-title">
                      <AtSign size={13} /> Public MCPs
                    </span>
                    <span className="lab-mcp-mention-head-hint">
                      ↑↓ move · Enter choose · Esc close
                    </span>
                  </div>
                  {mentionMatches.length === 0 ? (
                    <p className="lab-mcp-mention-empty">
                      No MCP matches “{mention.query}”. Try docs, code, cloud, azure, git, or
                      papers.
                    </p>
                  ) : (
                    mentionMatches.map((connector, index) => {
                      const active = index === activeMentionIndex;
                      const already = selectedMcpIds.includes(connector.id);
                      return (
                        <button
                          key={connector.id}
                          id={`lab-mcp-option-${connector.id}`}
                          type="button"
                          role="option"
                          aria-selected={active}
                          aria-label={`${connector.name} — ${connector.category}. ${connector.askHint}`}
                          className={`lab-mcp-mention-item ${active ? "is-active" : ""}`}
                          onMouseEnter={() => {
                            setMentionActiveIndex(index);
                          }}
                          onClick={() => {
                            selectMcpMention(connector);
                          }}
                        >
                          <span className="lab-mcp-mention-icon">
                            <Globe size={15} />
                          </span>
                          <span className="lab-mcp-mention-copy">
                            <span className="lab-mcp-mention-name">
                              <HighlightedMcpText text={connector.name} query={mention.query} />
                            </span>
                            <span className="lab-mcp-mention-meta">
                              <HighlightedMcpText
                                text={`${connector.category} · ${connector.askHint}`}
                                query={mention.query}
                              />
                            </span>
                          </span>
                          <span className="lab-mcp-mention-side">
                            {already && <Check size={13} className="lab-mcp-mention-check" />}
                            <span className="lab-mcp-mention-id">@{connector.id}</span>
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              )}
              {selectedMcpConnectors.length > 0 && (
                <div
                  className="lab-mcp-composer-row"
                  role="group"
                  aria-label="Selected public MCP connectors"
                >
                  <span className="lab-mcp-composer-label">
                    <AtSign size={12} /> MCP
                  </span>
                  <div className="lab-mcp-composer-chips">
                    {selectedMcpConnectors.map((connector) => (
                      <span
                        key={connector.id}
                        className="lab-mcp-composer-chip"
                        title={connector.askHint}
                      >
                        <Globe size={12} />
                        <span>{connector.name}</span>
                        <button
                          type="button"
                          className="lab-mcp-composer-chip-remove"
                          aria-label={`Remove ${connector.name} MCP`}
                          disabled={running}
                          onClick={() => {
                            removeMcpConnector(connector.id);
                          }}
                        >
                          <X size={12} />
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              )}
              <textarea
                ref={questionInputRef}
                rows={2}
                value={question}
                aria-label="Ask a question"
                aria-autocomplete="list"
                aria-controls={mentionOpen ? "lab-mcp-mention-menu" : undefined}
                aria-activedescendant={
                  mentionOpen && activeMention !== undefined
                    ? `lab-mcp-option-${activeMention.id}`
                    : undefined
                }
                placeholder={
                  activeChat !== null
                    ? "Ask a follow-up, or type @ for public MCPs…"
                    : "Ask a question, or type @ for public MCPs…"
                }
                disabled={running}
                onChange={(event) => {
                  setQuestion(event.target.value);
                  syncMentionFromTextarea(event.target);
                }}
                onSelect={(event) => {
                  syncMentionFromTextarea(event.currentTarget);
                }}
                onClick={(event) => {
                  syncMentionFromTextarea(event.currentTarget);
                }}
                onBlur={() => {
                  setMention(null);
                }}
                onKeyDown={(event) => {
                  if (mentionOpen) {
                    if (event.key === "ArrowDown") {
                      event.preventDefault();
                      if (mentionMatches.length > 0) {
                        setMentionActiveIndex((activeMentionIndex + 1) % mentionMatches.length);
                      }
                      return;
                    }
                    if (event.key === "ArrowUp") {
                      event.preventDefault();
                      if (mentionMatches.length > 0) {
                        setMentionActiveIndex(
                          (activeMentionIndex - 1 + mentionMatches.length) %
                            mentionMatches.length,
                        );
                      }
                      return;
                    }
                    if (event.key === "Tab" && !event.shiftKey) {
                      if (activeMention !== undefined) {
                        event.preventDefault();
                        selectMcpMention(activeMention);
                      }
                      return;
                    }
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      if (activeMention !== undefined) selectMcpMention(activeMention);
                      return;
                    }
                    if (event.key === "Escape") {
                      event.preventDefault();
                      setDismissedMentionKey(mentionKey);
                      return;
                    }
                  }
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    if (!running && question.trim() !== "" && configIssue === null) {
                      void handleRun();
                    }
                  }
                }}
              />
              <div className="lab-chat-composer-tools">
                <AskContextHold
                  enabled={holdClusterContext}
                  limit={clusterContextLimit}
                  disabled={running}
                  onToggle={toggleHoldClusterContext}
                  onLimitChange={changeClusterContextLimit}
                />
                <div className="lab-chat-composer-buttons">
                  {activeChat !== null && (
                    <button
                      type="button"
                      className="lab-btn lab-chat-suggest-btn"
                      disabled={running || generatingRecommendations || configIssue !== null}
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
                      disabled={question.trim() === "" || configIssue !== null || planning}
                      onClick={() => {
                        void handleRun();
                      }}
                    >
                      {planning ? <Loader2 size={15} className="lab-spin" /> : <Search size={15} />}
                      {planning ? "Planning…" : "Ask"}
                    </button>
                  )}
                </div>
              </div>
            </div>
            <p className="lab-chat-hint">Enter to send · Shift+Enter for a new line</p>
          </footer>
        </div>
      </section>

      {auditOpen && activeChat !== null && (
        <div className="lab-audit-backdrop" onClick={() => { setAuditOpen(false); }} role="presentation">
          <aside
            className="lab-audit-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Context and audit"
            onClick={(event) => { event.stopPropagation(); }}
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
                onClick={() => { setAuditOpen(false); }}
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
                    .filter((cluster) => activeChat.clusterIds?.includes(cluster.id))
                    .map((cluster) => (
                      <span key={cluster.id} className="lab-chip">
                        {cluster.name}
                      </span>
                    ))}
                </div>
              )}
              {(activeChat.mcpConnectorIds?.length ?? 0) > 0 && (
                <div className="lab-note-row">
                  <span className="lab-badge">MCP</span>
                  {publicMcpConnectorsForIds(activeChat.mcpConnectorIds ?? []).map((connector) => (
                    <span key={connector.id} className="lab-chip" title={connector.askHint}>
                      {connector.name}
                    </span>
                  ))}
                </div>
              )}
              {(activeChat.contextClusterIds?.length ?? 0) > 0 && (
                <div className="lab-note-row">
                  <span className="lab-badge">Context clusters</span>
                  {activeChat.contextClusterIds
                    ?.map((id) => clusters.find((cluster) => cluster.id === id))
                    .filter((cluster): cluster is NonNullable<typeof cluster> => cluster !== undefined)
                    .map((cluster) => (
                      <span key={cluster.id} className="lab-chip">
                        {cluster.name}
                      </span>
                    ))}
                </div>
              )}
              {(activeChat.contextChatIds?.length ?? 0) > 0 && (
                <section className="lab-detail-section">
                  <h3>Previous chats used as context ({activeChat.contextChatIds?.length ?? 0})</h3>
                  <div className="lab-note-row">
                    {activeChat.contextChatIds
                      ?.map((id) => chats.find((chat) => chat.id === id))
                      .filter((chat): chat is ChatRecord => chat !== undefined)
                      .map((chat) => (
                        <span key={chat.id} className="lab-chip" title={chat.question}>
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
                <span>{formatTokens(activeChat.totals.outputTokens)} output</span>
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
                    <span className="lab-chip">{audit.citations.length} citations</span>
                    <span className="lab-chip lab-chip-ok">{audit.citedRefs.length} matched</span>
                    <span className="lab-chip">{audit.uncitedRefs.length} uncited</span>
                    {audit.unknown.length > 0 && (
                      <span className="lab-chip lab-chip-warn">
                        Unmatched: {audit.unknown.slice(0, 4).join(", ")}
                      </span>
                    )}
                  </div>
                  {audit.citedRefs.length > 0 && (
                    <p className="lab-muted lab-small">
                      Matched: {audit.citedRefs.map((ref) => ref.label).join(" · ")}
                    </p>
                  )}
                </section>
              )}
              <section className="lab-detail-section">
                <h3>Retrieved context ({activeChat.passages.length})</h3>
                {activeChat.passages.length === 0 ? (
                  <p className="lab-muted lab-small">No passages were retrieved.</p>
                ) : (
                  <div className="lab-passages">
                    {activeChat.passages.map((passage: RetrievedPassage, index: number) => (
                      <article
                        key={`${passage.chunkId ?? passage.memoryId ?? index}`}
                        className="lab-passage"
                      >
                        <header>
                          <span className="lab-passage-label">{passage.ref.label}</span>
                          <span className="lab-muted lab-small">
                            {passage.ref.sourceTitle} · {passage.ref.chapterTitle} · score{" "}
                            {passage.score.toFixed(2)}
                          </span>
                        </header>
                        <MarkdownText
                          text={passage.text}
                          className="lab-passage-text lab-markdown"
                          cache
                        />
                      </article>
                    ))}
                  </div>
                )}
              </section>
              {(activeChat.memoriesWritten?.length ?? 0) > 0 && (
                <section className="lab-detail-section">
                  <h3>
                    <Brain size={16} /> Memory links ({activeChat.memoriesWritten?.length ?? 0})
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
                        <MarkdownText text={item.text} className="lab-markdown" />
                        {item.refs !== undefined && item.refs.length > 0 && (
                          <p className="lab-muted lab-small">Refs: {refsLabel(item.refs)}</p>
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
                      {activeChat.steps.map((step: TraceStep, index: number) => (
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
                          <td>{step.costUsd !== undefined ? formatUsd(step.costUsd) : "—"}</td>
                          <td>{formatMs(step.latencyMs)}</td>
                          <td>
                            {step.refs.length > 0 && <div>Refs: {refsLabel(step.refs)}</div>}
                            {step.memoryIds.length > 0 && (
                              <div className="lab-muted">
                                Memory ids: {step.memoryIds.map((id) => id.slice(-8)).join(", ")}
                              </div>
                            )}
                          </td>
                          <td>
                            {step.detail}
                            {step.text !== undefined && step.text !== "" && (
                              <details>
                                <summary>View step text</summary>
                                <pre className="lab-pre lab-pre-small">{step.text}</pre>
                              </details>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            </div>
          </aside>
        </div>
      )}
      {optionsOpen && (
        <AskOptionsModal
          mode={mode}
          onModeChange={setMode}
          engineKind={engineKind}
          onEngineChange={setEngineOverride}
          webSearch={webSearch}
          onWebSearchChange={setWebSearch}
          webSearchAvailable={webSearchAvailable}
          clusters={clusters}
          selectedClusterIds={selectedClusterIds}
          onToggleCluster={toggleCluster}
          onClearClusters={clearClusters}
          mcpConnectorIds={selectedMcpIds}
          onToggleMcpConnector={toggleMcpConnector}
          onClearMcpConnectors={clearMcpConnectors}
          chats={sortedChats}
          activeChatId={activeChat?.id ?? null}
          contextChatIds={contextChatIds}
          onToggleContextChat={toggleContextChat}
          onClearContextChats={clearContextChats}
          contextClusterIds={contextClusterOverride}
          autoContextChatIds={autoContextChatIds}
          onFollowFocusClustersForContext={followFocusClustersForContext}
          onChooseContextClusters={chooseContextClusters}
          onToggleContextCluster={toggleContextCluster}
          onClearContextClusters={clearContextClusters}
          holdClusterContext={holdClusterContext}
          clusterContextLimit={clusterContextLimit}
          running={running}
          onClose={() => {
            setOptionsOpen(false);
          }}
        />
      )}
      {evidencePassage !== null && evidenceNumber !== null && (
        <CitationEvidenceModal
          number={evidenceNumber}
          passage={evidencePassage}
          onClose={() => {
            setEvidenceNumber(null);
          }}
          {...(evidenceIsMcp
            ? {}
            : {
                onOpenSource: (passage: RetrievedPassage) => {
                  setEvidenceNumber(null);
                  onOpenPassage(passage);
                },
              })}
        />
      )}
      {pendingPlan !== null && (
        <ResearchPlanModal
          question={pendingPlan.question}
          plannedQueries={pendingPlan.plan.queries}
          {...(pendingPlan.plan.step !== undefined ? { planStep: pendingPlan.plan.step } : {})}
          aiConfig={aiForRequests}
          scopeLabel={`${
            selectedClusters.length > 0
              ? `${selectedClusters.length} cluster${selectedClusters.length === 1 ? "" : "s"} · ${selectedClusterSourceIds.length} file${selectedClusterSourceIds.length === 1 ? "" : "s"}`
              : `${sourceCount} indexed source${sourceCount === 1 ? "" : "s"}`
          }${
            selectedMcpConnectors.length > 0
              ? ` · ${selectedMcpConnectors.length} MCP${selectedMcpConnectors.length === 1 ? "" : "s"}`
              : ""
          }`}
          webSearch={webSearch}
          webSearchAvailable={webSearchAvailable}
          onCancel={() => {
            setPendingPlan(null);
          }}
          onRun={(queries) => {
            const current = pendingPlan;
            setPendingPlan(null);
            void handleRun(current.question, "deep", {
              queries,
              ...(current.plan.step !== undefined ? { step: current.plan.step } : {}),
            });
          }}
        />
      )}
    </div>
  );
}
