import type { LearningEvent } from "./analytics";
import type { AtlasGraph } from "./atlas";
import type { ChatRecord } from "./desktopStore";
import {
  DEFAULT_CONTEXT_CONFIG,
  type BenchBatch,
  type BenchRunRecord,
  type Cluster,
  type ContextConfig,
  type ContextDoc,
  type DocumentIndex,
  type IndexSummary,
  type MemoryItem,
  type MemoryScope,
  summarizeIndex,
} from "./types";

const DB_NAME = "xolio-context";
const DB_VERSION = 5;
export const STORE_INDEXES = "indexes";
export const STORE_INDEX_SUMMARIES = "indexSummaries";
export const STORE_DOCS = "docs";
export const STORE_MEMORIES = "memories";
export const STORE_BENCH_RUNS = "benchRuns";
export const STORE_BENCH_BATCHES = "benchBatches";
export const STORE_STEPS = "steps";
export const STORE_CLUSTERS = "clusters";
/** Local mirror of saved Lab chats so history survives even without Desktop permission. */
export const STORE_CHATS = "chats";
/** Cached Atlas knowledge graphs, one per cluster (keyPath: clusterId). */
export const STORE_ATLAS_GRAPHS = "atlasGraphs";
/** Local-only learning analytics events (keyPath: id, index: ts). */
export const STORE_ANALYTICS_EVENTS = "analyticsEvents";

const CONFIG_KEY = "xolio-context-config";

let dbPromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(
      new Error("IndexedDB is not available in this environment."),
    );
  }
  if (dbPromise !== null) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_INDEXES)) {
        db.createObjectStore(STORE_INDEXES, { keyPath: "sourceId" });
      }
      if (!db.objectStoreNames.contains(STORE_INDEX_SUMMARIES)) {
        db.createObjectStore(STORE_INDEX_SUMMARIES, { keyPath: "sourceId" });
      }
      if (!db.objectStoreNames.contains(STORE_DOCS)) {
        db.createObjectStore(STORE_DOCS, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_MEMORIES)) {
        db.createObjectStore(STORE_MEMORIES, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_BENCH_RUNS)) {
        const store = db.createObjectStore(STORE_BENCH_RUNS, { keyPath: "id" });
        store.createIndex("batchId", "batchId", { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_BENCH_BATCHES)) {
        db.createObjectStore(STORE_BENCH_BATCHES, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_STEPS)) {
        db.createObjectStore(STORE_STEPS, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_CLUSTERS)) {
        db.createObjectStore(STORE_CLUSTERS, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_CHATS)) {
        db.createObjectStore(STORE_CHATS, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_ATLAS_GRAPHS)) {
        db.createObjectStore(STORE_ATLAS_GRAPHS, { keyPath: "clusterId" });
      }
      if (!db.objectStoreNames.contains(STORE_ANALYTICS_EVENTS)) {
        const store = db.createObjectStore(STORE_ANALYTICS_EVENTS, { keyPath: "id" });
        store.createIndex("ts", "ts", { unique: false });
      }
    };
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(
        request.error ?? new Error("Could not open the context database."),
      );
    };
  }).catch((cause: unknown) => {
    dbPromise = null;
    throw cause;
  });
  return dbPromise;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(request.error ?? new Error("Context database request failed."));
    };
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => {
      resolve();
    };
    tx.onerror = () => {
      reject(tx.error ?? new Error("Context database transaction failed."));
    };
    tx.onabort = () => {
      reject(
        tx.error ?? new Error("Context database transaction was aborted."),
      );
    };
  });
}

async function getOne(storeName: string, key: IDBValidKey): Promise<unknown> {
  const db = await openDatabase();
  const tx = db.transaction(storeName, "readonly");
  return requestResult(tx.objectStore(storeName).get(key));
}

async function getAll<T>(storeName: string): Promise<T[]> {
  const db = await openDatabase();
  const tx = db.transaction(storeName, "readonly");
  return (await requestResult(tx.objectStore(storeName).getAll())) as T[];
}

