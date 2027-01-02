import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  FlaskConical,
  Info,
  Library,
  MessageSquare,
  Network,
  Settings,
  Sparkles,
  X,
  Moon,
  Sun,
  XCircle,
} from "./icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  type LabFileData,
} from "../context/desktopStore";
import { restoreContextSnapshot } from "../context/service";
import { getIndex } from "../context/indexes";
import { indexToReadableDoc } from "../context/readable";
import {
  listClusters,
  listDocs,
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
  RetrievedPassage,
} from "../context/types";
import { errorMessage } from "../context/util";
import { getLibraryEntry } from "../lib/db";
import { openEntry } from "../lib/libraryOps";
import {
  clearLabAiMemory,
  loadLabAiMemory,
  rememberLabAiKey,
  saveLabAiMemory,
  type LabAiMemory,
} from "./labAiMemory";
import { loadLabUiState, saveLabUiState } from "./labUiState";
import { useAiConfig, type AiConfigState } from "../ai/settings";
import type { AiConfig } from "../ai/types";
import { decryptVault, readStoredVault, type VaultPayload } from "../ai/vault";
import { useTheme } from "../hooks/useTheme";
import { useReaderSettings } from "../hooks/useReaderSettings";
import type { Book } from "../lib/books";
import { ContextReader, type ContextReaderFocus } from "./ContextReader";
import { AskPanel } from "./AskPanel";
import { AtlasPanel } from "./AtlasPanel";
import { BenchmarkPanel } from "./BenchmarkPanel";
import { SettingsPanel } from "./SettingsPanel";
import { SourcesPanel } from "./SourcesPanel";
import type { LabPanelProps, LabTab, LabVaultControls, NoticeTone } from "./panelTypes";
import "./lab.css";

