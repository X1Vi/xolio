import * as pdfjs from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { Book } from "../lib/books";
import { openEpub, type EpubNavItem } from "../lib/epub";
import { IndexBuilder } from "./chunk";
import {
  INDEX_LIMITS,
  type BookFormat,
  type ContextDoc,
  type DocumentIndex,
  type SourceRef,
} from "./types";
import { errorMessage, throwIfAborted, yieldToUi } from "./util";

if (pdfjs.GlobalWorkerOptions.workerSrc === "") {
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

export interface ExtractProgress {
  readonly message: string;
  readonly fraction?: number;
}

export interface ExtractOptions {
  readonly onProgress?: (progress: ExtractProgress) => void;
  readonly signal?: AbortSignal;
}

export async function sha256Hex(input: string | ArrayBuffer | Uint8Array): Promise<string> {
  const raw = typeof input === "string" ? new TextEncoder().encode(input) : input;
  // Copy into a plain ArrayBuffer-backed view so crypto.subtle accepts it under
  // strict TypeScript DOM typings (and works when input is a SharedArrayBuffer view).
  const bytes = new Uint8Array(raw.byteLength);
  bytes.set(raw instanceof Uint8Array ? raw : new Uint8Array(raw));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function titleFromFileName(name: string): string {
  const stripped = name
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/[_]+/g, " ")
    .trim();
  return stripped === "" ? name : stripped;
}

interface BuildMeta {
  readonly sourceId: string;
  readonly sourceKind: "book" | "doc";
  readonly format: BookFormat;
  readonly title: string;
  readonly contentHash: string;
}

function createBuilder(meta: BuildMeta): IndexBuilder {
  return new IndexBuilder({ ...meta, maxChars: INDEX_LIMITS.maxCharsPerSource });
}

// ── Markdown ───────────────────────────────────────────────────────────────

export async function buildIndexFromMarkdownText(
  meta: BuildMeta,
  text: string,
  options: ExtractOptions = {},
): Promise<DocumentIndex> {
  const { onProgress, signal } = options;
  const builder = createBuilder(meta);
  const normalized = text.replace(/\r\n/g, "\n");

  // Fast path: a plain document with no headings becomes one chapter.
  if (!/^(#{1,6})\s+\S/m.test(normalized)) {
    builder.startChapter(meta.title || "Document");
    const paragraphs = normalized.split(/\n\s*\n/);
    for (let i = 0; i < paragraphs.length; i += 1) {
      const paragraph = paragraphs[i] ?? "";
      if (paragraph.trim() !== "") builder.addText(paragraph);
      if (i % 300 === 299) {
        onProgress?.({
          message: `Indexing text… ${Math.round((i / Math.max(1, paragraphs.length)) * 100)}%`,
          fraction: paragraphs.length > 0 ? i / paragraphs.length : 0,
        });
        await yieldToUi();
        throwIfAborted(signal);
      }
    }
    onProgress?.({ message: "Building chunks…", fraction: 0.95 });
    await yieldToUi();
    throwIfAborted(signal);
    return builder.finish();
  }

  const lines = normalized.split("\n");
  let fence: string | null = null;
  let paragraph: string[] = [];
  let chapterStarted = false;

  const flushParagraph = (): void => {
    if (paragraph.length === 0) return;
    builder.addText(paragraph.join("\n"));
    paragraph = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    const fenceMatch = /^(```|~~~)/.exec(trimmed);
    if (fenceMatch !== null) {
      if (fence === null) fence = fenceMatch[1] ?? "```";
      else if (trimmed.startsWith(fence)) fence = null;
      paragraph.push(line);
      continue;
    }

    if (fence === null) {
      const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
      if (heading !== null) {
        flushParagraph();
        const level = (heading[1] ?? "#").length;
        const headingText = (heading[2] ?? "").trim();
        const isChapter = level <= 2 || !chapterStarted;
        if (isChapter) {
          // Skip a leading H1 that merely repeats the document title when real
          // chapter headings follow it. Otherwise treat H1/H2 as chapters.
          const isDocTitleOnly =
            !chapterStarted &&
            headingText === meta.title &&
            lines.slice(i + 1).some((candidate) => /^#{1,2}\s+/.test(candidate));
          if (isDocTitleOnly) continue;
          builder.startChapter(headingText);
          chapterStarted = true;
        } else {
          builder.startSection(headingText);
        }
        continue;
      }
    }

    paragraph.push(line);
    if (trimmed === "") flushParagraph();

    if (i % 400 === 399) {
      onProgress?.({
        message: `Parsing markdown… ${i.toLocaleString()} / ${lines.length.toLocaleString()} lines`,
        fraction: lines.length > 0 ? i / lines.length : 0,
      });
      await yieldToUi();
      throwIfAborted(signal);
    }
  }
  flushParagraph();
  onProgress?.({ message: "Building chunks…", fraction: 0.95 });
  await yieldToUi();
  throwIfAborted(signal);
  return builder.finish();
}

// ── EPUB ───────────────────────────────────────────────────────────────────

function normalizeHref(href: string): string {
  try {
    return decodeURIComponent(href.split("#")[0] ?? "").replace(/^\.?\//, "");
  } catch {
    return href.split("#")[0] ?? "";
  }
}

function flattenToc(items: readonly EpubNavItem[], map: Map<string, string>): void {
  for (const item of items) {
    if (
      typeof item.href === "string" &&
      typeof item.label === "string" &&
      item.label.trim() !== ""
    ) {
      const key = normalizeHref(item.href);
      if (key !== "" && !map.has(key)) map.set(key, item.label.replace(/\s+/g, " ").trim());
    }
    if (item.subitems !== undefined) flattenToc(item.subitems, map);
  }
}

function lookupTocTitle(map: Map<string, string>, href: string): string | null {
  const key = normalizeHref(href);
  const direct = map.get(key);
  if (direct !== undefined) return direct;
  for (const [candidate, title] of map) {
    if (candidate.endsWith(key) || key.endsWith(candidate)) return title;
  }
  return null;
}

const EPUB_BLOCK_TAGS = new Set([
  "P",
  "DIV",
  "SECTION",
  "ARTICLE",
  "MAIN",
  "ASIDE",
  "LI",
  "BLOCKQUOTE",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "PRE",
  "TR",
  "TABLE",
  "UL",
  "OL",
  "DL",
  "DT",
  "DD",
  "FIGCAPTION",
  "HR",
]);

/**
 * Convert an EPUB XHTML body into readable text without flattening every block
 * into one line. Skips scripts/styles and preserves paragraph/list breaks.
 */
export function extractEpubText(root: Element): string {
  let output = "";
  const visit = (node: Node): void => {
    if (node.nodeType === 3) {
      output += node.textContent ?? "";
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as Element;
    const tag = element.tagName.toUpperCase();
    if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT") return;
    if (tag === "BR") {
      output += "\n";
      return;
    }
    const block = EPUB_BLOCK_TAGS.has(tag);
    if (block) output += "\n";
    for (const child of Array.from(element.childNodes)) visit(child);
    if (block) output += "\n";
  };
  visit(root);
  return output
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function buildIndexFromEpub(
  meta: BuildMeta,
  data: ArrayBuffer,
  options: ExtractOptions,
): Promise<DocumentIndex> {
  const { onProgress, signal } = options;
  const builder = createBuilder(meta);
  const book = openEpub(data.slice(0));
  try {
    const nav = await book.loaded.navigation;
    const tocMap = new Map<string, string>();
    flattenToc(nav.toc, tocMap);
    const sections = book.spine.spineItems;
    const total = sections.length;
    for (let i = 0; i < total; i += 1) {
      throwIfAborted(signal);
      const section = sections[i];
      if (section === undefined) continue;
      const href = (section as unknown as { href?: string }).href ?? "";
      let chapterTitle = lookupTocTitle(tocMap, href);
      try {
        const doc = (await section.load(book.load.bind(book))) as Document;
        const heading = doc.querySelector("h1, h2, h3")?.textContent.trim() ?? "";
        if (chapterTitle === null || chapterTitle === "") {
          chapterTitle = heading !== "" ? heading : `Section ${i + 1}`;
        }
        if (builder.chunkCount > 0) builder.startChapter(chapterTitle);
        else builder.startChapter(chapterTitle || meta.title);
        builder.addText(extractEpubText(doc.body));
        section.unload();
      } catch (cause) {
        // A broken spine item must not abort the whole book.
        console.warn(`EPUB section ${href} could not be read: ${errorMessage(cause)}`);
      }
      if (i % 4 === 3 || i === total - 1) {
        onProgress?.({
          message: `Extracting EPUB… section ${i + 1} / ${total}`,
          fraction: total > 0 ? (i + 1) / total : 0,
        });
        await yieldToUi();
      }
    }
  } finally {
    try {
      book.destroy();
    } catch {
      // ignore cleanup errors
    }
  }
  onProgress?.({ message: "Building chunks…", fraction: 0.97 });
  await yieldToUi();
  throwIfAborted(signal);
  if (builder.chunkCount === 0) {
    builder.startChapter(meta.title || "Document");
    builder.addText(meta.title || "Empty document");
  }
  return builder.finish();
}

// ── PDF ────────────────────────────────────────────────────────────────────

function detectPdfHeading(lines: readonly string[]): string | null {
  let checked = 0;
  for (const raw of lines) {
    const line = raw.replace(/\s+/g, " ").trim();
    if (line === "") continue;
    checked += 1;
    if (checked > 6) break;
    if (line.length > 85) continue;
    if (/[.,;:]$/.test(line)) continue;
    if (
      /^(chapter|part|book|prologue|epilogue|introduction|preface|foreword|afterword|appendix|conclusion|contents)\b[\s:.—–-]*([0-9ivxlcdm]+|[a-z]+)?/i.test(
        line,
      )
    ) {
      return line.slice(0, 90);
    }
    if (/^\d{1,2}(\.\d{1,2})?\.?\s+[A-Z][^.!?]{2,70}$/.test(line)) {
      return line.slice(0, 90);
    }
  }
  return null;
}

function pageTextFromContent(items: readonly unknown[]): string {
  let text = "";
  for (const rawItem of items) {
    if (typeof rawItem !== "object" || rawItem === null) continue;
    const item = rawItem as { str?: unknown; hasEOL?: unknown };
    if (typeof item.str !== "string") continue;
    text += item.str;
    if (item.hasEOL === true) text += "\n";
    else if (item.str !== "" && !/\s$/.test(item.str)) text += " ";
  }
  return text.replace(/[ \t]{2,}/g, " ").trim();
}

export interface PdfIndexResult {
  readonly index: DocumentIndex;
  readonly text: string;
}

async function buildIndexFromPdfWithText(
  meta: BuildMeta,
  data: ArrayBuffer,
  options: ExtractOptions,
): Promise<PdfIndexResult> {
  const { onProgress, signal } = options;
  const builder = createBuilder(meta);
  const loadingTask = pdfjs.getDocument({ data: data.slice(0), isEvalSupported: false });
  let doc: Awaited<typeof loadingTask.promise> | null = null;
  const pageTexts: string[] = [];
  try {
    doc = await loadingTask.promise;
    const totalPages = doc.numPages;
    const pageLimit = Math.min(totalPages, INDEX_LIMITS.maxPdfPages);
    let currentHeading: string | null = null;
    let currentFallbackGroup = -1;
    const groupSize = 10;
    for (let pageNumber = 1; pageNumber <= pageLimit; pageNumber += 1) {
      throwIfAborted(signal);
      const page = await doc.getPage(pageNumber);
      let text = "";
      try {
        const content = await page.getTextContent();
        text = pageTextFromContent(content.items);
      } finally {
        page.cleanup();
      }
      pageTexts.push(text);
      const lines = text.split("\n");
      const heading = detectPdfHeading(lines);
      const fallbackGroup = Math.floor((pageNumber - 1) / groupSize);
      if (heading !== null && heading !== currentHeading) {
        currentHeading = heading;
        builder.startChapter(heading, pageNumber);
      } else if (currentHeading === null && fallbackGroup !== currentFallbackGroup) {
        currentFallbackGroup = fallbackGroup;
        const start = fallbackGroup * groupSize + 1;
        const end = Math.min(start + groupSize - 1, totalPages);
        builder.startChapter(`Pages ${start}–${end}`, start);
      }
      builder.startSection(`Page ${pageNumber}`, pageNumber);
      builder.addText(text);
      builder.endSection();

      if (pageNumber % 6 === 0 || pageNumber === pageLimit) {
        onProgress?.({
          message: `Extracting PDF… page ${pageNumber} / ${pageLimit}${totalPages > pageLimit ? ` (of ${totalPages}; capped)` : ""}`,
          fraction: pageLimit > 0 ? pageNumber / pageLimit : 0,
        });
        await yieldToUi();
      }
    }
    if (totalPages > pageLimit) {
      onProgress?.({
        message: `Capped at ${pageLimit} of ${totalPages} pages for browser safety.`,
      });
    }
  } finally {
    try {
      await doc?.destroy();
    } catch {
      // ignore cleanup errors
    }
    try {
      await loadingTask.destroy();
    } catch {
      // ignore cleanup errors
    }
  }
  onProgress?.({ message: "Building chunks…", fraction: 0.97 });
  await yieldToUi();
  throwIfAborted(signal);
  if (builder.chunkCount === 0) {
    if (meta.format === "pdf") {
      throw new Error(
        "No extractable text was found in that PDF — it may be a scanned image PDF. OCR is not supported yet.",
      );
    }
    builder.startChapter(meta.title || "Document");
    builder.addText(meta.title || "Empty document");
  }
  return {
    index: builder.finish(),
    text: pageTexts.filter((page) => page.trim() !== "").join("\n\n"),
  };
}

async function buildIndexFromPdf(
  meta: BuildMeta,
  data: ArrayBuffer,
  options: ExtractOptions,
): Promise<DocumentIndex> {
  return (await buildIndexFromPdfWithText(meta, data, options)).index;
}

/** Extract a PDF uploaded as a Lab context document (page-aware index + readable text). */
export async function buildIndexFromPdfDoc(
  docId: string,
  name: string,
  data: ArrayBuffer,
  options: ExtractOptions = {},
): Promise<PdfIndexResult> {
  const title = titleFromFileName(name);
  const contentHash = await sha256Hex(data);
  return buildIndexFromPdfWithText(
    { sourceId: docId, sourceKind: "doc", format: "pdf", title, contentHash },
    data,
    options,
  );
}

// ── Public entry points ────────────────────────────────────────────────────

export async function buildIndexFromBook(
  sourceId: string,
  book: Book,
  options: ExtractOptions = {},
): Promise<DocumentIndex> {
  const title = titleFromFileName(book.name);
  if (book.format === "markdown") {
    const contentHash = await sha256Hex(book.text);
    return buildIndexFromMarkdownText(
      { sourceId, sourceKind: "book", format: "markdown", title, contentHash },
      book.text,
      options,
    );
  }
  const contentHash = await sha256Hex(book.data);
  if (book.format === "epub") {
    return buildIndexFromEpub(
      { sourceId, sourceKind: "book", format: "epub", title, contentHash },
      book.data,
      options,
    );
  }
  return buildIndexFromPdf(
    { sourceId, sourceKind: "book", format: "pdf", title, contentHash },
    book.data,
    options,
  );
}

export async function buildIndexFromDoc(
  doc: ContextDoc,
  options: ExtractOptions = {},
): Promise<DocumentIndex> {
  if (doc.format === "pdf" && doc.data !== undefined) {
    return (await buildIndexFromPdfDoc(doc.id, doc.name, doc.data, options)).index;
  }
  const contentHash = await sha256Hex(doc.text);
  return buildIndexFromMarkdownText(
    {
      sourceId: doc.id,
      sourceKind: "doc",
      format: "markdown",
      title: titleFromFileName(doc.name),
      contentHash,
    },
    doc.text,
    options,
  );
}

/** Convenience test helper: human-readable citation label for a ref. */
export function describeRef(ref: SourceRef): string {
  return ref.label;
}
