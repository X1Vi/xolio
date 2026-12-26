import { getLibraryEntry } from "../lib/db";
import { openEntry } from "../lib/libraryOps";
import { buildIndexFromBook, buildIndexFromDoc, buildIndexFromPdfDoc } from "./extract";
import { clearBm25Cache } from "./native/retrieve";
import { deleteIndex, loadIndex, saveIndex } from "./store";
import type { ContextDoc, DocumentIndex } from "./types";
import { throwIfAborted } from "./util";

const MAX_CACHED_INDEXES = 3;
const indexCache = new Map<string, DocumentIndex>();

export function rememberIndex(index: DocumentIndex): void {
  indexCache.delete(index.sourceId);
  indexCache.set(index.sourceId, index);
  while (indexCache.size > MAX_CACHED_INDEXES) {
    const oldest = indexCache.keys().next().value;
    if (oldest === undefined) break;
    indexCache.delete(oldest);
  }
}

export async function getIndex(sourceId: string): Promise<DocumentIndex | undefined> {
  const cached = indexCache.get(sourceId);
  if (cached !== undefined) {
    indexCache.delete(sourceId);
    indexCache.set(sourceId, cached);
    return cached;
  }
  const stored = await loadIndex(sourceId);
  if (stored !== undefined) rememberIndex(stored);
  return stored;
}

export async function getIndexes(sourceIds: readonly string[]): Promise<DocumentIndex[]> {
  const indexes: DocumentIndex[] = [];
  for (const id of sourceIds) {
    const index = await getIndex(id);
    if (index !== undefined) indexes.push(index);
  }
  return indexes;
}

export function invalidateIndex(sourceId?: string): void {
  if (sourceId === undefined) indexCache.clear();
  else indexCache.delete(sourceId);
  clearBm25Cache();
}

export async function removeIndex(sourceId: string): Promise<void> {
  invalidateIndex(sourceId);
  await deleteIndex(sourceId);
}

export interface IndexProgress {
  readonly message: string;
  readonly fraction?: number;
}

/** Extract and index a library book, storing only the derived index. */
export async function buildBookIndex(
  entryId: string,
  options: {
    readonly onProgress?: (progress: IndexProgress) => void;
    readonly signal?: AbortSignal;
  } = {},
): Promise<DocumentIndex> {
  const entry = await getLibraryEntry(entryId);
  if (entry === undefined) {
    throw new Error(
      "That library book is no longer available. Refresh your library and try again.",
    );
  }
  throwIfAborted(options.signal);
  options.onProgress?.({ message: `Opening ${entry.name}…`, fraction: 0.02 });
  const book = await openEntry(entry);
  throwIfAborted(options.signal);
  const index = await buildIndexFromBook(entry.id, book, options);
  throwIfAborted(options.signal);
  await saveIndex(index);
  rememberIndex(index);
  return index;
}

export async function buildDocIndex(
  doc: ContextDoc,
  options: {
    readonly onProgress?: (progress: IndexProgress) => void;
    readonly signal?: AbortSignal;
  } = {},
): Promise<DocumentIndex> {
  const index = await buildIndexFromDoc(doc, options);
  throwIfAborted(options.signal);
  await saveIndex(index);
  rememberIndex(index);
  return index;
}

export interface PdfDocIndexResult {
  readonly index: DocumentIndex;
  readonly text: string;
}

/** Extract and index an uploaded PDF context document, saving the derived index. */
export async function buildPdfDocIndex(
  docId: string,
  name: string,
  data: ArrayBuffer,
  options: {
    readonly onProgress?: (progress: IndexProgress) => void;
    readonly signal?: AbortSignal;
  } = {},
): Promise<PdfDocIndexResult> {
  const result = await buildIndexFromPdfDoc(docId, name, data, options);
  throwIfAborted(options.signal);
  if (result.text.trim() === "") {
    throw new Error("No extractable text was found in that PDF — it may be a scanned image PDF.");
  }
  await saveIndex(result.index);
  rememberIndex(result.index);
  return result;
}

// ── Active source selection (localStorage) ─────────────────────────────────

const ACTIVE_KEY = "xolio-context-active";

/** Returns null when every indexed source is included (the default). */
export function loadActiveSourceIds(): string[] | null {
  try {
    if (typeof window === "undefined") return null;
    const raw = window.localStorage.getItem(ACTIVE_KEY);
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return null;
    return parsed.filter((value): value is string => typeof value === "string");
  } catch {
    return null;
  }
}

export function saveActiveSourceIds(ids: readonly string[] | null): void {
  try {
    if (typeof window === "undefined") return;
    if (ids === null) window.localStorage.removeItem(ACTIVE_KEY);
    else window.localStorage.setItem(ACTIVE_KEY, JSON.stringify(ids));
  } catch {
    // storage unavailable
  }
}

/** Make sure a newly added source is included in retrieval. */
export function ensureSourceActive(sourceId: string): void {
  const active = loadActiveSourceIds();
  if (active === null || active.includes(sourceId)) return;
  saveActiveSourceIds([...active, sourceId]);
}
