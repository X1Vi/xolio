import type { ClaimCheck } from "./claims";
import { listClusters, listDocs, listMemories } from "./store";
import type {
  AgentRunResult,
  ChatTurn,
  Cluster,
  ContextDoc,
  IndexSummary,
  MemoryItem,
} from "./types";

const HANDLE_DB = "xolio-context-handles";
const HANDLE_STORE = "handles";
const HANDLE_KEY = "desktop-folder";
export const XOLIO_LAB_FILE = "xolio-lab.json";

export type ChatMode = "team" | "tutor" | "researcher" | "examiner" | "deep";

export interface ChatRecord extends AgentRunResult {
  readonly id: string;
  readonly createdAt: number;
  /** Last time this record was edited, such as after a review or follow-up suggestions. */
  readonly updatedAt?: number;
  readonly sessionId: string;
  readonly mode: ChatMode;
  readonly useMemory: boolean;
  readonly sourceIds?: readonly string[];
  readonly clusterIds?: readonly string[];
  readonly webSearch?: boolean;
  /** Public MCP connector ids selected for this question via @ mention or Options. */
  readonly mcpConnectorIds?: readonly string[];
  /** Earlier turns in the same conversation thread supplied as context for this question. */
  readonly history?: readonly ChatTurn[];
  /** Saved chats (auto from the same clusters + manual picks) used as context for this question. */
  readonly contextChatIds?: readonly string[];
  /** Effective clusters whose recent chats were remembered as context automatically. */
  readonly contextClusterIds?: readonly string[];
  /** Claim-level citation check results (AI-assisted, not a guarantee). */
  readonly claimChecks?: readonly ClaimCheck[];
  readonly recommendations?: readonly string[];
  readonly recommendationUsage?: {
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly costUsd: number | null;
    readonly latencyMs: number;
    readonly model: string;
  };
}

export interface LabFileData {
  readonly version: 1;
  readonly updatedAt: string;
  readonly lastChatId?: string | null;
  readonly clusters?: readonly Cluster[];
  readonly chats: readonly ChatRecord[];
  readonly memories: readonly MemoryItem[];
  readonly sources: readonly IndexSummary[];
  readonly docs: readonly ContextDoc[];
}

export interface DesktopFolderInfo {
  readonly supported: boolean;
  readonly connected: boolean;
  readonly needsPermission: boolean;
  readonly folderName: string;
}

interface PermissionCapableDirectory {
  readonly name: string;
  getFileHandle(
    name: string,
    options?: { readonly create?: boolean },
  ): Promise<LabWritableFileHandle>;
  queryPermission?(descriptor?: {
    readonly mode?: "read" | "readwrite";
  }): Promise<string>;
  requestPermission?(descriptor?: {
    readonly mode?: "read" | "readwrite";
  }): Promise<string>;
}

interface LabWritableFileHandle {
  getFile(): Promise<File>;
  createWritable(): Promise<{
    write(data: string): Promise<void>;
    close(): Promise<void>;
  }>;
}

interface DirectoryPickerWindow extends Window {
  showDirectoryPicker?: (options?: {
    readonly id?: string;
    readonly mode?: "read" | "readwrite";
    readonly startIn?: string;
  }) => Promise<FileSystemDirectoryHandle>;
}

let activeHandle: PermissionCapableDirectory | null = null;
let activeConnected = false;

export function isDesktopFolderSupported(): boolean {
  if (typeof window === "undefined") return false;
  return (
    typeof (window as DirectoryPickerWindow).showDirectoryPicker === "function"
  );
}

export function getDesktopFolderInfo(): DesktopFolderInfo {
  return {
    supported: isDesktopFolderSupported(),
    connected: activeHandle !== null && activeConnected,
    needsPermission: activeHandle !== null && !activeConnected,
    folderName: activeHandle?.name ?? "",
  };
}

function openHandleDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is not available in this environment."));
      return;
    }
    const request = indexedDB.open(HANDLE_DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(HANDLE_STORE)) {
        db.createObjectStore(HANDLE_STORE);
      }
    };
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(
        request.error ?? new Error("Could not open the desktop handle store."),
      );
    };
  });
}