const TABS: readonly {
  readonly id: LabTab;
  readonly label: string;
  readonly icon: typeof Library;
}[] = [
  { id: "sources", label: "Sources", icon: Library },
  { id: "ask", label: "Ask", icon: MessageSquare },
  { id: "atlas", label: "Atlas", icon: Network },
  { id: "eval", label: "Evaluate", icon: FlaskConical },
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
  const {
    unlockVault: unlockReaderVault,
    saveToVault: saveReaderVault,
    lockVault: lockReaderVault,
    forgetVault: forgetReaderVault,
  } = readerAi;
  const { theme, toggleTheme } = useTheme();
  const {
    settings: displaySettings,
    updateSettings: updateDisplaySettings,
    resetSettings: resetDisplaySettings,
  } = useReaderSettings();
  const [aiMemory, setAiMemory] = useState<LabAiMemory>(() => loadLabAiMemory());
  const labProvider = aiMemory.providerId ?? readerAi.config.providerId;
  const labModel = aiMemory.providerId !== null ? aiMemory.model : readerAi.config.model;
  const labBaseUrl = aiMemory.providerId !== null ? aiMemory.baseUrl : readerAi.config.baseUrl;
  const [separateAiKey, setSeparateAiKeyState] = useState(() => {
    const memory = loadLabAiMemory();
    const provider = memory.providerId ?? readerAi.config.providerId;
    return memory.keysByProvider[provider] ?? "";
  });
  const [readingDoc, setReadingDoc] = useState<ContextDoc | null>(null);
  const [readingBook, setReadingBook] = useState<Book | null>(null);
  const [readingFocus, setReadingFocus] = useState<ContextReaderFocus | null>(null);
  const providerKey =
    aiMemory.keysByProvider[labProvider] ??
    (readerAi.config.providerId === labProvider ? readerAi.config.apiKey.trim() : "");
  const resolvedApiKey = providerKey || separateAiKey.trim();
  const aiForRequests: AiConfig = useMemo(
    () => ({
      providerId: labProvider,
      model: labModel,
      baseUrl: labBaseUrl,
      apiKey: resolvedApiKey,
      remember: readerAi.config.remember,
    }),
    [labProvider, labModel, labBaseUrl, resolvedApiKey, readerAi.config.remember],
  );
  const [contextConfig, setContextConfigState] = useState<ContextConfig>(() => loadContextConfig());
  const [summaries, setSummaries] = useState<IndexSummary[]>([]);
  const [clusters, setClusters] = useState<Cluster[]>([]);
  const [chats, setChats] = useState<readonly ChatRecord[]>([]);
  const [chatsLoaded, setChatsLoaded] = useState(false);
  const localSaveWarned = useRef(false);
  const vaultPassphraseRef = useRef<string | null>(null);
  const vaultLoadedPayloadRef = useRef<VaultPayload | null>(null);
  const [lastChatId, setLastChatIdState] = useState<string | null>(
    () => loadLabUiState().lastChatId,
  );
  const [desktop, setDesktop] = useState<DesktopFolderInfo>(() => getDesktopFolderInfo());
  const [desktopSnapshotError, setDesktopSnapshotError] = useState(false);
  const [tab, setTab] = useState<LabTab>(readInitialTab);
  const [notice, setNotice] = useState<Notice | null>(null);
  const noticeTimer = useRef<number | null>(null);

  useEffect(() => {
    saveContextConfig(contextConfig);
  }, [contextConfig]);

  useEffect(
    () => () => {
      if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current);
    },
    [],
  );

  const notify = useCallback(
    (message: string, tone: NoticeTone = "info"): void => {
      setNotice({ id: Date.now(), message, tone });
      if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current);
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
        if (!cancelled) {
          notify(errorMessage(cause, "Could not read indexed sources."), "error");
        }
      });
    listClusters()
      .then((list) => {
        if (!cancelled) setClusters(list);
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          notify(errorMessage(cause, "Could not read concept clusters."), "error");
        }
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
      let snapshotError = false;
      if (info.connected) {
        let data: LabFileData | null = null;
        try {
          data = await readDesktopLabData();
        } catch (cause) {
          snapshotError = true;
          notify(
            `${errorMessage(cause, "Could not read xolio-lab.json.")} It was left untouched. Open Settings and choose a different Desktop folder to repair saving.`,
            "error",
          );
        }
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
      setDesktopSnapshotError(snapshotError);
      setDesktop(info);
      setChats(mergedChats);
      if (mergedChats.length > 0) {
        await replaceLocalChats(mergedChats).catch(() => undefined);
      }
      if (restoredSummaries !== null) setSummaries(restoredSummaries);
      if (restoredClusters !== null) setClusters(restoredClusters);
      if (fileLastChatId !== null && mergedChats.some((chat) => chat.id === fileLastChatId)) {
        setLastChatIdState((current) => current ?? fileLastChatId);
      }
    };
    restore()
      .catch((cause: unknown) => {
        if (!cancelled) {
          notify(errorMessage(cause, "Could not restore the Desktop folder."), "error");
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
      notify(errorMessage(cause, "Could not keep a local copy of chats in this browser."), "error");
    });
  }, [chats, chatsLoaded, notify]);

  useEffect(() => {
    if (!desktop.connected || !chatsLoaded || desktopSnapshotError) return;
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
    desktopSnapshotError,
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
      const currentModel = memory.providerId !== null ? memory.model : readerAi.config.model;
      const currentBaseUrl = memory.providerId !== null ? memory.baseUrl : readerAi.config.baseUrl;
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
      let saved = saveLabAiMemory({
        providerId: nextProvider,
        model: nextModel,
        baseUrl: nextBaseUrl,
        preferencesByProvider: preferences,
      });
      if (patch.apiKey !== undefined) {
        saved = rememberLabAiKey(nextProvider, patch.apiKey);
      }
      setAiMemory(saved);
      if (providerChanged || patch.apiKey !== undefined) {
        setSeparateAiKeyState(saved.keysByProvider[nextProvider] ?? "");
      }
    },
    [readerAi.config.baseUrl, readerAi.config.model, readerAi.config.providerId],
  );

  const resetLabAiConfig = useCallback((): void => {
    setAiMemory(clearLabAiMemory());
    setSeparateAiKeyState("");
  }, []);

  const applyVaultPayload = useCallback(
    (payload: VaultPayload): void => {
      const providerKey = payload.apiKey.trim();
      if (providerKey !== "") {
        if (payload.providerId === labProvider) {
          setSeparateAiKey(providerKey);
        } else {
          setAiMemory(rememberLabAiKey(payload.providerId, providerKey));
        }
      }
      const mekoKey = payload.mekoApiKey.trim();
      if (mekoKey !== "") updateContext({ mekoApiKey: mekoKey });
      vaultLoadedPayloadRef.current = payload;
    },
    [labProvider, setSeparateAiKey, updateContext],
  );

  const clearVaultLoadedKeys = useCallback((): void => {
    const loaded = vaultLoadedPayloadRef.current;
    if (loaded !== null) {
      if (loaded.apiKey.trim() !== "") {
        const updated = rememberLabAiKey(loaded.providerId, "");
        setAiMemory(updated);
        if (loaded.providerId === labProvider) {
          setSeparateAiKeyState(updated.keysByProvider[labProvider] ?? "");
        }
      }
      if (loaded.mekoApiKey.trim() !== "") {
        setContextConfigState((current) => ({ ...current, mekoApiKey: "" }));
      }
    }
    vaultLoadedPayloadRef.current = null;
  }, [labProvider]);

  /**
   * Config to encrypt for the current Lab keys. An existing provider key is
   * kept when it belongs to another provider, or when updating a locked vault
   * whose fields are empty (unless the user unlocked and cleared them).
   */
  const buildVaultSaveConfig = useCallback(
    (existing: VaultPayload | null, preserveMissingProviderKey: boolean): AiConfig => {
      const providerKey = aiForRequests.apiKey.trim();
      const existingKey = existing?.apiKey.trim() ?? "";
      if (
        providerKey === "" &&
        existing !== null &&
        existingKey !== "" &&
        (preserveMissingProviderKey || existing.providerId !== aiForRequests.providerId)
      ) {
        return {
          ...aiForRequests,
          providerId: existing.providerId,
          baseUrl: existing.baseUrl,
          apiKey: existingKey,
        };
      }
      return { ...aiForRequests, apiKey: providerKey };
    },
    [aiForRequests],
  );

  const unlockVault = useCallback(
    async (passphrase: string): Promise<VaultPayload> => {
      const payload = await unlockReaderVault(passphrase);
      vaultPassphraseRef.current = passphrase;
      applyVaultPayload(payload);
      return payload;
    },
    [applyVaultPayload, unlockReaderVault],
  );

  const saveVault = useCallback(
    async (passphrase: string): Promise<VaultPayload> => {
      const config = buildVaultSaveConfig(null, false);
      const mekoKey = contextConfig.mekoApiKey.trim();
      if (config.apiKey.trim() === "" && mekoKey === "") {
        throw new Error("Enter an AI provider key or a Meko API key before saving the vault.");
      }
      const payload = await saveReaderVault(passphrase, { config, mekoApiKey: mekoKey });
      vaultPassphraseRef.current = passphrase;
      vaultLoadedPayloadRef.current = payload;
      return payload;
    },
    [buildVaultSaveConfig, contextConfig.mekoApiKey, saveReaderVault],
  );

  const updateVault = useCallback(
    async (passphrase?: string): Promise<VaultPayload> => {
      const cached = vaultPassphraseRef.current;
      const password = passphrase ?? cached;
      if (password === null || password === "") {
        throw new Error("Enter the vault password to save your keys.");
      }
      const envelope = readStoredVault();
      if (envelope === null) {
        throw new Error("No encrypted vault was found on this device.");
      }
      let existing = vaultLoadedPayloadRef.current;
      if (password !== cached) {
        // Verify the existing password and read its contents before replacing the vault.
        existing = await decryptVault(envelope, password);
      }
      const config = buildVaultSaveConfig(existing, vaultLoadedPayloadRef.current === null);
      const mekoKey = contextConfig.mekoApiKey.trim();
      if (config.apiKey.trim() === "" && mekoKey === "") {
        throw new Error("Enter an AI provider key or a Meko API key before saving the vault.");
      }
      const payload = await saveReaderVault(password, { config, mekoApiKey: mekoKey });
      vaultPassphraseRef.current = password;
      vaultLoadedPayloadRef.current = payload;
      return payload;
    },
    [buildVaultSaveConfig, contextConfig.mekoApiKey, saveReaderVault],
  );

  const lockVault = useCallback((): void => {
    clearVaultLoadedKeys();
    lockReaderVault();
    vaultPassphraseRef.current = null;
  }, [clearVaultLoadedKeys, lockReaderVault]);

  const forgetVault = useCallback((): void => {
    clearVaultLoadedKeys();
    forgetReaderVault();
    vaultPassphraseRef.current = null;
  }, [clearVaultLoadedKeys, forgetReaderVault]);

  const vault: LabVaultControls = {
    status: readerAi.vaultStatus,
    available: readerAi.vaultAvailable,
    unlock: unlockVault,
    save: saveVault,
    update: updateVault,
    lock: lockVault,
    forget: forgetVault,
  };

  const updateChat = useCallback((chat: ChatRecord): void => {
    setChats((previous) =>
      previous.map((item) => (item.id === chat.id ? { ...chat, updatedAt: Date.now() } : item)),
    );
  }, []);

  const goTab = useCallback((next: LabTab): void => {
    setTab(next);
    saveLabUiState({ lastTab: next });
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", next);
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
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
      setDesktopSnapshotError(false);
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
      notify(errorMessage(cause, "Could not connect the Desktop folder."), "error");
    }
  }, [applyDesktopFolder, notify]);

  const changeDesktopFolder = useCallback(async (): Promise<void> => {
    try {
      const info = await chooseDesktopFolder();
      if (!info.connected) return;
      await applyDesktopFolder(info);
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      notify(errorMessage(cause, "Could not change the Desktop folder."), "error");
    }
  }, [applyDesktopFolder, notify]);

  const appendChat = useCallback((chat: ChatRecord): void => {
    setChats((previous) => [...previous, chat]);
  }, []);

  const openPassage = useCallback(
    async (passage: RetrievedPassage): Promise<void> => {
      const sourceId = passage.ref.sourceId;
      const focus: ContextReaderFocus = {
        text: passage.text,
        label: passage.ref.label,
        nonce: Date.now(),
        ...(passage.ref.page !== undefined ? { page: passage.ref.page } : {}),
      };
      try {
        const doc = (await listDocs()).find((item) => item.id === sourceId);
        if (doc !== undefined) {
          setReadingBook(null);
          setReadingFocus(focus);
          setReadingDoc(doc);
          return;
        }
        const entry = await getLibraryEntry(sourceId);
        if (entry !== undefined) {
          const book = await openEntry(entry);
          setReadingDoc(null);
          setReadingFocus(focus);
          setReadingBook(book);
          return;
        }
        const index = await getIndex(sourceId);
        if (index !== undefined) {
          setReadingBook(null);
          setReadingFocus(focus);
          setReadingDoc(indexToReadableDoc(index));
          return;
        }
        notify("That source is no longer available in the Lab.", "error");
      } catch (cause) {
        notify(errorMessage(cause, "Could not open that source."), "error");
      }
    },
    [notify],
  );

  const labAi: AiConfigState = {
    ...readerAi,
    config: aiForRequests,
    updateConfig: updateLabAiConfig,
    resetConfig: resetLabAiConfig,
    saveToVault: saveVault,
    unlockVault,
    lockVault,
    forgetVault,
  };
  const panelProps: LabPanelProps = {
    ai: labAi,
    vault,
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
    setSeparateAiKey,
    onReadDoc: setReadingDoc,
    onReadBook: setReadingBook,
    onOpenPassage: (passage) => {
      void openPassage(passage);
    },
    theme,
    toggleTheme,
    displaySettings,
    updateDisplaySettings,
    resetDisplaySettings,
  };

  const modelLabel = aiForRequests.model.trim() !== "" ? aiForRequests.model.trim() : "default model";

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
              {contextConfig.engine === "meko" ? "Meko engine" : "Native engine"} ·{" "}
              {summaries.length} source{summaries.length === 1 ? "" : "s"}
            </span>
            <a className="lab-btn lab-btn-quiet" href="/docs">
              <BookOpen size={15} /> Docs
            </a>
            <button type="button" className="lab-btn lab-btn-quiet" onClick={toggleTheme}>
              {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
              {theme === "dark" ? "Light" : "Dark"}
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
                onClick={() => { goTab(entry.id); }}
              >
                <Icon size={16} />
                <span>{entry.label}</span>
                {entry.id === "sources" && summaries.length > 0 && (
                  <span className="lab-tab-count">{summaries.length}</span>
                )}
                {entry.id === "atlas" && clusters.length > 0 && (
                  <span className="lab-tab-count">{clusters.length}</span>
                )}
              </button>
            );
          })}
        </nav>
      </header>

      <main className={`lab-main ${tab === "ask" ? "lab-main-ask" : ""}`}>
        <div className="lab-intro">
          <p>
            <strong>Xolio 2.0 lab</strong> — index whole books and multiple context documents, ask
            cited questions, inspect the evidence behind each answer, and keep a full audit trace.
            Chats stay in this browser and can be saved to <code>xolio-lab.json</code> in a folder
            you pick on your Desktop. The last 10 chats from your focus clusters are carried as
            context automatically, and you can choose different clusters for context or add earlier
            chats manually in Options. Everything runs with your own API keys; save your provider
            key and Meko key in the encrypted key vault under one password and unlock them in the
            Reader or here in Lab.
          </p>
        </div>

        {desktopSnapshotError && (
          <div className="lab-alert lab-alert-error lab-desktop-repair-alert">
            <AlertTriangle size={15} /> <code>xolio-lab.json</code> could not be read as a Lab
            snapshot, so it was left untouched and Desktop saving is paused.{" "}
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
              onClick={() => { setNotice(null); }}
              aria-label="Dismiss message"
            >
              <X size={15} />
            </button>
          </div>
        )}

        <div className="lab-tab-panel" hidden={tab !== "sources"}>
          <SourcesPanel {...panelProps} />
        </div>
        <div className="lab-tab-panel" hidden={tab !== "ask"}>
          <AskPanel {...panelProps} />
        </div>
        <div className="lab-tab-panel" hidden={tab !== "atlas"}>
          <AtlasPanel {...panelProps} active={tab === "atlas"} />
        </div>
        <div className="lab-tab-panel" hidden={tab !== "eval"}>
          <BenchmarkPanel {...panelProps} />
        </div>
        <div className="lab-tab-panel" hidden={tab !== "settings"}>
          <SettingsPanel {...panelProps} />
        </div>

        <footer className="lab-footer">
          <span>
            <BookOpen size={14} /> Xolio Lab · original sources stay separate from AI artifacts and
            derived indexes · optional Desktop snapshot in your chosen folder
          </span>
          <span className="lab-footer-note">
            <XCircle size={13} /> No API keys bundled · keys stay in this tab unless vaulted.
          </span>
        </footer>
      </main>
      {readingDoc !== null && (
        <ContextReader
          doc={readingDoc}
          focus={readingFocus}
          ai={labAi}
          theme={theme}
          toggleTheme={toggleTheme}
          settings={displaySettings}
          updateSettings={updateDisplaySettings}
          resetSettings={resetDisplaySettings}
          onClose={() => {
            setReadingDoc(null);
            setReadingFocus(null);
          }}
        />
      )}
      {readingDoc === null && readingBook !== null && (
        <ContextReader
          book={readingBook}
          focus={readingFocus}
          ai={labAi}
          theme={theme}
          toggleTheme={toggleTheme}
          settings={displaySettings}
          updateSettings={updateDisplaySettings}
          resetSettings={resetDisplaySettings}
          onClose={() => {
            setReadingBook(null);
            setReadingFocus(null);
          }}
        />
      )}
    </div>
  );
}
