import {
  buildBookIndex,
  buildDocIndex,
  buildPdfDocIndex,
  getIndex,
  getIndexes,
  invalidateIndex,
  rememberIndex,
  loadActiveSourceIds,
  removeIndex,
} from "./indexes";
import type { IndexProgress } from "./indexes";
import { MekoEngine } from "./meko/engine";
import { NativeEngine } from "./native/engine";
import {
  deleteDoc,
  listIndexSummaries,
  listMemories,
  listClusters,
  putCluster,
  putDoc,
  putMemory,
  removeSourceFromClusters,
  saveContextConfig,
} from "./store";
import {
  INDEX_LIMITS,
  type Cluster,
  type ContextConfig,
  type ContextDoc,
  type ContextEngine,
  type DocumentIndex,
  type IndexSummary,
  type MemoryItem,
} from "./types";
import { errorMessage, newId, throwIfAborted } from "./util";

export async function resolveIndexes(sourceIds?: readonly string[]): Promise<DocumentIndex[]> {
  if (sourceIds !== undefined) return getIndexes(sourceIds);
  const summaries = await listIndexSummaries();
  const active = loadActiveSourceIds();
  const ids =
    active === null
      ? summaries.map((summary) => summary.sourceId)
      : summaries
          .filter((summary) => active.includes(summary.sourceId))
          .map((summary) => summary.sourceId);
  return getIndexes(ids);
}

export function createEngine(config: ContextConfig): ContextEngine {
  if (config.engine === "meko") return new MekoEngine(config);
  return new NativeEngine(resolveIndexes);
}

export async function activeSummaries(): Promise<IndexSummary[]> {
  return listIndexSummaries();
}

export interface AddDocResult {
  readonly doc: ContextDoc;
  readonly index: DocumentIndex;
}

export async function addContextDoc(
  name: string,
  text: string,
  options: {
    readonly onProgress?: (progress: IndexProgress) => void;
    readonly signal?: AbortSignal;
  } = {},
): Promise<AddDocResult> {
  const trimmedName = name.trim();
  if (trimmedName === "") throw new Error("Give the context document a file name.");
  if (!/\.(md|markdown|txt|text)$/i.test(trimmedName)) {
    throw new Error("Context documents must be Markdown (.md, .markdown) or plain text (.txt).");
  }
  if (text.trim() === "") throw new Error("That document is empty.");
  if (text.length > INDEX_LIMITS.maxDocChars) {
    throw new Error(
      `That document is ${Math.round(text.length / 1000)}k characters; the safety limit is ${Math.round(INDEX_LIMITS.maxDocChars / 1000)}k. Split it into smaller files.`,
    );
  }
  throwIfAborted(options.signal);
  const doc: ContextDoc = {
    id: newId("doc"),
    name: trimmedName,
    text,
    addedAt: Date.now(),
  };
  await putDoc(doc);
  try {
    const index = await buildDocIndex(doc, options);
    return { doc, index };
  } catch (cause) {
    await deleteDoc(doc.id);
    invalidateIndex(doc.id);
    throw cause;
  }
}

function isAbortError(cause: unknown): boolean {
  return (
    (cause instanceof Error || cause instanceof DOMException) && cause.name === "AbortError"
  );
}

async function addPdfContextDocFile(
  file: File,
  options: {
    readonly onProgress?: (progress: IndexProgress) => void;
    readonly signal?: AbortSignal;
  } = {},
): Promise<AddDocResult> {
  if (file.size > INDEX_LIMITS.maxPdfBytes) {
    throw new Error(
      `"${file.name}" is too large to index safely. Keep PDF context files under ${Math.round(INDEX_LIMITS.maxPdfBytes / 1_000_000)} MB.`,
    );
  }
  throwIfAborted(options.signal);
  const data = await file.arrayBuffer();
  throwIfAborted(options.signal);
  const id = newId("doc");
  const name = file.name.trim() === "" ? "document.pdf" : file.name.trim();
  let result;
  try {
    result = await buildPdfDocIndex(id, name, data, options);
  } catch (cause) {
    if (isAbortError(cause)) throw cause;
    throw new Error(`Could not index “${name}” as a PDF: ${errorMessage(cause)}`, { cause });
  }
  const doc: ContextDoc = {
    id,
    name,
    text: result.text,
    addedAt: Date.now(),
    format: "pdf",
    data,
  };
  try {
    await putDoc(doc);
  } catch (cause) {
    await removeIndex(id);
    throw cause;
  }
  return { doc, index: result.index };
}