async function storeHandle(handle: PermissionCapableDirectory): Promise<void> {
  try {
    const db = await openHandleDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE, "readwrite");
      tx.objectStore(HANDLE_STORE).put(handle, HANDLE_KEY);
      tx.oncomplete = () => {
        resolve();
      };
      tx.onerror = () => {
        reject(tx.error ?? new Error("Could not remember the Desktop folder."));
      };
      tx.onabort = () => {
        reject(tx.error ?? new Error("Could not remember the Desktop folder."));
      };
    });
    db.close();
  } catch {
    // Remembering the handle is a convenience; the connected folder still works this session.
  }
}

async function loadStoredHandle(): Promise<PermissionCapableDirectory | null> {
  try {
    const db = await openHandleDb();
    const handle = await new Promise<PermissionCapableDirectory | null>(
      (resolve, reject) => {
        const tx = db.transaction(HANDLE_STORE, "readonly");
        const request = tx.objectStore(HANDLE_STORE).get(HANDLE_KEY);
        request.onsuccess = () => {
          const value: unknown = request.result;
          resolve(
            typeof value === "object" && value !== null
              ? (value as PermissionCapableDirectory)
              : null,
          );
        };
        request.onerror = () => {
          reject(
            request.error ??
              new Error("Could not read the saved Desktop folder."),
          );
        };
      },
    );
    db.close();
    return handle;
  } catch {
    return null;
  }
}

async function checkPermission(
  handle: PermissionCapableDirectory,
): Promise<boolean> {
  if (typeof handle.queryPermission !== "function") return true;
  try {
    return (await handle.queryPermission({ mode: "readwrite" })) === "granted";
  } catch {
    return false;
  }
}

export async function restoreDesktopFolder(): Promise<DesktopFolderInfo> {
  if (!isDesktopFolderSupported()) return getDesktopFolderInfo();
  const handle = await loadStoredHandle();
  if (handle === null) return getDesktopFolderInfo();
  activeHandle = handle;
  activeConnected = await checkPermission(handle);
  return getDesktopFolderInfo();
}

/** Re-read the browser's current permission for the remembered Desktop folder. */
export async function refreshDesktopFolderInfo(): Promise<DesktopFolderInfo> {
  if (activeHandle === null) return getDesktopFolderInfo();
  activeConnected = await checkPermission(activeHandle);
  return getDesktopFolderInfo();
}

