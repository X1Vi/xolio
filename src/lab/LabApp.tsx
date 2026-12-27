import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Info,
  Library,
  MessageSquare,
  Settings,
  Sparkles,
  X,
  XCircle,
} from "./icons";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  chooseDesktopFolder,
  getDesktopFolderInfo,
  mergeChatRecords,
  readDesktopLabData,
  reconnectDesktopFolder,
  refreshDesktopFolderInfo,
  requestPersistentStorage,
  restoreDesktopFolder,
  writeDesktopLabData,
  type ChatRecord,
  type DesktopFolderInfo,
} from "../context/desktopStore";
import { restoreContextSnapshot } from "../context/service";
import {
  listClusters,
  listLocalChats,
  loadContextConfig,
  listIndexSummaries,
  replaceLocalChats,
  saveContextConfig,
} from "../context/store";
import type {
  Cluster,
  ContextConfig,
  ContextDoc,
  IndexSummary,
} from "../context/types";
import { errorMessage } from "../context/util";
import {
  loadLabAiMemory,
  rememberLabAiKey,
  saveLabAiMemory,
  type LabAiMemory,
} from "./labAiMemory";
import { loadLabUiState, saveLabUiState } from "./labUiState";
import { useAiConfig } from "../ai/settings";
import type { AiConfig } from "../ai/types";
import { useTheme } from "../hooks/useTheme";
import { useReaderSettings } from "../hooks/useReaderSettings";
import type { Book } from "../lib/books";
import { ContextReader } from "./ContextReader";
import { AskPanel } from "./AskPanel";
import { SettingsPanel } from "./SettingsPanel";
import { SourcesPanel } from "./SourcesPanel";
import type { LabPanelProps, LabTab, NoticeTone } from "./panelTypes";
import "./lab.css";

const TABS: readonly {
  readonly id: LabTab;
  readonly label: string;
  readonly icon: typeof Library;
}[] = [
  { id: "sources", label: "Sources", icon: Library },
  { id: "ask", label: "Ask", icon: MessageSquare },
  { id: "settings", label: "Settings", icon: Settings },
];

function isLabTab(value: string | null): value is LabTab {
  return TABS.some((tab) => tab.id === value);
}

function readInitialTab(): LabTab {
  try {
    if (typeof window === "undefined") return "sources";
    const param = new URLSearchParams(window.location.search).get("tab");
    if (isLabTab(param)) return param;
    const stored = loadLabUiState().lastTab;
    return isLabTab(stored) ? stored : "sources";
  } catch {
    return "sources";
  }
}

const LAB_AI_OVERRIDE_KEY = "xolio-lab-ai-key";
const LAB_AI_OVERRIDE_ENABLED_KEY = "xolio-lab-ai-key-enabled";

