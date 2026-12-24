import {
  INDEX_LIMITS,
  type BookFormat,
  type ChapterIndex,
  type Chunk,
  type DocumentIndex,
  type SourceRef,
} from "./types";

interface MutableSection {
  title: string;
  page?: number;
  chunkIds: string[];
}

interface MutableChapter {
  index: number;
  title: string;
  page?: number;
  sections: MutableSection[];
  summary?: string;
  concepts?: { term: string; definition: string; ref: SourceRef }[];
}

export interface BuilderMeta {
  readonly sourceId: string;
  readonly sourceKind: "book" | "doc";
  readonly format: BookFormat;
  readonly title: string;
  readonly contentHash: string;
  readonly maxChars?: number;
}

function collapseTitle(title: string): string {
  return title.replace(/\s+/g, " ").trim().slice(0, 160);
}

/** Prefer sentence boundaries, then whitespace, within [target, max]. */
function findCut(text: string, target: number, max: number): number {
  const windowEnd = Math.min(max, text.length);
  for (let i = Math.min(windowEnd, Math.max(target, 200)); i > 120; i -= 1) {
    const ch = text[i - 1];
    if (ch === "." || ch === "!" || ch === "?" || ch === "\n") {
      if (i >= target * 0.6) return i;
    }
  }
  for (let i = windowEnd; i > target * 0.6; i -= 1) {
    if (/\s/.test(text[i - 1] ?? "")) return i;
  }
  return windowEnd;
}

function tailOf(text: string, length: number): string {
  if (text.length <= length) return text.trim();
  const tail = text.slice(text.length - length);
  const space = tail.indexOf(" ");
  return (space >= 0 && space < tail.length - 1 ? tail.slice(space + 1) : tail).trim();
}

/**
 * Builds a hierarchical index incrementally. Text is streamed section by section
 * so huge books never need one giant string in memory.
 */
export class IndexBuilder {
  private readonly meta: BuilderMeta;
  private readonly maxChars: number;
  private readonly chapters: MutableChapter[] = [];
  private readonly chunks: Chunk[] = [];
  private buffer = "";
  private overlapTail = "";
  private activeChapter: MutableChapter | null = null;
  private activeSection: MutableSection | null = null;
  private chunkCounter = 0;
  private totalChars = 0;
  private truncated = false;
  private finished = false;

  constructor(meta: BuilderMeta) {
    this.meta = meta;
    this.maxChars = meta.maxChars ?? INDEX_LIMITS.maxCharsPerSource;
  }

  get isTruncated(): boolean {
    return this.truncated;
  }

  get chunkCount(): number {
    return this.chunks.length;
  }

  startChapter(title: string, page?: number): void {
    this.flush();
    const clean = collapseTitle(title) || `Chapter ${this.chapters.length + 1}`;
    const chapter: MutableChapter = {
      index: this.chapters.length + 1,
      title: clean,
      ...(page !== undefined ? { page } : {}),
      sections: [],
    };
    this.chapters.push(chapter);
    this.activeChapter = chapter;
    this.activeSection = null;
    this.overlapTail = "";
  }

  startSection(title: string, page?: number): void {
    if (this.activeChapter === null) {
      this.startChapter(this.meta.title || "Content", page);
    }
    this.flush();
    const section: MutableSection = {
      title: collapseTitle(title) || "Body",
      ...(page !== undefined ? { page } : {}),
      chunkIds: [],
    };
    this.activeChapter?.sections.push(section);
    this.activeSection = section;
    this.overlapTail = "";
  }

  endSection(): void {
    this.flush();
  }

  addText(raw: string): void {
    if (raw === "") return;
    let text = raw
      .replace(/\r\n/g, "\n")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (text === "") return;
    if (this.truncated) return;
    const remaining = this.maxChars - this.totalChars;
    if (remaining <= 0) {
      this.truncated = true;
      return;
    }
    if (text.length > remaining) {
      text = text.slice(0, remaining);
      this.truncated = true;
    }
    this.totalChars += text.length;
    if (this.activeChapter === null) {
      this.startChapter(this.meta.title || "Content");
    }
    if (this.activeSection === null) {
      this.startSection("Body");
    }
    const paragraphs = text.split(/\n\s*\n/);
    for (const rawParagraph of paragraphs) {
      const paragraph = rawParagraph.trim();
      if (paragraph === "") continue;
      this.buffer = this.buffer === "" ? paragraph : `${this.buffer}\n\n${paragraph}`;
      this.consume(false);
    }
  }

  private consume(force: boolean): void {
    while (this.buffer.length > 0) {
      if (this.buffer.length <= INDEX_LIMITS.chunkMax) {
        if (force) {
          this.emit(this.buffer);
          this.buffer = "";
        }
        break;
      }
      const cut = findCut(this.buffer, INDEX_LIMITS.chunkTarget, INDEX_LIMITS.chunkMax);
      const piece = this.buffer.slice(0, cut);
      this.buffer = this.buffer.slice(cut).trimStart();
      this.emit(piece);
    }
  }

  private flush(): void {
    if (this.buffer.trim() !== "") this.consume(true);
    this.buffer = "";
  }