/**
 * Ask the browser not to evict local chat data when storage is tight. This is a
 * best-effort request; chats still work when the browser declines it.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    const storage = (
      typeof navigator === "undefined" ? undefined : navigator.storage
    ) as Partial<StorageManager> | undefined;
    if (storage === undefined || typeof storage.persist !== "function")
      return false;
    if (typeof storage.persisted === "function" && (await storage.persisted()))
      return true;
    return await storage.persist();
  } catch {
    return false;
  }
}

export async function chooseDesktopFolder(): Promise<DesktopFolderInfo> {
  if (typeof window === "undefined") {
    throw new Error("Desktop folder access is only available in the browser.");
  }
  const picker = (window as DirectoryPickerWindow).showDirectoryPicker;
  if (typeof picker !== "function") {
    throw new Error(
      "This browser cannot access Desktop folders. Use Chrome or Edge on localhost or HTTPS.",
    );
  }
  const handle = (await picker({
    id: "xolio-lab",
    mode: "readwrite",
    startIn: "desktop",
  })) as unknown as PermissionCapableDirectory;
  activeHandle = handle;
  activeConnected = await checkPermission(handle);
  if (!activeConnected && typeof handle.requestPermission === "function") {
    // A freshly picked handle is normally already granted; ask explicitly if not.
    try {
      activeConnected =
        (await handle.requestPermission({ mode: "readwrite" })) === "granted";
    } catch {
      activeConnected = false;
    }
  } else if (!activeConnected) {
    activeConnected = true;
  }
  await storeHandle(handle);
  return getDesktopFolderInfo();
}

export async function reconnectDesktopFolder(): Promise<DesktopFolderInfo> {
  if (activeHandle === null) return restoreDesktopFolder();
  if (activeConnected) return getDesktopFolderInfo();
  if (typeof activeHandle.requestPermission === "function") {
    try {
      activeConnected =
        (await activeHandle.requestPermission({ mode: "readwrite" })) ===
        "granted";
    } catch {
      activeConnected = false;
    }
  } else {
    activeConnected = await checkPermission(activeHandle);
  }
  return getDesktopFolderInfo();
}

export function buildLabFileData(input: {
  readonly chats: readonly ChatRecord[];
  readonly memories: readonly MemoryItem[];
  readonly sources: readonly IndexSummary[];
  readonly docs: readonly ContextDoc[];
  readonly clusters?: readonly Cluster[];
  readonly lastChatId?: string | null;
  readonly now?: Date;
}): LabFileData {
  return {
    version: 1,
    updatedAt: (input.now ?? new Date()).toISOString(),
    lastChatId: input.lastChatId ?? null,
    clusters: [...(input.clusters ?? [])],
    chats: [...input.chats],
    memories: [...input.memories],
    sources: [...input.sources],
    // PDF bytes stay in IndexedDB; the Desktop snapshot keeps readable text and
    // source metadata (format/url) so restoring does not lose provenance.
    docs: input.docs.map((doc) => ({
      id: doc.id,
      name: doc.name,
      text: doc.text,
      addedAt: doc.addedAt,
      ...(doc.format !== undefined ? { format: doc.format } : {}),
      ...(doc.url !== undefined ? { url: doc.url } : {}),
    })),
  };
}

/** Merge local and Desktop copies of chats, keeping the newest version of each id. */
export function mergeChatRecords(
  local: readonly ChatRecord[],
  desktop: readonly ChatRecord[],
): ChatRecord[] {
  const merged = new Map<string, ChatRecord>();
  for (const chat of local) merged.set(chat.id, chat);
  for (const chat of desktop) {
    const existing = merged.get(chat.id);
    const incomingTime = chat.updatedAt ?? chat.createdAt;
    const existingTime =
      existing === undefined
        ? -Infinity
        : (existing.updatedAt ?? existing.createdAt);
    if (existing === undefined || incomingTime >= existingTime) {
      merged.set(chat.id, chat);
    }
  }
  return [...merged.values()].sort((a, b) => a.createdAt - b.createdAt);
}

function normalizeChatRecord(value: unknown): ChatRecord | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Partial<ChatRecord>;
  if (
    typeof record.id !== "string" ||
    typeof record.question !== "string" ||
    typeof record.answer !== "string" ||
    typeof record.createdAt !== "number"
  ) {
    return null;
  }
  return record as ChatRecord;
}

function isNotFoundError(cause: unknown): boolean {
  return (
    (cause instanceof DOMException || cause instanceof Error) &&
    (cause.name === "NotFoundError" || cause.name === "AbortError")
  );
}

/** Parse and validate an `xolio-lab.json` snapshot without touching browser storage. */
export function parseLabFileData(text: string): LabFileData {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("xolio-lab.json is not valid JSON. It was left untouched.");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("xolio-lab.json is not a Xolio Lab snapshot. It was left untouched.");
  }
  const record = parsed as Record<string, unknown>;
  if (!Array.isArray(record["chats"]) && !Array.isArray(record["docs"])) {
    throw new Error("xolio-lab.json is missing its chats/docs data. It was left untouched.");
  }
  const rawChats = Array.isArray(record["chats"]) ? record["chats"] : [];
  const chats: ChatRecord[] = [];
  for (const item of rawChats) {
    const chat = normalizeChatRecord(item);
    if (chat !== null) chats.push(chat);
  }
  return {
    version: 1,
    updatedAt: typeof record["updatedAt"] === "string" ? record["updatedAt"] : "",
    lastChatId:
      typeof record["lastChatId"] === "string" && record["lastChatId"] !== ""
        ? record["lastChatId"]
        : null,
    clusters: Array.isArray(record["clusters"]) ? (record["clusters"] as Cluster[]) : [],
    chats,
    memories: Array.isArray(record["memories"]) ? (record["memories"] as MemoryItem[]) : [],
    sources: Array.isArray(record["sources"]) ? (record["sources"] as IndexSummary[]) : [],
    docs: Array.isArray(record["docs"]) ? (record["docs"] as ContextDoc[]) : [],
  };
}

