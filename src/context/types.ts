export type BookFormat = "pdf" | "epub" | "markdown";

export interface SourceRef {
  /** Index source id (library entry id or `doc:<uuid>`). */
  readonly sourceId: string;
  readonly sourceTitle: string;
  readonly chapter: number;
  readonly chapterTitle: string;
  readonly section?: string;
  readonly page?: number;
  /** Human-readable citation label, e.g. `Ch. 2 · p. 41`. */
  readonly label: string;
}

export interface Chunk {
  readonly id: string;
  readonly text: string;
  readonly ref: SourceRef;
  readonly tokensApprox: number;
}

export interface Concept {
  readonly term: string;
  readonly definition: string;
  readonly ref: SourceRef;
}

export interface ChapterSection {
  readonly title: string;
  readonly page?: number;
  readonly chunkIds: readonly string[];
}

export interface ChapterIndex {
  readonly index: number;
  readonly title: string;
  readonly page?: number;
  readonly sections: readonly ChapterSection[];
  readonly summary?: string;
  readonly concepts?: readonly Concept[];
}

export interface Relation {
  readonly from: number;
  readonly to: number;
  readonly type: string;
  readonly reason: string;
}

export interface DocumentIndex {
  readonly version: 1;
  readonly sourceId: string;
  readonly sourceKind: "book" | "doc";
  readonly format: BookFormat;
  readonly title: string;
  readonly contentHash: string;
  readonly builtAt: number;
  readonly enrichedAt?: number;
  readonly chapters: readonly ChapterIndex[];
  readonly chunks: readonly Chunk[];
  readonly relations: readonly Relation[];
  readonly truncated?: boolean;
  readonly note?: string;
}

export interface IndexSummary {
  readonly sourceId: string;
  readonly sourceKind: "book" | "doc";
  readonly format: BookFormat;
  readonly title: string;
  readonly contentHash: string;
  readonly builtAt: number;
  readonly enrichedAt?: number;
  readonly chapterCount: number;
  readonly chunkCount: number;
  readonly charCount: number;
  readonly chapterTitles: readonly string[];
  readonly pageCount?: number;
  readonly truncated?: boolean;
  readonly note?: string;
}

export function summarizeIndex(index: DocumentIndex): IndexSummary {
  let charCount = 0;
  for (const chunk of index.chunks) charCount += chunk.text.length;
  const pages = index.chapters
    .map((chapter) => chapter.page)
    .filter((page): page is number => page !== undefined);
  return {
    sourceId: index.sourceId,
    sourceKind: index.sourceKind,
    format: index.format,
    title: index.title,
    contentHash: index.contentHash,
    builtAt: index.builtAt,
    ...(index.enrichedAt !== undefined ? { enrichedAt: index.enrichedAt } : {}),
    chapterCount: index.chapters.length,
    chunkCount: index.chunks.length,
    charCount,
    chapterTitles: index.chapters.map((chapter) => chapter.title),
    ...(pages.length > 0 ? { pageCount: Math.max(...pages) } : {}),
    ...(index.truncated === true ? { truncated: true } : {}),
    ...(index.note !== undefined ? { note: index.note } : {}),
  };
}

export interface ContextDoc {
  readonly id: string;
  readonly name: string;
  readonly text: string;
  readonly addedAt: number;
  /** Source format; older docs without this field are Markdown/text. */
  readonly format?: BookFormat;
  /** Original PDF bytes, kept in IndexedDB so page-aware re-indexing works. */
  readonly data?: ArrayBuffer;
  /** Original link when this doc was fetched from a URL. */
  readonly url?: string;
}

export type EngineKind = "native" | "meko";