  private emit(rawText: string): void {
    const body = rawText.trim();
    if (body === "") return;
    const chapter = this.activeChapter;
    const section = this.activeSection;
    if (chapter === null || section === null) return;
    const overlap = this.overlapTail === "" ? "" : `${this.overlapTail} `;
    const text = `${overlap}${body}`;
    const page = section.page;
    const sectionName =
      section.title === "Body" && chapter.title === this.meta.title ? undefined : section.title;
    const ref: SourceRef = {
      sourceId: this.meta.sourceId,
      sourceTitle: this.meta.title,
      chapter: chapter.index,
      chapterTitle: chapter.title,
      ...(sectionName !== undefined ? { section: sectionName } : {}),
      ...(page !== undefined ? { page } : {}),
      label:
        page !== undefined
          ? `Ch. ${chapter.index} · p. ${page}`
          : sectionName !== undefined
            ? `Ch. ${chapter.index} · ${collapseTitle(sectionName).slice(0, 48)}`
            : `Ch. ${chapter.index}`,
    };
    const chunk: Chunk = {
      id: `${this.meta.sourceId}:c${this.chunkCounter}`,
      text,
      ref,
      tokensApprox: Math.ceil(text.length / 4),
    };
    this.chunkCounter += 1;
    this.chunks.push(chunk);
    section.chunkIds.push(chunk.id);
    this.overlapTail = tailOf(body, INDEX_LIMITS.chunkOverlap);
  }

  finish(enrichment?: {
    relations?: DocumentIndex["relations"];
    summaries?: ReadonlyMap<
      number,
      { summary: string; concepts: { term: string; definition: string }[] }
    >;
    enrichedAt?: number;
  }): DocumentIndex {
    if (!this.finished) {
      this.flush();
      this.finished = true;
    }
    const chapters: ChapterIndex[] = this.chapters.map((chapter) => {
      const extra = enrichment?.summaries?.get(chapter.index);
      const concepts = extra?.concepts.map((concept) => {
        const firstChunkId = chapter.sections[0]?.chunkIds[0];
        const firstChunk =
          firstChunkId !== undefined ? this.chunks.find((c) => c.id === firstChunkId) : undefined;
        const fallbackRef: SourceRef = {
          sourceId: this.meta.sourceId,
          sourceTitle: this.meta.title,
          chapter: chapter.index,
          chapterTitle: chapter.title,
          label: `Ch. ${chapter.index}`,
          ...(chapter.page !== undefined ? { page: chapter.page } : {}),
        };
        return {
          term: concept.term,
          definition: concept.definition,
          ref: firstChunk?.ref ?? fallbackRef,
        };
      });
      const summary = extra?.summary ?? chapter.summary;
      return {
        index: chapter.index,
        title: chapter.title,
        ...(chapter.page !== undefined ? { page: chapter.page } : {}),
        sections: chapter.sections.map((section) => ({
          title: section.title,
          ...(section.page !== undefined ? { page: section.page } : {}),
          chunkIds: [...section.chunkIds],
        })),
        ...(summary !== undefined ? { summary } : {}),
        ...(concepts !== undefined && concepts.length > 0 ? { concepts } : {}),
      };
    });

    const note = this.truncated
      ? `Indexing stopped at the ${Math.round(this.maxChars / 1000)}k character safety cap; later parts are not indexed.`
      : undefined;

    return {
      version: 1,
      sourceId: this.meta.sourceId,
      sourceKind: this.meta.sourceKind,
      format: this.meta.format,
      title: this.meta.title,
      contentHash: this.meta.contentHash,
      builtAt: Date.now(),
      ...(enrichment?.enrichedAt !== undefined ? { enrichedAt: enrichment.enrichedAt } : {}),
      chapters,
      chunks: this.chunks,
      relations: enrichment?.relations !== undefined ? [...enrichment.relations] : [],
      ...(this.truncated ? { truncated: true } : {}),
      ...(note !== undefined ? { note } : {}),
    };
  }
}

/** Re-attach enrichment (summaries/concepts/relations) to an existing index. */
export function withEnrichment(
  index: DocumentIndex,
  relations: DocumentIndex["relations"],
  summaries: ReadonlyMap<
    number,
    { summary: string; concepts: { term: string; definition: string }[] }
  >,
): DocumentIndex {
  const chapters: ChapterIndex[] = index.chapters.map((chapter) => {
    const extra = summaries.get(chapter.index);
    if (extra === undefined) return chapter;
    const firstChunkId = chapter.sections[0]?.chunkIds[0];
    const firstChunk =
      firstChunkId !== undefined ? index.chunks.find((c) => c.id === firstChunkId) : undefined;
    const fallbackRef: SourceRef = {
      sourceId: index.sourceId,
      sourceTitle: index.title,
      chapter: chapter.index,
      chapterTitle: chapter.title,
      label: `Ch. ${chapter.index}`,
      ...(chapter.page !== undefined ? { page: chapter.page } : {}),
    };
    return {
      ...chapter,
      summary: extra.summary,
      concepts: extra.concepts.map((concept) => ({
        term: concept.term,
        definition: concept.definition,
        ref: firstChunk?.ref ?? fallbackRef,
      })),
    };
  });
  return {
    ...index,
    chapters,
    relations: [...relations],
    enrichedAt: Date.now(),
  };
}