export async function readDesktopLabData(): Promise<LabFileData | null> {
  if (activeHandle === null || !activeConnected) return null;
  let text: string;
  try {
    const handle = await activeHandle.getFileHandle(XOLIO_LAB_FILE, {
      create: false,
    });
    const file = await handle.getFile();
    text = await file.text();
  } catch (cause) {
    if (isNotFoundError(cause)) return null;
    throw new Error("Could not read xolio-lab.json from the Desktop folder.", { cause });
  }
  if (text.trim() === "") return null;
  return parseLabFileData(text);
}

export async function readDesktopChats(): Promise<readonly ChatRecord[]> {
  const data = await readDesktopLabData();
  return data?.chats ?? [];
}

let desktopWriteChain: Promise<unknown> = Promise.resolve();

export function writeDesktopLabData(
  chats: readonly ChatRecord[],
  summaries: readonly IndexSummary[],
  lastChatId: string | null = null,
  clusters?: readonly Cluster[],
): Promise<boolean> {
  const write = async (): Promise<boolean> => {
    if (activeHandle === null || !activeConnected) return false;
    const [memories, docs, storedClusters] = await Promise.all([
      listMemories(),
      listDocs(),
      clusters !== undefined ? Promise.resolve(clusters) : listClusters(),
    ]);
    const data = buildLabFileData({
      chats,
      memories,
      sources: summaries,
      docs,
      clusters: storedClusters,
      lastChatId,
    });
    const handle = await activeHandle.getFileHandle(XOLIO_LAB_FILE, {
      create: true,
    });
    const writable = await handle.createWritable();
    await writable.write(`${JSON.stringify(data, null, 2)}\n`);
    await writable.close();
    return true;
  };
  const pending = desktopWriteChain.then(write, write);
  desktopWriteChain = pending.then(
    () => undefined,
    () => undefined,
  );
  return pending;
}

async function nextAvailableFileName(safeName: string): Promise<string> {
  if (activeHandle === null) return safeName;
  const dot = safeName.lastIndexOf(".");
  const base = dot > 0 ? safeName.slice(0, dot) : safeName;
  const extension = dot > 0 ? safeName.slice(dot) : "";
  for (let attempt = 1; attempt <= 500; attempt += 1) {
    const candidate = attempt === 1 ? safeName : `${base} (${attempt})${extension}`;
    try {
      await activeHandle.getFileHandle(candidate, { create: false });
    } catch (cause) {
      if ((cause as { readonly name?: string } | null)?.name === "NotFoundError") {
        return candidate;
      }
      throw cause;
    }
  }
  throw new Error("Could not find an unused file name in the Desktop folder.");
}

/** Write a text file to the connected folder without overwriting an existing file. */
export async function writeDesktopFile(
  filename: string,
  text: string,
): Promise<string | null> {
  const root = activeHandle;
  if (root === null || !activeConnected) return null;
  const safeName = filename.replace(/[\\/]/g, "-").trim();
  if (safeName === "" || safeName === "." || safeName === "..") {
    throw new Error("Choose a valid Markdown file name.");
  }
  const write = async (): Promise<string> => {
    const available = await nextAvailableFileName(safeName);
    const handle = await root.getFileHandle(available, { create: true });
    const writable = await handle.createWritable();
    await writable.write(text);
    await writable.close();
    return available;
  };
  const pending = desktopWriteChain.then(write, write);
  desktopWriteChain = pending.then(
    () => undefined,
    () => undefined,
  );
  return pending;
}