export interface Cluster {
  readonly id: string;
  readonly name: string;
  /** Optional concept lens/instruction passed to the agents when selected. */
  readonly description: string;
  /** Indexed source ids; one source may belong to many clusters. */
  readonly sourceIds: readonly string[];
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface ContextConfig {
  readonly engine: EngineKind;
  readonly mekoApiKey: string;
  readonly mekoAccountId: string;
  readonly mekoDatapackId: string;
  readonly mekoProxyUrl: string;
  readonly profileId: string;
  /** contentHash → datapackId when the source was uploaded to Meko. */
  readonly mekoPrepared: Readonly<Record<string, string>>;
}

export type MemoryScope = "book" | "session" | "user";
export type MemoryKind = "evidence" | "answer" | "finding" | "learning" | "note";
export type AgentName = "researcher" | "tutor" | "examiner" | "system";

export interface MemoryItem {
  readonly id: string;
  readonly scope: MemoryScope;
  readonly text: string;
  readonly kind: MemoryKind;
  readonly sourceId?: string;
  readonly sessionId?: string;
  readonly agent?: AgentName;
  readonly createdAt: number;
  readonly engine: EngineKind;
  readonly refs?: readonly SourceRef[];
  /** Remote id (Meko memory id / document key) when stored remotely. */
  readonly remoteId?: string;
}

export type MemoryInput = Omit<MemoryItem, "id" | "createdAt" | "engine">;

export interface RetrievedPassage {
  readonly text: string;
  readonly ref: SourceRef;
  readonly score: number;
  readonly sourceId: string;
  readonly chunkId?: string;
  readonly memoryId?: string;
}

export interface RetrieveOptions {
  readonly limit?: number;
  readonly maxChars?: number;
  readonly sourceIds?: readonly string[];
}

export interface MemoryQueryOptions {
  readonly limit?: number;
  readonly sourceId?: string;
  readonly sessionId?: string;
}

export interface EngineCounters {
  readonly remoteCalls: number;
  readonly searchCalls: number;
}

export interface ContextEngine {
  readonly kind: EngineKind;
  retrieve(query: string, opts?: RetrieveOptions): Promise<RetrievedPassage[]>;
  remember(item: MemoryInput): Promise<MemoryItem>;
  recall(scope: MemoryScope, query: string, opts?: MemoryQueryOptions): Promise<MemoryItem[]>;
  list(scope: MemoryScope, opts?: MemoryQueryOptions): Promise<MemoryItem[]>;
  forget(item: MemoryItem): Promise<void>;
  /** Optional live counters for audit/benchmarking. */
  counters?(): EngineCounters;
  resetCounters?(): void;
  /** Upload/prepare a source for remote retrieval (Meko only). */
  prepareSource?(index: DocumentIndex, onProgress?: (message: string) => void): Promise<void>;
}

export interface ChatTurn {
  readonly role: "user" | "assistant";
  readonly content: string;
}

export interface TraceStep {
  readonly id: string;
  readonly agent: AgentName;
  readonly action: string;
  readonly engine: EngineKind;
  readonly model?: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens?: number;
  readonly costUsd?: number | null;
  readonly latencyMs: number;
  readonly refs: readonly SourceRef[];
  readonly memoryIds: readonly string[];
  readonly remoteCalls: number;
  readonly detail?: string;
  readonly text?: string;
  readonly usedInAnswer?: boolean;
}

export interface RunTotals {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly costUsd: number | null;
  readonly latencyMs: number;
  readonly remoteCalls: number;
}

export interface QuoteAuditEntry {
  readonly quote: string;
  readonly verified: boolean;
}

export interface QuoteAudit {
  readonly entries: readonly QuoteAuditEntry[];
  readonly total: number;
  readonly verified: number;
  readonly unverified: number;
}

export interface AgentReview {
  readonly summary: string;
  readonly issues: readonly string[];
  readonly missing: readonly string[];
  readonly corrections: readonly string[];
  /** True when the answer was rewritten after this review. */
  readonly revised: boolean;
}

/** An approved Deep Research query plan. Extra queries exclude the original request. */
export interface ResearchPlan {
  readonly queries: readonly string[];
  readonly step?: TraceStep;
}

export interface AgentRunResult {
  readonly question: string;
  readonly answer: string;
  /** Set when an Examiner-triggered revision replaced the initial answer. */
  readonly initialAnswer?: string;
  readonly exam?: string;
  /** Structured Examiner verdict when the answer was reviewed. */
  readonly review?: AgentReview;
  readonly evidence: string;
  readonly passages: readonly RetrievedPassage[];
  readonly steps: readonly TraceStep[];
  readonly totals: RunTotals;
  readonly engine: EngineKind;
  readonly memoriesWritten?: readonly MemoryItem[];
  readonly quoteAudit?: QuoteAudit;
}

export type BenchVariant = "A" | "B" | "C";

export interface BenchQuestion {
  readonly id: string;
  readonly question: string;
  readonly expectedSources: readonly {
    readonly chapter: number;
    readonly section?: string;
    readonly title?: string;
  }[];
  readonly expectedPoints: readonly string[];
  readonly difficulty: "single-chapter" | "cross-chapter" | "conceptual";
}

export interface BenchRunRecord {
  readonly id: string;
  readonly batchId: string;
  readonly questionId: string;
  readonly variant: BenchVariant;
  readonly run: number;
  readonly engine: EngineKind;
  readonly provider: string;
  readonly model: string;
  readonly question: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly costUsd: number | null;
  readonly latencyMs: number;
  readonly hitK: number;
  readonly recallK: number;
  readonly quality: number;
  readonly answer: string;
  readonly exam?: string;
  readonly retrievedRefs: readonly {
    readonly chapter: number;
    readonly section?: string;
    readonly title?: string;
  }[];
  readonly steps: readonly TraceStep[];
  readonly error?: string;
  readonly remoteCalls: number;
  readonly judgeInputTokens?: number;
  readonly judgeOutputTokens?: number;
  readonly judgeCostUsd?: number | null;
  readonly judgeLatencyMs?: number;
  readonly createdAt: number;
}

export interface BenchBatch {
  readonly id: string;
  readonly createdAt: number;
  readonly variants: readonly BenchVariant[];
  readonly runs: number;
  readonly questionIds: readonly string[];
  readonly sourceIds: readonly string[];
  readonly provider: string;
  readonly model: string;
  readonly engineB: EngineKind;
}

/** Safety limits so huge books never freeze or blow up browser memory. */
export const INDEX_LIMITS = {
  /** Maximum PDF pages indexed in one pass. */
  maxPdfPages: 1200,
  /** Maximum characters kept for one source (≈ 625k tokens). */
  maxCharsPerSource: 2_500_000,
  /** Maximum raw markdown/txt context doc size accepted. */
  maxDocChars: 2_000_000,
  /** Maximum uploaded PDF context file size accepted. */
  maxPdfBytes: 100_000_000,
  /** Chunk target/limit in characters. */
  chunkTarget: 900,
  chunkMax: 1200,
  chunkOverlap: 120,
  /** Default retrieval budget. */
  retrieveLimit: 6,
  retrieveMaxChars: 6000,
} as const;

export const DEFAULT_CONTEXT_CONFIG: ContextConfig = {
  engine: "native",
  mekoApiKey: "",
  mekoAccountId: "",
  mekoDatapackId: "",
  mekoProxyUrl: "",
  profileId: "",
  mekoPrepared: {},
};