async function putOne(storeName: string, value: unknown): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(storeName, "readwrite");
  tx.objectStore(storeName).put(value);
  await transactionDone(tx);
}

async function deleteOne(storeName: string, key: IDBValidKey): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(storeName, "readwrite");
  tx.objectStore(storeName).delete(key);
  await transactionDone(tx);
}

// ── Indexes ────────────────────────────────────────────────────────────────

export async function loadIndex(
  sourceId: string,
): Promise<DocumentIndex | undefined> {
  return (await getOne(STORE_INDEXES, sourceId)) as DocumentIndex | undefined;
}

export async function saveIndex(index: DocumentIndex): Promise<void> {
  await putOne(STORE_INDEXES, index);
  await putOne(STORE_INDEX_SUMMARIES, summarizeIndex(index));
}

export async function listIndexes(): Promise<DocumentIndex[]> {
  return getAll<DocumentIndex>(STORE_INDEXES).then((list) =>
    list.sort((a, b) => b.builtAt - a.builtAt),
  );
}

export async function listIndexSummaries(): Promise<IndexSummary[]> {
  const summaries = await getAll<IndexSummary>(STORE_INDEX_SUMMARIES);
  // Rebuild missing summaries for indexes created before summaries existed.
  const missing = (await getAll<DocumentIndex>(STORE_INDEXES)).filter(
    (index) =>
      !summaries.some((summary) => summary.sourceId === index.sourceId),
  );
  for (const index of missing) {
    const summary = summarizeIndex(index);
    await putOne(STORE_INDEX_SUMMARIES, summary);
    summaries.push(summary);
  }
  return summaries.sort((a, b) => b.builtAt - a.builtAt);
}

export async function deleteIndex(sourceId: string): Promise<void> {
  await deleteOne(STORE_INDEXES, sourceId);
  await deleteOne(STORE_INDEX_SUMMARIES, sourceId);
}

// ── Context docs (uploaded markdown/txt) ──────────────────────────────────

export function listDocs(): Promise<ContextDoc[]> {
  return getAll<ContextDoc>(STORE_DOCS).then((list) =>
    list.sort((a, b) => b.addedAt - a.addedAt),
  );
}

export function putDoc(doc: ContextDoc): Promise<void> {
  return putOne(STORE_DOCS, doc);
}

export async function deleteDoc(id: string): Promise<void> {
  await deleteOne(STORE_DOCS, id);
  await deleteIndex(id);
}

// ── Clusters (many-to-many concept groups) ─────────────────────────────────

export async function listClusters(): Promise<Cluster[]> {
  const clusters = await getAll<Cluster>(STORE_CLUSTERS);
  return clusters.sort(
    (a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name),
  );
}

export async function getCluster(id: string): Promise<Cluster | undefined> {
  return (await getOne(STORE_CLUSTERS, id)) as Cluster | undefined;
}

export function putCluster(cluster: Cluster): Promise<void> {
  return putOne(STORE_CLUSTERS, cluster);
}

export function deleteCluster(id: string): Promise<void> {
  return deleteOne(STORE_CLUSTERS, id);
}

/** Remove a source from every cluster without deleting the clusters or other sources. */
export async function removeSourceFromClusters(
  sourceId: string,
): Promise<void> {
  const clusters = await listClusters();
  for (const cluster of clusters) {
    if (!cluster.sourceIds.includes(sourceId)) continue;
    await putOne(STORE_CLUSTERS, {
      ...cluster,
      sourceIds: cluster.sourceIds.filter((id) => id !== sourceId),
      updatedAt: Date.now(),
    });
  }
}

// ── Memories ───────────────────────────────────────────────────────────────

export function putMemory(item: MemoryItem): Promise<void> {
  return putOne(STORE_MEMORIES, item);
}

export async function getMemory(id: string): Promise<MemoryItem | undefined> {
  return (await getOne(STORE_MEMORIES, id)) as MemoryItem | undefined;
}