function readLocalValue(key: string): string {
  try {
    return window.localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function readSeparateAiKeyEnabled(): boolean {
  return readLocalValue(LAB_AI_OVERRIDE_ENABLED_KEY) === "true";
}

interface Notice {
  readonly id: number;
  readonly message: string;
  readonly tone: NoticeTone;
}

export interface LabAppProps {
  /** Link back to the reader. Defaults to the mobile reader route. */
  readonly readerHref?: string;
  readonly readerLabel?: string;
}

export function LabApp(props: LabAppProps) {
  const { readerHref = "/m", readerLabel = "Open reader" } = props;
  const readerAi = useAiConfig();
  const { theme, toggleTheme } = useTheme();
  const {
    settings: displaySettings,
    updateSettings: updateDisplaySettings,
    resetSettings: resetDisplaySettings,
  } = useReaderSettings();
  const [aiMemory, setAiMemory] = useState<LabAiMemory>(() => {
    const memory = loadLabAiMemory();
    const readerKey = readerAi.config.apiKey.trim();
    if (
      readerKey !== "" &&
      memory.keysByProvider[readerAi.config.providerId] !== readerKey
    ) {
      return rememberLabAiKey(readerAi.config.providerId, readerKey);
    }
    return memory;
  });
  const labProvider = aiMemory.providerId ?? readerAi.config.providerId;
  const labModel =
    aiMemory.providerId !== null ? aiMemory.model : readerAi.config.model;
  const labBaseUrl =
    aiMemory.providerId !== null ? aiMemory.baseUrl : readerAi.config.baseUrl;
  const [separateAiKey, setSeparateAiKeyState] = useState(() => {
    const legacy = readLocalValue(LAB_AI_OVERRIDE_KEY);
    if (legacy !== "") return legacy;
    return loadLabAiMemory().keysByProvider[labProvider] ?? "";
  });
  const [useSeparateAiKey, setUseSeparateAiKeyState] = useState(
    readSeparateAiKeyEnabled,
  );
  const [readingDoc, setReadingDoc] = useState<ContextDoc | null>(null);
  const [readingBook, setReadingBook] = useState<Book | null>(null);
  const providerKey =
    aiMemory.keysByProvider[labProvider] ??
    (readerAi.config.providerId === labProvider
      ? readerAi.config.apiKey.trim()
      : "");
  const trimmedSeparateKey = separateAiKey.trim();
  const resolvedApiKey = useSeparateAiKey
    ? trimmedSeparateKey || providerKey
    : providerKey || trimmedSeparateKey;
  const aiForRequests: AiConfig = {
    providerId: labProvider,
    model: labModel,
    baseUrl: labBaseUrl,
    apiKey: resolvedApiKey,
    remember: readerAi.config.remember,
  };
  const [contextConfig, setContextConfigState] = useState<ContextConfig>(() =>
    loadContextConfig(),
  );
  const [summaries, setSummaries] = useState<IndexSummary[]>([]);
  const [clusters, setClusters] = useState<Cluster[]>([]);
  const [chats, setChats] = useState<readonly ChatRecord[]>([]);
  const [chatsLoaded, setChatsLoaded] = useState(false);
  const localSaveWarned = useRef(false);
  const [lastChatId, setLastChatIdState] = useState<string | null>(
    () => loadLabUiState().lastChatId,
  );
  const [desktop, setDesktop] = useState<DesktopFolderInfo>(() =>
    getDesktopFolderInfo(),
  );
  const [tab, setTab] = useState<LabTab>(readInitialTab);
  const [notice, setNotice] = useState<Notice | null>(null);
  const noticeTimer = useRef<number | null>(null);

  useEffect(() => {
    saveContextConfig(contextConfig);
  }, [contextConfig]);

  useEffect(
    () => () => {
      if (noticeTimer.current !== null)
        window.clearTimeout(noticeTimer.current);
    },
    [],
  );

  const notify = useCallback(
    (message: string, tone: NoticeTone = "info"): void => {
      setNotice({ id: Date.now(), message, tone });
      if (noticeTimer.current !== null)
        window.clearTimeout(noticeTimer.current);
      noticeTimer.current = window.setTimeout(
        () => {
          setNotice(null);
        },
        tone === "error" ? 9_000 : 5_000,
      );
    },
    [setNotice],
  );

  const refreshSources = useCallback(async (): Promise<void> => {
    setSummaries(await listIndexSummaries());
  }, []);

  const refreshClusters = useCallback(async (): Promise<void> => {
    setClusters(await listClusters());
  }, []);

  useEffect(() => {
    let cancelled = false;
    listIndexSummaries()
      .then((list) => {
        if (!cancelled) setSummaries(list);
      })
      .catch((cause: unknown) => {
        if (!cancelled)
          notify(
            errorMessage(cause, "Could not read indexed sources."),
            "error",
          );
      });
    listClusters()
      .then((list) => {
        if (!cancelled) setClusters(list);
      })
      .catch((cause: unknown) => {
        if (!cancelled)
          notify(
            errorMessage(cause, "Could not read concept clusters."),
            "error",
          );
      });
    return () => {
      cancelled = true;
    };
  }, [notify]);

  useEffect(() => {
    let cancelled = false;
    const restore = async (): Promise<void> => {
      const localChats = await listLocalChats().catch(() => []);
      const info = await restoreDesktopFolder();
      let mergedChats = mergeChatRecords(localChats, []);
      let fileLastChatId: string | null = null;
      let restoredSummaries: IndexSummary[] | null = null;
      let restoredClusters: Cluster[] | null = null;
      if (info.connected) {
        const data = await readDesktopLabData();
        if (data !== null) {
          mergedChats = mergeChatRecords(localChats, data.chats);
          fileLastChatId = data.lastChatId ?? null;
          await restoreContextSnapshot({
            docs: data.docs,
            memories: data.memories,
            clusters: data.clusters ?? [],
          });
        }
        restoredSummaries = await listIndexSummaries();
        restoredClusters = await listClusters();
      }
      if (cancelled) return;
      setDesktop(info);
      setChats(mergedChats);
      if (mergedChats.length > 0) {
        await replaceLocalChats(mergedChats).catch(() => undefined);
      }
      if (restoredSummaries !== null) setSummaries(restoredSummaries);
      if (restoredClusters !== null) setClusters(restoredClusters);
      if (
        fileLastChatId !== null &&
        mergedChats.some((chat) => chat.id === fileLastChatId)
      ) {
        setLastChatIdState((current) => current ?? fileLastChatId);
      }
    };
    restore()
      .catch((cause: unknown) => {
        if (!cancelled) {
          notify(
            errorMessage(cause, "Could not restore the Desktop folder."),
            "error",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setChatsLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [notify]);

  useEffect(() => {
    if (!chatsLoaded) return;
    replaceLocalChats(chats).catch((cause: unknown) => {
      if (localSaveWarned.current) return;
      localSaveWarned.current = true;
      notify(
        errorMessage(
          cause,
          "Could not keep a local copy of chats in this browser.",
        ),
        "error",
      );
    });
  }, [chats, chatsLoaded, notify]);

  useEffect(() => {
    if (!desktop.connected || !chatsLoaded) return;
    let cancelled = false;
    writeDesktopLabData(chats, summaries, lastChatId, clusters)
      .then((written) => {
        if (cancelled || written) return;
        return refreshDesktopFolderInfo().then((info) => {
          if (!cancelled) setDesktop(info);
        });
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        refreshDesktopFolderInfo()
          .then((info) => {
            if (!cancelled) setDesktop(info);
          })
          .catch(() => undefined);
        notify(
          `${errorMessage(cause, "Could not save chats to the Desktop file.")} Chats are still kept in this browser.`,
          "error",
        );
      });
    return () => {
      cancelled = true;
    };
  }, [
    chats,
    chatsLoaded,
    clusters,
    desktop.connected,
    lastChatId,
    notify,
    summaries,
  ]);

  useEffect(() => {
    saveLabUiState({ lastChatId });
  }, [lastChatId]);

  const setLastChatId = useCallback((id: string | null): void => {
    setLastChatIdState(id);
  }, []);

  const updateContext = useCallback((patch: Partial<ContextConfig>): void => {
    setContextConfigState((current) => ({ ...current, ...patch }));
  }, []);

  const setContextConfig = useCallback((next: ContextConfig): void => {
    setContextConfigState(next);
  }, []);

  const setSeparateAiKey = useCallback(
    (key: string): void => {
      setSeparateAiKeyState(key);
      const updated = rememberLabAiKey(labProvider, key);
      setAiMemory(updated);
      try {
        if (key.trim() === "")
          window.localStorage.removeItem(LAB_AI_OVERRIDE_KEY);
        else window.localStorage.setItem(LAB_AI_OVERRIDE_KEY, key);
      } catch {
        // The key remains usable for this page session when storage is unavailable.
      }
    },
    [labProvider],
  );

  const updateLabAiConfig = useCallback(
    (patch: Partial<AiConfig>): void => {
      const memory = loadLabAiMemory();
      const currentProvider = memory.providerId ?? readerAi.config.providerId;
      const providerChanged =
        patch.providerId !== undefined && patch.providerId !== currentProvider;
      const nextProvider = patch.providerId ?? currentProvider;
      const currentModel =
        memory.providerId !== null ? memory.model : readerAi.config.model;
      const currentBaseUrl =
        memory.providerId !== null ? memory.baseUrl : readerAi.config.baseUrl;
      let nextModel: string;
      let nextBaseUrl: string;
      let preferences = memory.preferencesByProvider;
      if (providerChanged) {
        preferences = {
          ...preferences,
          [currentProvider]: { model: currentModel, baseUrl: currentBaseUrl },
        };
        const target = preferences[nextProvider];
        nextModel = target?.model ?? "";
        nextBaseUrl = target?.baseUrl ?? "";
      } else {
        nextModel = patch.model ?? currentModel;
        nextBaseUrl = patch.baseUrl ?? currentBaseUrl;
      }
      preferences = {
        ...preferences,
        [nextProvider]: { model: nextModel, baseUrl: nextBaseUrl },
      };
      const saved = saveLabAiMemory({
        providerId: nextProvider,
        model: nextModel,
        baseUrl: nextBaseUrl,
        preferencesByProvider: preferences,
      });
      setAiMemory(saved);
      if (providerChanged) {
        const nextKey = saved.keysByProvider[nextProvider] ?? "";
        setSeparateAiKeyState(nextKey);
        try {
          if (nextKey === "")
            window.localStorage.removeItem(LAB_AI_OVERRIDE_KEY);
          else window.localStorage.setItem(LAB_AI_OVERRIDE_KEY, nextKey);
        } catch {
          // The key remains usable for this page session when storage is unavailable.
        }
      }
      if (patch.apiKey !== undefined) {
        setSeparateAiKeyState(patch.apiKey);
        const updated = rememberLabAiKey(nextProvider, patch.apiKey);
        setAiMemory(updated);
        try {
          if (patch.apiKey.trim() === "")
            window.localStorage.removeItem(LAB_AI_OVERRIDE_KEY);
          else window.localStorage.setItem(LAB_AI_OVERRIDE_KEY, patch.apiKey);
        } catch {
          // The key remains usable for this page session when storage is unavailable.
        }
      }
    },
    [
      readerAi.config.baseUrl,
      readerAi.config.model,
      readerAi.config.providerId,
    ],
  );

  const setUseSeparateAiKey = useCallback((enabled: boolean): void => {
    setUseSeparateAiKeyState(enabled);
    try {
      if (enabled)
        window.localStorage.setItem(LAB_AI_OVERRIDE_ENABLED_KEY, "true");
      else window.localStorage.removeItem(LAB_AI_OVERRIDE_ENABLED_KEY);
    } catch {
      // The choice remains usable for this page session when storage is unavailable.
    }
  }, []);

  const updateChat = useCallback((chat: ChatRecord): void => {
    setChats((previous) =>
      previous.map((item) =>
        item.id === chat.id ? { ...chat, updatedAt: Date.now() } : item,
      ),
    );
  }, []);

  const goTab = useCallback((next: LabTab): void => {
    setTab(next);
    saveLabUiState({ lastTab: next });
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", next);
      window.history.replaceState(
        null,
        "",
        `${url.pathname}${url.search}${url.hash}`,
      );
    } catch {
      // URL update is a convenience only
    }
  }, []);

  const applyDesktopFolder = useCallback(
    async (info: DesktopFolderInfo): Promise<void> => {
      const data = await readDesktopLabData();
      if (data !== null) {
        await restoreContextSnapshot({
          docs: data.docs,
          memories: data.memories,
          clusters: data.clusters ?? [],
        });
      }
      const nextChats = mergeChatRecords(chats, data?.chats ?? []);
      setChats(nextChats);
      setDesktop(info);
      await replaceLocalChats(nextChats).catch(() => undefined);
      await refreshSources();
      await refreshClusters();
      void requestPersistentStorage();
      notify(
        `Desktop folder “${info.folderName}” ready — chats and context are saved to xolio-lab.json.`,
        "success",
      );
    },
    [chats, notify, refreshClusters, refreshSources],
  );

  const connectDesktopFolder = useCallback(async (): Promise<void> => {
    try {
      const info = getDesktopFolderInfo();
      if (!info.supported) {
        notify(
          "This browser cannot access Desktop folders. Use Chrome or Edge on localhost or HTTPS.",
          "error",
        );
        return;
      }
      if (info.connected) {
        notify(`Chats are already saved to “${info.folderName}”.`, "info");
        return;
      }
      let ready = info;
      if (info.needsPermission) {
        ready = await reconnectDesktopFolder();
        if (!ready.connected) {
          setDesktop(ready);
          notify(
            "Desktop permission was not granted. Click Allow when your browser asks, or choose a folder again.",
            "error",
          );
          return;
        }
      } else {
        ready = await chooseDesktopFolder();
      }
      if (!ready.connected) return;
      await applyDesktopFolder(ready);
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      notify(
        errorMessage(cause, "Could not connect the Desktop folder."),
        "error",
      );
    }
  }, [applyDesktopFolder, notify]);

  const changeDesktopFolder = useCallback(async (): Promise<void> => {
    try {
      const info = await chooseDesktopFolder();
      if (!info.connected) return;
      await applyDesktopFolder(info);
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      notify(
        errorMessage(cause, "Could not change the Desktop folder."),
        "error",
      );
    }
  }, [applyDesktopFolder, notify]);

  const appendChat = useCallback((chat: ChatRecord): void => {
    setChats((previous) => [...previous, chat]);
  }, []);

  const labAi = {
    ...readerAi,
    config: aiForRequests,
    updateConfig: updateLabAiConfig,
  };
  const panelProps: LabPanelProps = {
    ai: labAi,
    contextConfig,
    summaries,
    clusters,
    refreshSources,
    refreshClusters,
    updateContext,
    setContextConfig,
    notify,
    goTab,
    chats,
    lastChatId,
    setLastChatId,
    desktop,
    connectDesktopFolder,
    changeDesktopFolder,
    appendChat,
    updateChat,
    aiForRequests,
    separateAiKey,
    useSeparateAiKey,
    setSeparateAiKey,
    setUseSeparateAiKey,
    onReadDoc: setReadingDoc,
    onReadBook: setReadingBook,
    theme,
    toggleTheme,
    displaySettings,
    updateDisplaySettings,
    resetDisplaySettings,
  };

  const modelLabel =
    labAi.config.model.trim() !== ""
      ? labAi.config.model.trim()
      : "default model";

  return (
    <div className={`lab-app ${tab === "ask" ? "lab-app-ask" : ""}`}>
      <header className="lab-topbar">
        <div className="lab-topbar-inner">
          <div className="lab-brand">
            <span className="lab-brand-mark">
              <Sparkles size={19} />
            </span>
            <div>
              <span className="lab-eyebrow">Xolio 2.0</span>
              <h1>Lab</h1>
            </div>
          </div>
          <div className="lab-topbar-meta">
            <span className="lab-chip lab-chip-hide-sm">
              {labAi.config.providerId} · {modelLabel}
            </span>
            <span className="lab-chip lab-chip-hide-sm">
              {contextConfig.engine === "meko"
                ? "Meko engine"
                : "Native engine"}{" "}
              · {summaries.length} source{summaries.length === 1 ? "" : "s"}
            </span>
            <button
              type="button"
              className="lab-btn lab-btn-quiet"
              onClick={toggleTheme}
            >
              {theme === "dark" ? "Light mode" : "Dark mode"}
            </button>
            <a className="lab-btn lab-btn-quiet" href={readerHref}>
              <ArrowLeft size={15} /> {readerLabel}
            </a>
          </div>
        </div>
        <nav className="lab-tabs" role="tablist" aria-label="Lab sections">
          {TABS.map((entry) => {
            const Icon = entry.icon;
            const selected = tab === entry.id;
            return (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={selected}
                className={`lab-tab ${selected ? "is-active" : ""}`}
                onClick={() => {
                  goTab(entry.id);
                }}
              >
                <Icon size={16} />
                <span>{entry.label}</span>
                {entry.id === "sources" && summaries.length > 0 && (
                  <span className="lab-tab-count">{summaries.length}</span>
                )}
              </button>
            );
          })}
        </nav>
      </header>

      <main className={`lab-main ${tab === "ask" ? "lab-main-ask" : ""}`}>
        <div className="lab-intro">
          <p>
            <strong>Xolio 2.0 lab</strong> — index whole books and multiple
            Markdown context documents, read the rendered context alongside the
            agents, and chat with three shared-memory agents with full audit
            traces. Chats are kept in this browser and saved to a file in a
            folder you pick on your Desktop; pick earlier chats to include as
            context for new questions. Everything runs with your own API keys,
            stored only in this browser.
          </p>
        </div>

        {notice !== null && (
          <div
            key={notice.id}
            className={`lab-toast lab-toast-${notice.tone}`}
            role={notice.tone === "error" ? "alert" : "status"}
          >
            {notice.tone === "error" && <AlertTriangle size={16} />}
            {notice.tone === "success" && <CheckCircle2 size={16} />}
            {notice.tone === "info" && <Info size={16} />}
            <span>{notice.message}</span>
            <button
              type="button"
              className="lab-toast-close"
              onClick={() => {
                setNotice(null);
              }}
              aria-label="Dismiss message"
            >
              <X size={15} />
            </button>
          </div>
        )}

        {tab === "sources" && <SourcesPanel {...panelProps} />}
        {tab === "ask" && <AskPanel {...panelProps} />}
        {tab === "settings" && <SettingsPanel {...panelProps} />}

        <footer className="lab-footer">
          <span>
            <BookOpen size={14} /> Xolio Lab · original books and documents stay
            separate from derived indexes and memories · chats saved to your
            Desktop folder
          </span>
          <span className="lab-footer-note">
            <XCircle size={13} /> No API keys are bundled with this app.
          </span>
        </footer>
      </main>
      {readingDoc !== null && (
        <ContextReader
          doc={readingDoc}
          theme={theme}
          toggleTheme={toggleTheme}
          settings={displaySettings}
          updateSettings={updateDisplaySettings}
          resetSettings={resetDisplaySettings}
          onClose={() => {
            setReadingDoc(null);
          }}
        />
      )}
      {readingDoc === null && readingBook !== null && (
        <ContextReader
          book={readingBook}
          theme={theme}
          toggleTheme={toggleTheme}
          settings={displaySettings}
          updateSettings={updateDisplaySettings}
          resetSettings={resetDisplaySettings}
          onClose={() => {
            setReadingBook(null);
          }}
        />
      )}
    </div>
  );
}