export async function addContextDocFile(
  file: File,
  options: {
    readonly onProgress?: (progress: IndexProgress) => void;
    readonly signal?: AbortSignal;
  } = {},
): Promise<AddDocResult> {
  if (/\.pdf$/i.test(file.name) || file.type === "application/pdf") {
    return addPdfContextDocFile(file, options);
  }
  if (file.size > INDEX_LIMITS.maxDocChars * 2) {
    throw new Error(
      `"${file.name}" is too large to index safely. Keep markdown/text context files under ~${Math.round((INDEX_LIMITS.maxDocChars * 2) / 1_000_000)} MB or split them.`,
    );
  }
  const text = await file.text();
  return addContextDoc(file.name, text, options);
}

export async function removeContextDoc(id: string): Promise<void> {
  await deleteDoc(id);
  invalidateIndex(id);
  await removeSourceFromClusters(id);
}

export async function removeSourceIndex(sourceId: string): Promise<void> {
  await removeIndex(sourceId);
  await removeSourceFromClusters(sourceId);
}

export async function indexLibraryBook(
  entryId: string,
  options: {
    readonly onProgress?: (progress: IndexProgress) => void;
    readonly signal?: AbortSignal;
  } = {},
): Promise<DocumentIndex> {
  return buildBookIndex(entryId, options);
}

/** Upload an indexed source to Meko and remember which datapack holds it. */
export async function prepareSourceForMeko(
  index: DocumentIndex,
  config: ContextConfig,
  onProgress?: (message: string) => void,
): Promise<ContextConfig> {
  const engine = new MekoEngine(config);
  await engine.prepareSource(index, onProgress);
  const datapackId = config.mekoDatapackId.trim();
  const next: ContextConfig = {
    ...config,
    mekoPrepared: { ...config.mekoPrepared, [index.contentHash]: datapackId },
  };
  saveContextConfig(next);
  return next;
}

export function isPreparedForMeko(
  index: Pick<DocumentIndex, "contentHash">,
  config: ContextConfig,
): boolean {
  const datapack = config.mekoPrepared[index.contentHash];
  return datapack !== undefined && datapack !== "" && datapack === config.mekoDatapackId.trim();
}

/** Restore uploaded context docs, memory items, and clusters from a Desktop lab snapshot. */
export async function restoreContextSnapshot(snapshot: {
  readonly docs?: readonly ContextDoc[];
  readonly memories?: readonly MemoryItem[];
  readonly clusters?: readonly Cluster[];
}): Promise<void> {
  const docs = snapshot.docs ?? [];
  for (const doc of docs) {
    await putDoc(doc);
    const existing = await getIndex(doc.id);
    if (existing === undefined) {
      const index = await buildDocIndex(doc);
      rememberIndex(index);
    }
  }
  const memories = snapshot.memories ?? [];
  if (memories.length > 0) {
    const existingMemories = new Set((await listMemories()).map((item) => item.id));
    for (const item of memories) {
      if (!existingMemories.has(item.id)) {
        await putMemory(item);
        existingMemories.add(item.id);
      }
    }
  }
  const clusters = snapshot.clusters ?? [];
  if (clusters.length > 0) {
    const existingClusters = new Set((await listClusters()).map((cluster) => cluster.id));
    for (const cluster of clusters) {
      if (!existingClusters.has(cluster.id)) {
        await putCluster(cluster);
        existingClusters.add(cluster.id);
      }
    }
  }
}