export async function listMemories(filter?: {
  scope?: MemoryScope;
  sourceId?: string;
  sessionId?: string;
}): Promise<MemoryItem[]> {
  const all = await getAll<MemoryItem>(STORE_MEMORIES);
  return all
    .filter((item) => {
      if (filter?.scope !== undefined && item.scope !== filter.scope)
        return false;
      if (filter?.sourceId !== undefined && item.sourceId !== filter.sourceId)
        return false;
      if (
        filter?.sessionId !== undefined &&
        item.sessionId !== filter.sessionId
      )
        return false;
      return true;
    })
    .sort((a, b) => b.createdAt - a.createdAt);
}

export function deleteMemory(id: string): Promise<void> {
  return deleteOne(STORE_MEMORIES, id);
}

export async function deleteMemoriesWhere(
  predicate: (item: MemoryItem) => boolean,
): Promise<number> {
  const all = await getAll<MemoryItem>(STORE_MEMORIES);
  let count = 0;
  for (const item of all) {
    if (predicate(item)) {
      await deleteOne(STORE_MEMORIES, item.id);
      count += 1;
    }
  }
  return count;
}

// ── Benchmarks ─────────────────────────────────────────────────────────────

export function putBenchRun(run: BenchRunRecord): Promise<void> {
  return putOne(STORE_BENCH_RUNS, run);
}

export async function listBenchRuns(
  batchId: string,
): Promise<BenchRunRecord[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_BENCH_RUNS, "readonly");
  const index = tx.objectStore(STORE_BENCH_RUNS).index("batchId");
  return (await requestResult(index.getAll(batchId))) as BenchRunRecord[];
}

export function putBenchBatch(batch: BenchBatch): Promise<void> {
  return putOne(STORE_BENCH_BATCHES, batch);
}

export async function listBenchBatches(): Promise<BenchBatch[]> {
  const list = await getAll<BenchBatch>(STORE_BENCH_BATCHES);
  return list.sort((a, b) => b.createdAt - a.createdAt);
}

export function saveStep(id: string, value: unknown): Promise<void> {
  return putOne(STORE_STEPS, { id, value });
}

// ── Local chat mirror ──────────────────────────────────────────────────────

export function listLocalChats(): Promise<ChatRecord[]> {
  return getAll<ChatRecord>(STORE_CHATS);
}

/** Replace the local chat mirror in one transaction. */
export async function replaceLocalChats(
  chats: readonly ChatRecord[],
): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_CHATS, "readwrite");
  const store = tx.objectStore(STORE_CHATS);
  store.clear();
  for (const chat of chats) store.put(chat);
  await transactionDone(tx);
}

// ── Atlas graphs (local cache) ─────────────────────────────────────────────

export function getAtlasGraph(clusterId: string): Promise<AtlasGraph | undefined> {
  return getOne(STORE_ATLAS_GRAPHS, clusterId) as Promise<AtlasGraph | undefined>;
}

export function putAtlasGraph(graph: AtlasGraph): Promise<void> {
  return putOne(STORE_ATLAS_GRAPHS, graph);
}

export function deleteAtlasGraph(clusterId: string): Promise<void> {
  return deleteOne(STORE_ATLAS_GRAPHS, clusterId);
}

export async function listAtlasGraphs(): Promise<AtlasGraph[]> {
  const list = await getAll<AtlasGraph>(STORE_ATLAS_GRAPHS);
  return list.sort((a, b) => b.builtAt - a.builtAt);
}

// ── Local learning analytics (IndexedDB, never uploaded) ───────────────────

/** Append an event and keep only the newest `maxEvents` records. */
export async function appendAnalyticsEvent(
  event: LearningEvent,
  maxEvents = 2000,
): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_ANALYTICS_EVENTS, "readwrite");
  const store = tx.objectStore(STORE_ANALYTICS_EVENTS);
  store.put(event);
  const countRequest = store.count();
  countRequest.onsuccess = () => {
    let excess = countRequest.result - maxEvents;
    if (excess <= 0) return;
    const cursorRequest = store.index("ts").openCursor();
    cursorRequest.onsuccess = () => {
      const cursor = cursorRequest.result;
      if (cursor === null || excess <= 0) return;
      cursor.delete();
      excess -= 1;
      cursor.continue();
    };
  };
  await transactionDone(tx);
}

