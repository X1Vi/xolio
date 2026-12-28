import { extractReadableFromHtml } from "./html";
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
  listDocs,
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

interface AddTextDocOptions {
  readonly onProgress?: (progress: IndexProgress) => void;
  readonly signal?: AbortSignal;
  readonly url?: string;
}

async function addTextContextDoc(
  name: string,
  text: string,
  options: AddTextDocOptions = {},
): Promise<AddDocResult> {
  const trimmedName = name.trim() === "" ? "linked-document" : name.trim();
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
    ...(options.url !== undefined ? { url: options.url } : {}),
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
  return addTextContextDoc(trimmedName, text, options);
}

function isAbortError(cause: unknown): boolean {
  return (cause instanceof Error || cause instanceof DOMException) && cause.name === "AbortError";
}

interface AddPdfDocOptions {
  readonly onProgress?: (progress: IndexProgress) => void;
  readonly signal?: AbortSignal;
  readonly url?: string;
}

async function addPdfContextDocBytes(
  name: string,
  data: ArrayBuffer,
  options: AddPdfDocOptions = {},
): Promise<AddDocResult> {
  if (data.byteLength > INDEX_LIMITS.maxPdfBytes) {
    throw new Error(
      `"${name}" is too large to index safely. Keep PDF context files under ${Math.round(INDEX_LIMITS.maxPdfBytes / 1_000_000)} MB.`,
    );
  }
  throwIfAborted(options.signal);
  const id = newId("doc");
  const baseName = name.trim() === "" ? "document.pdf" : name.trim();
  const pdfName = /\.pdf$/i.test(baseName) ? baseName : `${baseName}.pdf`;
  let result;
  try {
    result = await buildPdfDocIndex(id, pdfName, data, options);
  } catch (cause) {
    if (isAbortError(cause)) throw cause;
    throw new Error(`Could not index “${pdfName}” as a PDF: ${errorMessage(cause)}`, { cause });
  }
  const doc: ContextDoc = {
    id,
    name: pdfName,
    text: result.text,
    addedAt: Date.now(),
    format: "pdf",
    data,
    ...(options.url !== undefined ? { url: options.url } : {}),
  };
  try {
    await putDoc(doc);
  } catch (cause) {
    await removeIndex(id);
    throw cause;
  }
  return { doc, index: result.index };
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
  return addPdfContextDocBytes(file.name, data, options);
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

function filenameFromUrlString(value: string): string | null {
  try {
    const url = new URL(value);
    const segment = url.pathname
      .split("/")
      .filter((part) => part !== "")
      .pop();
    if (segment === undefined) return null;
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

function hostnameFromUrl(value: string): string {
  try {
    return new URL(value).hostname.replace(/^www\./, "");
  } catch {
    return "Linked page";
  }
}

export interface LinkFetchOptions {
  readonly onProgress?: (progress: IndexProgress) => void;
  readonly signal?: AbortSignal;
}

/** Fetch a public web page, text file, or PDF link and index it as a context source. */
export async function fetchLinkContextDoc(
  rawUrl: string,
  options: LinkFetchOptions = {},
): Promise<AddDocResult> {
  const trimmed = rawUrl.trim();
  if (trimmed === "") throw new Error("Paste a link first.");
  throwIfAborted(options.signal);
  options.onProgress?.({ message: "Fetching link…", fraction: 0.02 });
  let response: Response;
  try {
    response = await fetch(`/api/context/link?url=${encodeURIComponent(trimmed)}`, {
      method: "GET",
      ...(options.signal !== undefined ? { signal: options.signal } : {}),
    });
  } catch (cause) {
    if (isAbortError(cause)) throw cause;
    throw new Error("Could not reach the link service. Check your connection and try again.", {
      cause,
    });
  }
  if (!response.ok) {
    let message = `Could not fetch that link (HTTP ${response.status}).`;
    try {
      const body: unknown = await response.json();
      if (typeof body === "object" && body !== null) {
        const error = (body as { error?: unknown }).error;
        if (typeof error === "object" && error !== null) {
          const detail = (error as { message?: unknown }).message;
          if (typeof detail === "string" && detail.trim() !== "") message = detail;
        }
      }
    } catch {
      // keep the generic HTTP message
    }
    throw new Error(message);
  }
  const finalUrl = response.headers.get("X-Final-Url") ?? trimmed;
  const filenameHeader = response.headers.get("X-Filename");
  let filename = "";
  if (filenameHeader !== null && filenameHeader !== "") {
    try {
      filename = decodeURIComponent(filenameHeader);
    } catch {
      filename = filenameHeader;
    }
  }
  const contentType = (response.headers.get("Content-Type") ?? "").toLowerCase();
  const urlLooksPdf = /\.pdf(?:$|[?#])/i.test(finalUrl);
  if (contentType.includes("application/pdf") || urlLooksPdf) {
    const data = await response.arrayBuffer();
    const name =
      filename !== "" ? filename : (filenameFromUrlString(finalUrl) ?? "linked-document.pdf");
    return addPdfContextDocBytes(name, data, { ...options, url: finalUrl });
  }
  if (contentType.includes("text/html") || contentType.includes("application/xhtml+xml")) {
    const html = await response.text();
    options.onProgress?.({ message: "Extracting page text…", fraction: 0.4 });
    const page = extractReadableFromHtml(html, finalUrl);
    if (page.text.trim().length < 20) {
      throw new Error("Could not extract readable text from that link.");
    }
    const name = page.title.trim() === "" ? hostnameFromUrl(finalUrl) : page.title.trim();
    return addTextContextDoc(name, page.text, { ...options, url: finalUrl });
  }
  if (contentType.startsWith("text/")) {
    const text = await response.text();
    const name = filename !== "" ? filename : hostnameFromUrl(finalUrl);
    return addTextContextDoc(name, text, { ...options, url: finalUrl });
  }
  throw new Error(
    `That link is not a web page, text, or PDF (${contentType === "" ? "unknown content type" : contentType.split(";")[0]}).`,
  );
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
  const existingDocs = new Map((await listDocs()).map((doc) => [doc.id, doc]));
  for (const doc of docs) {
    const local = existingDocs.get(doc.id);
    // The Desktop snapshot intentionally omits binary PDF bytes. Never let a
    // weaker snapshot overwrite richer local data or its original URL.
    const merged: ContextDoc = {
      ...local,
      ...doc,
      ...(local?.data !== undefined ? { data: local.data } : {}),
      ...(doc.url !== undefined
        ? { url: doc.url }
        : local?.url !== undefined
          ? { url: local.url }
          : {}),
    };
    await putDoc(merged);
    const existing = await getIndex(doc.id);
    if (existing === undefined) {
      const index = await buildDocIndex(merged);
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