export async function listAnalyticsEvents(): Promise<LearningEvent[]> {
  const events = await getAll<LearningEvent>(STORE_ANALYTICS_EVENTS);
  return events.sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id));
}

export async function clearAnalyticsEvents(): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_ANALYTICS_EVENTS, "readwrite");
  tx.objectStore(STORE_ANALYTICS_EVENTS).clear();
  await transactionDone(tx);
}

// ── Config (localStorage) ──────────────────────────────────────────────────

function sanitizedContextConfig(
  config: ContextConfig,
): Omit<ContextConfig, "mekoApiKey"> {
  const rest = { ...config };
  Reflect.deleteProperty(rest, "mekoApiKey");
  return rest;
}

function readSessionMekoKey(): string {
  try {
    return window.sessionStorage.getItem("xolio-context-meko-key") ?? "";
  } catch {
    return "";
  }
}

function writeSessionMekoKey(key: string): void {
  try {
    if (key.trim() === "")
      window.sessionStorage.removeItem("xolio-context-meko-key");
    else window.sessionStorage.setItem("xolio-context-meko-key", key.trim());
  } catch {
    // Key remains usable in memory for this page session.
  }
}

export function loadContextConfig(): ContextConfig {
  try {
    if (typeof window === "undefined") return { ...DEFAULT_CONTEXT_CONFIG };
    const raw = window.localStorage.getItem(CONFIG_KEY);
    const sessionKey = readSessionMekoKey();
    if (raw === null) {
      return {
        ...DEFAULT_CONTEXT_CONFIG,
        mekoApiKey: sessionKey,
        profileId: ensureProfileId(),
      };
    }
    const parsed = JSON.parse(raw) as Partial<ContextConfig>;
    const legacyKey =
      typeof parsed.mekoApiKey === "string" ? parsed.mekoApiKey : "";
    const config: ContextConfig = {
      engine: parsed.engine === "meko" ? "meko" : "native",
      mekoApiKey: sessionKey || legacyKey,
      mekoAccountId:
        typeof parsed.mekoAccountId === "string" ? parsed.mekoAccountId : "",
      mekoDatapackId:
        typeof parsed.mekoDatapackId === "string" ? parsed.mekoDatapackId : "",
      mekoProxyUrl:
        typeof parsed.mekoProxyUrl === "string" ? parsed.mekoProxyUrl : "",
      profileId:
        typeof parsed.profileId === "string" && parsed.profileId !== ""
          ? parsed.profileId
          : ensureProfileId(),
      mekoPrepared: normalizePrepared(parsed.mekoPrepared),
    };
    if (
      legacyKey !== "" ||
      (parsed as Record<string, unknown>)["mekoApiKey"] !== undefined
    ) {
      // Migrate legacy plaintext config: key moves to the tab session, never localStorage.
      writeSessionMekoKey(config.mekoApiKey);
      window.localStorage.setItem(
        CONFIG_KEY,
        JSON.stringify(sanitizedContextConfig(config)),
      );
    }
    return config;
  } catch {
    return { ...DEFAULT_CONTEXT_CONFIG, profileId: ensureProfileId() };
  }
}

function normalizePrepared(value: unknown): Record<string, string> {
  if (typeof value !== "object" || value === null) return {};
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === "string") out[key] = entry;
  }
  return out;
}

function ensureProfileId(): string {
  try {
    const key = "xolio-context-profile";
    const existing = window.localStorage.getItem(key);
    if (existing !== null && existing !== "") return existing;
    const id = `p_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
    window.localStorage.setItem(key, id);
    return id;
  } catch {
    return "p_local";
  }
}

export function saveContextConfig(config: ContextConfig): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(
      CONFIG_KEY,
      JSON.stringify(sanitizedContextConfig(config)),
    );
    writeSessionMekoKey(config.mekoApiKey);
  } catch {
    // storage unavailable — config still works in memory for this session
  }
}
